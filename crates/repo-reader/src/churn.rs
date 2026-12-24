//! How many lines changed in each file over many commits, and how many of the
//! new ones were replaced again soon after.

use crate::compare::is_protected;
use crate::repo::{find_renames, read_only_options};
use crate::{RepoReader, Result};
use git2::{Commit, Delta, Oid, Patch};
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};

const SIZE_LIMIT: i64 = 1_000_000;
/// A commit that adds or deletes this many files moves something in or out as a whole, such as a library.
const BULK: usize = 100;
/// Shorter lines, such as a bracket, are the same everywhere and say nothing.
const SHORT: usize = 3;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChurn {
    /// The name after the last of the commits.
    pub path: String,
    /// The commit before the first change, and the name there if it was another one. `None`: the file did not exist.
    pub base: Option<String>,
    pub old_path: Option<String>,
    pub gone: bool,
    pub commits: usize,
    pub added: usize,
    pub removed: usize,
    /// Of `added` and `removed`, what came or went with many other files at once.
    pub bulk: usize,
    /// Lines that were new in this time and were replaced or removed again.
    pub again: usize,
    /// Commits that did so.
    pub again_commits: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Churn {
    pub files: Vec<FileChurn>,
    /// There were more commits in this time than were counted.
    pub cut: bool,
}

/// How often each line was written in the time that is looked at.
type Lines = HashMap<u64, usize>;

impl RepoReader {
    /// Over the commits of the last `days` on the branch the folder is on, without merges. Files with keys and files over 1 MB are left out.
    pub fn churn(&self, days: i64, limit: usize) -> Result<Churn> {
        let mut commits = self.latest(days, limit + 1, false)?;
        let cut = commits.len() > limit;
        commits.truncate(limit);
        let mut files: HashMap<String, (FileChurn, Lines)> = HashMap::new();
        let mut options = read_only_options();
        options.context_lines(0).max_size(SIZE_LIMIT).ignore_submodules(true).ignore_whitespace_eol(true);
        for commit in parents_first(&commits).into_iter().filter(|commit| commit.parent_count() < 2) {
            let parent = commit.parent(0).ok();
            let tree = parent.as_ref().map(|p| p.tree()).transpose()?;
            let mut diff = self.repo.diff_tree_to_tree(tree.as_ref(), Some(&commit.tree()?), Some(&mut options))?;
            find_renames(&mut diff)?;
            let many = |status: Delta| diff.deltas().filter(|delta| delta.status() == status).count() >= BULK;
            let (many_new, many_gone) = (many(Delta::Added), many(Delta::Deleted));
            for (index, delta) in diff.deltas().enumerate() {
                let text = |bytes: Option<&[u8]>| bytes.map(|b| String::from_utf8_lossy(b).into_owned());
                let old = text(delta.old_file().path_bytes());
                let Some(path) = text(delta.new_file().path_bytes()).or_else(|| old.clone()) else { continue };
                let renamed = if delta.status() == Delta::Renamed { old } else { None };
                if is_protected(&path) || renamed.as_deref().is_some_and(is_protected) {
                    continue;
                }
                let known = renamed.as_ref().and_then(|old| files.remove(old)).or_else(|| files.remove(&path));
                let (mut file, mut lines) = known.unwrap_or_else(|| {
                    let base = if delta.status() == Delta::Added { None } else { parent.as_ref().map(|p| p.id().to_string()) };
                    (FileChurn { base, old_path: Some(renamed.unwrap_or_else(|| path.clone())), ..FileChurn::default() }, Lines::new())
                });
                file.path = path.clone();
                file.gone = delta.status() == Delta::Deleted;
                if let Some(patch) = Patch::from_diff(&diff, index)? {
                    let bulk = (many_new && delta.status() == Delta::Added) || (many_gone && delta.status() == Delta::Deleted);
                    count(&patch, bulk, &mut file, &mut lines)?;
                }
                files.insert(path, (file, lines));
            }
        }
        let mut files: Vec<FileChurn> = files.into_values().map(|(file, _)| file).filter(|file| file.added + file.removed > 0).collect();
        for file in &mut files {
            // So far the first name of every file; it only says something if there is a version with another one.
            file.old_path = file.old_path.take().filter(|name| file.base.is_some() && *name != file.path);
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(Churn { files, cut })
    }
}

/// The oldest first. The time alone is not enough, because commits of the same second come in any order.
fn parents_first<'c, 'r>(commits: &'c [Commit<'r>]) -> Vec<&'c Commit<'r>> {
    let mut waiting: HashMap<Oid, &Commit> = commits.iter().map(|commit| (commit.id(), commit)).collect();
    let mut sorted = Vec::with_capacity(commits.len());
    for commit in commits.iter().rev() {
        let mut path = vec![commit.id()];
        while let Some(&id) = path.last() {
            let parent = waiting.get(&id).and_then(|commit| commit.parent_ids().find(|parent| waiting.contains_key(parent)));
            if let Some(parent) = parent {
                path.push(parent);
            } else {
                sorted.extend(waiting.remove(&id));
                path.pop();
            }
        }
    }
    sorted
}

fn count(patch: &Patch, bulk: bool, file: &mut FileChurn, lines: &mut Lines) -> Result<()> {
    let (_, added, removed) = patch.line_stats()?;
    if added + removed == 0 {
        return Ok(());
    }
    file.commits += 1;
    file.added += added;
    file.removed += removed;
    if bulk {
        file.bulk += added + removed;
        lines.clear();
        return Ok(());
    }
    let (mut new, mut old) = (Lines::new(), Lines::new());
    for hunk in 0..patch.num_hunks() {
        for line in 0..patch.num_lines_in_hunk(hunk)? {
            let line = patch.line_in_hunk(hunk, line)?;
            let side = match line.origin() {
                '+' => &mut new,
                '-' => &mut old,
                _ => continue,
            };
            let text = line.content().trim_ascii();
            if text.len() >= SHORT {
                let mut hasher = DefaultHasher::new();
                text.hash(&mut hasher);
                *side.entry(hasher.finish()).or_default() += 1;
            }
        }
    }
    let mut again = 0;
    for (line, count) in old {
        // A line that only moved within the file was not replaced.
        let moved = new.get(&line).map_or(0, |n| count.min(*n));
        if let Some(n) = new.get_mut(&line) {
            *n -= moved;
        }
        if let Some(written) = lines.get_mut(&line) {
            let replaced = (count - moved).min(*written);
            *written -= replaced;
            again += replaced;
        }
    }
    for (line, count) in new {
        *lines.entry(line).or_default() += count;
    }
    file.again += again;
    file.again_commits += usize::from(again > 0);
    Ok(())
}
