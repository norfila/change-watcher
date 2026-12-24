use crate::compare::{count_lines, LineCount, Rev};
use crate::overview::{now, Start};
use crate::repo::Delta1;
use crate::{Error, RepoReader, Result};
use git2::{Oid, Sort};
use serde::Serialize;
use std::collections::HashMap;

/// Keeps one huge commit from flooding the window.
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

/// A commit without its files, which take long to find out.
#[derive(Debug, Clone, Serialize)]
pub struct Moment {
    pub id: String,
    pub time: i64,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CommitDetails {
    #[serde(flatten)]
    pub commit: Commit,
    /// The message without its first line and without `Co-Authored-By`, which `commit` has already.
    pub message: String,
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
    /// Up to the commit `to`, or up to the file on disk.
    pub fn file_history(&self, path: &str, to: Option<&str>, limit: usize) -> Result<FileHistory> {
        let Some(to) = to else {
            return Ok(FileHistory { uncommitted: self.is_uncommitted(path)?, versions: self.versions(path, limit)? });
        };
        let to = self.known(to).ok_or_else(|| Error::new("notFound", to))?;
        Ok(FileHistory { uncommitted: false, versions: self.versions_until(Some(to), path, limit)? })
    }

    /// What each commit in `file_history` added to the file and removed from it, by commit: the
    /// numbers of its comparison. Commits without a text to compare are left out.
    pub fn version_counts(&self, path: &str, to: Option<&str>, limit: usize) -> Result<HashMap<String, LineCount>> {
        // One more, because the version before knows the name the file had then.
        let versions = self.file_history(path, to, limit + 1)?.versions;
        let count = |(index, version): (usize, &Version)| {
            let old = versions.get(index + 1).unwrap_or(version);
            let id = &version.commit;
            let [old, new] = self.texts((&Rev::Before(id.clone()), &old.path), (&Rev::Commit(id.clone()), &version.path)).ok()?.ok()?;
            Some((id.clone(), count_lines(&old, &new)))
        };
        Ok(versions.iter().take(limit).enumerate().filter_map(count).collect())
    }

    /// Commits of the last `days` on all local branches, newest first.
    pub fn recent(&self, days: i64, limit: usize) -> Result<Recent> {
        let mut commits = self.latest(days, limit + 1, true)?;
        let cut = commits.len() > limit;
        commits.truncate(limit);
        let commits = commits.iter().map(|commit| self.describe(commit)).collect::<Result<_>>()?;
        Ok(Recent { commits, cut })
    }

    /// When work was committed: the commits of `recent` without merges, and without looking at their files.
    pub fn activity(&self, days: i64, limit: usize) -> Result<Vec<Moment>> {
        let commits = self.latest(days, limit, true)?;
        Ok(commits.iter().filter(|commit| commit.parent_count() < 2).map(|commit| Moment { id: commit.id().to_string(), time: commit.time().seconds(), subject: subject(commit) }).collect())
    }

    /// Newest first; from all local branches, or only from the one the folder is on.
    pub(crate) fn latest(&self, days: i64, limit: usize, branches: bool) -> Result<Vec<git2::Commit<'_>>> {
        let cutoff = now() - days * 86_400;
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TIME)?;
        if branches {
            walk.push_glob("refs/heads/*")?;
        }
        if let Some(head) = self.head()? {
            walk.push(head)?;
        }
        let mut commits = Vec::new();
        for id in walk {
            let commit = self.repo.find_commit(id?)?;
            if commit.time().seconds() < cutoff || commits.len() == limit {
                break;
            }
            commits.push(commit);
        }
        Ok(commits)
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

    pub fn commit(&self, id: &str) -> Result<CommitDetails> {
        let known = self.known(id).ok_or_else(|| Error::new("notFound", id))?;
        let commit = self.repo.find_commit(known)?;
        let message = String::from_utf8_lossy(commit.message_bytes()).into_owned();
        let body: Vec<&str> = message.trim_start().lines().skip(1).filter(|line| helper(line).is_none()).collect();
        let mut details = self.describe(&commit)?;
        if details.merge {
            // Seen on its own, a merge is everything it brought into the line of work it was made on.
            let changes = self.changes_between(Some(&commit.parent(0)?.tree()?), Some(&commit.tree()?))?;
            details.file_count = changes.len();
            details.files = touches(changes);
        }
        Ok(CommitDetails { commit: details, message: body.join("\n").trim().to_string() })
    }

    fn describe(&self, commit: &git2::Commit) -> Result<Commit> {
        let changes = self.commit_changes(commit.id())?;
        Ok(Commit {
            id: commit.id().to_string(),
            time: commit.time().seconds(),
            subject: subject(commit),
            author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
            helpers: helpers(commit),
            merge: commit.parent_count() > 1,
            file_count: changes.len(),
            files: touches(changes),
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
        self.versions_until(self.head()?, path, limit)
    }

    fn versions_until(&self, end: Option<Oid>, path: &str, limit: usize) -> Result<Vec<Version>> {
        self.inside(path)?;
        let mut path = path.to_string();
        let mut versions = Vec::new();
        let Some(end) = end else { return Ok(versions) };
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        walk.push(end)?;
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
            versions.push(Version {
                commit: commit.id().to_string(),
                path: path.clone(),
                time: commit.time().seconds(),
                subject: subject(&commit),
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

fn touches(changes: Vec<Delta1>) -> Vec<FileTouch> {
    let touch = |d: Delta1| FileTouch { path: d.path, old_path: d.old_path, status: d.status };
    changes.into_iter().take(FILES_PER_COMMIT).map(touch).collect()
}

pub(crate) fn helpers(commit: &git2::Commit) -> Vec<String> {
    let mut helpers: Vec<String> = Vec::new();
    for name in String::from_utf8_lossy(commit.message_bytes()).lines().filter_map(helper) {
        if !name.is_empty() && !helpers.contains(&name) {
            helpers.push(name);
        }
    }
    helpers
}

/// The name in a `Co-Authored-By` line.
fn helper(line: &str) -> Option<String> {
    let (key, value) = line.split_once(':')?;
    let name = value.split('<').next().unwrap_or("").trim();
    key.trim().eq_ignore_ascii_case("co-authored-by").then(|| name.to_string())
}

/// The first line of the message.
pub(crate) fn subject(commit: &git2::Commit) -> String {
    String::from_utf8_lossy(commit.message_bytes()).trim_start().lines().next().unwrap_or("").to_string()
}

pub(crate) fn entry(tree: &git2::Tree, path: &str) -> Option<Oid> {
    tree.get_path(std::path::Path::new(path)).ok().map(|e| e.id())
}
