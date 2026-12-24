//! Looks at another branch without switching to it.

use crate::{Change, Error, RepoReader, Result};
use git2::{ErrorCode, Oid};
use serde::Serialize;
use std::collections::HashSet;

/// A branch the working folder is not on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Branch {
    /// The full name, because a local branch can be called like one on a server.
    pub id: String,
    pub name: String,
    pub remote: bool,
}

/// What a branch would bring into the one the working folder is on.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchWork {
    pub tip: String,
    /// Where it split off; without a common commit, the one the working folder is on.
    pub base: Option<String>,
    /// When it split off; `None` if both have no commit in common.
    pub split: Option<i64>,
    /// Commits that are only on this branch.
    pub commits: usize,
    /// Commits it does not have.
    pub behind: usize,
    pub changes: Vec<Change>,
}

impl RepoReader {
    /// All branches except the current one, the one with the newest commit first. A branch on a
    /// server is left out if a local one stands on the same commit.
    pub fn branches(&self) -> Result<Vec<Branch>> {
        let head = self.head()?;
        let current = self.repo.head().ok().map(|head| head.name_bytes().to_vec());
        let mut local: HashSet<Oid> = head.into_iter().collect();
        let mut found = Vec::new();
        for reference in self.repo.references()? {
            let reference = reference?;
            let remote = reference.is_remote();
            // `origin/HEAD` only repeats another branch.
            if !(remote || reference.is_branch()) || reference.symbolic_target_bytes().is_some() {
                continue;
            }
            let Ok(commit) = reference.peel_to_commit() else { continue };
            if !remote {
                local.insert(commit.id());
            }
            if current.as_deref() == Some(reference.name_bytes()) {
                continue;
            }
            // A name that is no valid text could not be asked for again.
            let Ok(id) = std::str::from_utf8(reference.name_bytes()) else { continue };
            let name = String::from_utf8_lossy(reference.shorthand_bytes()).into_owned();
            found.push((commit.time().seconds(), commit.id(), Branch { id: id.into(), name, remote }));
        }
        found.retain(|(_, commit, branch)| !branch.remote || !local.contains(commit));
        found.sort_by(|a, b| (a.2.remote, b.0, &a.2.name).cmp(&(b.2.remote, a.0, &b.2.name)));
        Ok(found.into_iter().map(|(_, _, branch)| branch).collect())
    }

    /// `id` as in `Branch`.
    pub fn branch_work(&self, id: &str) -> Result<BranchWork> {
        let missing = || Error::new("branchGone", id);
        if !id.starts_with("refs/heads/") && !id.starts_with("refs/remotes/") {
            return Err(missing());
        }
        let tip = self.repo.find_reference(id).map_err(|_| missing())?.peel_to_commit()?.id();
        let head = self.head()?;
        let split = match head.map(|head| self.repo.merge_base(head, tip)) {
            Some(Err(error)) if error.code() != ErrorCode::NotFound => return Err(error.into()),
            Some(Ok(split)) => Some(split),
            _ => None,
        };
        let base = split.or(head);
        let (touched, _) = self.touched_since(Some(tip), head)?;
        let changes = self.changes_between(self.tree(base)?.as_ref(), self.tree(Some(tip))?.as_ref())?;
        let changes = changes.into_iter().map(|delta| Change {
            uncommitted: false,
            commits: touched.get(&delta.path).map_or(0, Vec::len),
            base: base.map(|id| id.to_string()),
            fingerprint: tip.to_string(),
            path: delta.path,
            old_path: delta.old_path,
            status: delta.status,
            undone: false,
            brief: false,
        });
        Ok(BranchWork {
            changes: changes.collect(),
            tip: tip.to_string(),
            base: base.map(|id| id.to_string()),
            split: split.map(|id| self.repo.find_commit(id)).transpose()?.map(|commit| commit.time().seconds()),
            commits: self.commit_ids(Some(tip), head)?.len(),
            behind: self.commit_ids(head, Some(tip))?.len(),
        })
    }
}
