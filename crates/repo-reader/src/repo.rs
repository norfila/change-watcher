use crate::{Error, Result};
use git2::{Delta, DiffFindOptions, DiffOptions, Oid, Repository, Tree};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Rename detection compares files with each other; past this many it is skipped.
const RENAME_LIMIT: usize = 3000;

/// The fingerprint of a file that is not there.
pub(crate) const MISSING: &str = "missing";

pub struct RepoReader {
    /// Private on purpose: git2 itself can write, so it never leaves this crate.
    pub(crate) repo: Repository,
    pub(crate) root: PathBuf,
}

pub(crate) struct Delta1 {
    pub path: String,
    pub old_path: Option<String>,
    pub status: &'static str,
}

impl RepoReader {
    /// Opens exactly this folder; a parent folder's repository is not used.
    pub fn open(path: &Path) -> Result<Self> {
        if !path.is_dir() {
            return Err(Error::new("folderMissing", path.display().to_string()));
        }
        let repo = Repository::open(path).map_err(|e| match e.code() {
            git2::ErrorCode::NotFound => Error::new("notARepository", path.display().to_string()),
            _ => e.into(),
        })?;
        let root = repo
            .workdir()
            .ok_or_else(|| Error::new("bareRepository", path.display().to_string()))?
            .to_path_buf();
        Ok(Self { repo, root })
    }

    /// The commit the working folder is on; `None` before the first commit.
    pub(crate) fn head(&self) -> Result<Option<Oid>> {
        match self.repo.head() {
            Ok(head) => Ok(Some(head.peel_to_commit()?.id())),
            Err(e) if matches!(e.code(), git2::ErrorCode::UnbornBranch | git2::ErrorCode::NotFound) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub(crate) fn branch(&self) -> Option<String> {
        let head = self.repo.head().ok()?;
        if !head.is_branch() {
            return None;
        }
        Some(String::from_utf8_lossy(head.shorthand_bytes()).into_owned())
    }

    pub(crate) fn tree(&self, commit: Option<Oid>) -> Result<Option<Tree<'_>>> {
        commit.map(|id| Ok(self.repo.find_commit(id)?.tree()?)).transpose()
    }

    /// From a commit to the files as they are on disk, new files included.
    pub(crate) fn changes_to_disk(&self, from: Option<Oid>) -> Result<Vec<Delta1>> {
        let tree = self.tree(from)?;
        let mut options = read_only_options();
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_typechange(true)
            .ignore_submodules(true);
        let diff = self.repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut options))?;
        collect(diff)
    }

    pub(crate) fn is_uncommitted(&self, path: &str) -> Result<bool> {
        let tree = self.tree(self.head()?)?;
        let mut options = read_only_options();
        options.include_untracked(true).recurse_untracked_dirs(true);
        options.disable_pathspec_match(true).pathspec(path)?;
        let diff = self.repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut options))?;
        Ok(diff.deltas().len() > 0)
    }

    pub(crate) fn changes_between(&self, from: Option<&Tree>, to: Option<&Tree>) -> Result<Vec<Delta1>> {
        let mut options = read_only_options();
        options.include_typechange(true).ignore_submodules(true);
        collect(self.repo.diff_tree_to_tree(from, to, Some(&mut options))?)
    }

    /// Turns a path from the interface into a place inside this folder.
    pub(crate) fn inside(&self, path: &str) -> Result<PathBuf> {
        let relative = Path::new(path);
        let plain = relative.components().all(|c| matches!(c, Component::Normal(_)));
        if path.is_empty() || !plain {
            return Err(Error::new("outsideProject", path));
        }
        Ok(self.root.join(relative))
    }

    /// Size and time of a file, to notice a later change without opening it.
    pub(crate) fn fingerprint(&self, path: &str) -> String {
        let Ok(full) = self.inside(path) else { return MISSING.into() };
        match fs::symlink_metadata(full) {
            Ok(meta) => {
                let time = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
                format!("{}:{}", meta.len(), time.map_or(0, |t| t.as_nanos()))
            }
            Err(_) => MISSING.into(),
        }
    }
}

/// The only place that creates options for a comparison; `clippy.toml` bans it
/// elsewhere. Unless told not to, libgit2 rewrites the repository's index when
/// it finds a file whose time changed but whose content did not.
#[allow(clippy::disallowed_methods)]
pub(crate) fn read_only_options() -> DiffOptions {
    let mut options = DiffOptions::new();
    options.update_index(false);
    options
}

pub(crate) fn find_renames(diff: &mut git2::Diff) -> Result<()> {
    let (mut added, mut deleted) = (false, false);
    for delta in diff.deltas() {
        added |= delta.status() == Delta::Added;
        deleted |= delta.status() == Delta::Deleted;
    }
    if added && deleted && diff.deltas().len() <= RENAME_LIMIT {
        diff.find_similar(Some(DiffFindOptions::new().renames(true)))?;
    }
    Ok(())
}

fn collect(mut diff: git2::Diff) -> Result<Vec<Delta1>> {
    find_renames(&mut diff)?;
    let text = |p: Option<&[u8]>| p.map(|b| String::from_utf8_lossy(b).into_owned());
    Ok(diff
        .deltas()
        .filter_map(|d| {
            let status = match d.status() {
                Delta::Added => "added",
                Delta::Deleted => "deleted",
                Delta::Modified | Delta::Typechange => "modified",
                Delta::Renamed => "renamed",
                Delta::Untracked => "untracked",
                Delta::Conflicted => "conflict",
                _ => return None,
            };
            let new = text(d.new_file().path_bytes());
            let old = text(d.old_file().path_bytes());
            let old_path = if status == "renamed" { old.clone() } else { None };
            Some(Delta1 { path: new.or(old)?, old_path, status })
        })
        .collect())
}

/// Finds project folders below `parent` (or `parent` itself). Links are not followed.
pub fn discover(parent: &Path) -> Vec<PathBuf> {
    const SKIP: [&str; 7] = ["node_modules", "target", "build", "dist", "vendor", "venv", "$RECYCLE.BIN"];
    fn walk(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
        if dir.join(".git").exists() {
            found.push(dir.to_path_buf());
            return;
        }
        if depth == 0 || found.len() >= 200 {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else { return };
        let mut folders: Vec<_> = entries
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter(|e| {
                let name = e.file_name();
                let name = name.to_string_lossy();
                !name.starts_with('.') && !SKIP.contains(&name.as_ref())
            })
            .map(|e| e.path())
            .collect();
        folders.sort();
        for folder in folders {
            walk(&folder, depth - 1, found);
        }
    }
    let mut found = Vec::new();
    walk(parent, 4, &mut found);
    found
}
