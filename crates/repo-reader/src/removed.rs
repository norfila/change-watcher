//! Counts lines that were taken out of files along the way. A comparison of two
//! versions can't show them all: a file that is new since the start is only
//! "added" there, however often it was cut down later.

use crate::compare::is_protected;
use crate::repo::{find_renames, read_only_options};
use crate::{FileMark, RepoReader, Result, Start};
use git2::{Delta, Diff, Oid, Patch};
use std::collections::{HashMap, HashSet};

const SIZE_LIMIT: i64 = 1_000_000;

struct Removed {
    path: String,
    old_path: Option<String>,
    lines: usize,
}

impl RepoReader {
    /// Lines removed or rewritten since the start, by the name a file has now, over all commits
    /// and the work that is not committed. For a file that was ticked off, only what came after that.
    pub fn removed_lines(&self, start: &Start, marks: &HashMap<String, FileMark>) -> Result<HashMap<String, usize>> {
        let head = self.head()?;
        let (base, _) = self.base(head, start)?;
        let mut later: HashMap<Oid, HashSet<Oid>> = HashMap::new();
        let mut since: HashMap<&str, Oid> = HashMap::new();
        for (path, mark) in marks {
            let Some(marked) = mark.commit.as_deref().and_then(|c| self.known(c)) else { continue };
            since.insert(path, marked);
            if let std::collections::hash_map::Entry::Vacant(entry) = later.entry(marked) {
                entry.insert(self.commit_ids(head, Some(marked))?.into_iter().collect());
            }
        }

        let mut options = read_only_options();
        options.context_lines(0).max_size(SIZE_LIMIT).ignore_submodules(true);
        let mut total: HashMap<String, usize> = HashMap::new();
        let mut names: HashMap<String, String> = HashMap::new();
        let tree = self.tree(head)?;
        let open = count(self.repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut options))?)?;
        let commits = self.commit_ids(head, base)?;
        // From the newest to the oldest, so that a former name leads to the one of today.
        for id in std::iter::once(None).chain(commits.into_iter().map(Some)) {
            let list = match id {
                None => &open,
                Some(id) => {
                    let commit = self.repo.find_commit(id)?;
                    if commit.parent_count() > 1 {
                        continue;
                    }
                    let parent = commit.parent(0).ok().map(|p| p.tree()).transpose()?;
                    &count(self.repo.diff_tree_to_tree(parent.as_ref(), Some(&commit.tree()?), Some(&mut options))?)?
                }
            };
            for Removed { path, old_path, lines } in list {
                let now = names.get(path).unwrap_or(path).clone();
                let counts = match (id, since.get(now.as_str())) {
                    (Some(id), Some(marked)) => later[marked].contains(&id),
                    _ => true,
                };
                if counts && *lines > 0 {
                    *total.entry(now.clone()).or_default() += lines;
                }
                if let Some(old) = old_path {
                    names.insert(old.clone(), now);
                }
            }
        }
        Ok(total)
    }
}

/// Deleted files are left out; the list says that they are gone. Files with keys are not opened.
fn count(mut diff: Diff) -> Result<Vec<Removed>> {
    find_renames(&mut diff)?;
    let mut list = Vec::new();
    for (index, delta) in diff.deltas().enumerate() {
        let text = |bytes: Option<&[u8]>| bytes.map(|b| String::from_utf8_lossy(b).into_owned());
        let old_path = if delta.status() == Delta::Renamed { text(delta.old_file().path_bytes()) } else { None };
        let Some(path) = text(delta.new_file().path_bytes()) else { continue };
        if !matches!(delta.status(), Delta::Modified | Delta::Renamed) || is_protected(&path) || old_path.as_deref().is_some_and(is_protected) {
            continue;
        }
        let lines = Patch::from_diff(&diff, index)?.map(|patch| patch.line_stats()).transpose()?.map_or(0, |(_, _, removed)| removed);
        list.push(Removed { path, old_path, lines });
    }
    Ok(list)
}
