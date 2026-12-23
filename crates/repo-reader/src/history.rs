use crate::overview::{now, Start};
use crate::repo::Delta1;
use crate::{RepoReader, Result};
use git2::{Oid, Sort};
use serde::Serialize;

/// Keeps one huge commit from flooding the window; the heat map does not see more.
const FILES_PER_COMMIT: usize = 2000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTouch {
    pub path: String,
    pub old_path: Option<String>,
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub id: String,
    /// Seconds since 1970.
    pub time: i64,
    pub subject: String,
    pub author: String,
    /// Names from `Co-Authored-By` lines, which is how agents sign.
    pub helpers: Vec<String>,
    pub merge: bool,
    pub files: Vec<FileTouch>,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub commits: Vec<Commit>,
    /// There were more commits in this time than are listed.
    pub cut: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub commit: String,
    /// The file's name at that time.
    pub path: String,
    pub time: i64,
    pub subject: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHistory {
    /// The file on disk differs from the newest commit.
    pub uncommitted: bool,
    /// Newest first.
    pub versions: Vec<Version>,
}

impl RepoReader {
    pub fn file_history(&self, path: &str, limit: usize) -> Result<FileHistory> {
        let versions = self.versions(path, limit)?;
        Ok(FileHistory { uncommitted: self.is_uncommitted(path)?, versions })
    }

    /// Commits of the last `days` on all local branches, newest first.
    pub fn recent(&self, days: i64, limit: usize) -> Result<Recent> {
        let cutoff = now() - days * 86_400;
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TIME)?;
        walk.push_glob("refs/heads/*")?;
        if let Some(head) = self.head()? {
            walk.push(head)?;
        }
        let mut commits = Vec::new();
        for id in walk {
            let commit = self.repo.find_commit(id?)?;
            if commit.time().seconds() < cutoff {
                break;
            }
            if commits.len() == limit {
                return Ok(Recent { commits, cut: true });
            }
            commits.push(self.describe(&commit)?);
        }
        Ok(Recent { commits, cut: false })
    }

    /// Commits since `start` on the current line of work, newest first. The same
    /// commits that an overview with this start counts.
    pub fn work_since(&self, start: &Start, limit: usize) -> Result<Recent> {
        let head = self.head()?;
        let (base, _) = self.base(head, start)?;
        let mut ids = self.commit_ids(head, base)?;
        let cut = ids.len() > limit;
        ids.truncate(limit);
        let commits = ids.into_iter().map(|id| self.describe(&self.repo.find_commit(id)?)).collect::<Result<_>>()?;
        Ok(Recent { commits, cut })
    }

    fn describe(&self, commit: &git2::Commit) -> Result<Commit> {
        let changes = self.commit_changes(commit.id())?;
        let message = String::from_utf8_lossy(commit.message_bytes()).into_owned();
        let mut helpers: Vec<String> = Vec::new();
        for line in message.lines() {
            let Some((key, value)) = line.split_once(':') else { continue };
            if key.trim().eq_ignore_ascii_case("co-authored-by") {
                let name = value.split('<').next().unwrap_or("").trim().to_string();
                if !name.is_empty() && !helpers.contains(&name) {
                    helpers.push(name);
                }
            }
        }
        Ok(Commit {
            id: commit.id().to_string(),
            time: commit.time().seconds(),
            subject: message.trim_start().lines().next().unwrap_or("").to_string(),
            author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
            helpers,
            merge: commit.parent_count() > 1,
            file_count: changes.len(),
            files: changes
                .into_iter()
                .take(FILES_PER_COMMIT)
                .map(|d| FileTouch { path: d.path, old_path: d.old_path, status: d.status })
                .collect(),
        })
    }

    /// What one commit changed. A merge only joins changes that are listed
    /// with their own commits, so it counts as none.
    pub(crate) fn commit_changes(&self, id: Oid) -> Result<Vec<Delta1>> {
        let commit = self.repo.find_commit(id)?;
        if commit.parent_count() > 1 {
            return Ok(Vec::new());
        }
        let parent = commit.parent(0).ok().map(|p| p.tree()).transpose()?;
        self.changes_between(parent.as_ref(), Some(&commit.tree()?))
    }

    /// Earlier versions of a file, newest first, followed across renames.
    pub fn versions(&self, path: &str, limit: usize) -> Result<Vec<Version>> {
        self.inside(path)?;
        let mut path = path.to_string();
        let mut versions = Vec::new();
        let Some(head) = self.head()? else { return Ok(versions) };
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        walk.push(head)?;
        for id in walk {
            if versions.len() == limit {
                break;
            }
            let commit = self.repo.find_commit(id?)?;
            let here = entry(&commit.tree()?, &path);
            let mut before = Vec::new();
            for parent in commit.parents() {
                before.push(entry(&parent.tree()?, &path));
            }
            let changed = if before.is_empty() { here.is_some() } else { before.iter().all(|b| *b != here) };
            if !changed {
                continue;
            }
            let message = String::from_utf8_lossy(commit.message_bytes()).into_owned();
            versions.push(Version {
                commit: commit.id().to_string(),
                path: path.clone(),
                time: commit.time().seconds(),
                subject: message.trim_start().lines().next().unwrap_or("").to_string(),
                deleted: here.is_none(),
            });
            if here.is_some() && before.iter().all(Option::is_none) {
                let origin = self.commit_changes(commit.id())?.into_iter().find(|d| d.path == path);
                if let Some(old) = origin.and_then(|d| d.old_path) {
                    path = old;
                }
            }
        }
        Ok(versions)
    }
}

fn entry(tree: &git2::Tree, path: &str) -> Option<Oid> {
    tree.get_path(std::path::Path::new(path)).ok().map(|e| e.id())
}
