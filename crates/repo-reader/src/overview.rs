use crate::repo::{Delta1, MISSING};
use crate::{RepoReader, Result};
use git2::{Oid, Sort};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Commits counted per file; beyond this the numbers are a lower bound.
pub(crate) const COMMIT_LIMIT: usize = 3000;

/// What the newest commit did to a file, by its name.
pub(crate) type Last = HashMap<String, (Oid, &'static str)>;

/// A single file the user has ticked off.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMark {
    pub fingerprint: String,
    #[serde(default)]
    pub commit: Option<String>,
    /// The file had uncommitted changes when it was ticked off.
    #[serde(default)]
    pub uncommitted: bool,
}

/// Where the comparison starts.
#[derive(Debug, Clone)]
pub enum Start {
    /// The commit that was current when the user last looked.
    Commit(String),
    Days(i64),
    /// There was no commit yet when the user last looked.
    Nothing,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    pub old_path: Option<String>,
    pub status: &'static str,
    pub uncommitted: bool,
    /// Commits since the start that touched this file.
    pub commits: usize,
    /// The commit this file is compared with; `None` means it did not exist.
    pub base: Option<String>,
    pub fingerprint: String,
    /// Ticked off, and since then set back to how it was at the start.
    pub undone: bool,
    /// Created and deleted since the start. `base` is then the last commit that had the file.
    pub brief: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub base: Option<String>,
    /// The remembered commit no longer exists (history was rewritten).
    pub start_lost: bool,
    pub commits: usize,
    pub uncommitted: usize,
    pub changes: Vec<Change>,
    /// Files that are not listed because they are ticked off, but still uncommitted.
    pub seen_open: Vec<String>,
}

impl RepoReader {
    pub fn overview(&self, start: &Start, marks: &HashMap<String, FileMark>) -> Result<Overview> {
        let head = self.head()?;
        let (base, start_lost) = self.base(head, start)?;

        let (touched, last) = self.touched_since(head, base)?;
        let uncommitted = self.changes_to_disk(head)?;
        let open_gone: HashSet<String> = uncommitted.iter().filter(|d| d.status == "deleted").map(|d| d.path.clone()).collect();
        let open: HashSet<String> = uncommitted.into_iter().map(|d| d.path).collect();
        let mut later: HashMap<Oid, HashSet<Oid>> = HashMap::new();
        let mut changes = Vec::new();
        let mut seen_open = Vec::new();
        let differing = self.changes_to_disk(base)?;
        let undone = self.undone(marks, &differing)?;
        let all = differing.into_iter().map(|delta| (delta, None)).chain(undone.into_iter().map(|(delta, mark)| (delta, Some(mark))));
        for (mut delta, undone) in all {
            let fingerprint = self.fingerprint(&delta.path);
            let mark = undone.or_else(|| marks.get(&delta.path));
            if undone.is_none() && mark.is_some_and(|m| m.fingerprint == fingerprint) {
                if open.contains(&delta.path) {
                    seen_open.push(delta.path);
                }
                continue;
            }
            let mut file_base = base;
            let mut commits = touched.get(&delta.path).map_or(0, Vec::len);
            if let Some(marked) = mark.and_then(|m| m.commit.as_deref()).and_then(|c| self.known(c)) {
                if let std::collections::hash_map::Entry::Vacant(entry) = later.entry(marked) {
                    entry.insert(self.commit_ids(head, Some(marked))?.into_iter().collect());
                }
                file_base = Some(marked);
                if undone.is_none() && delta.old_path.is_some() && self.has_file(marked, &delta.path)? {
                    // The move was ticked off already; what is new came after it.
                    delta.old_path = None;
                    delta.status = "modified";
                }
                let newer = &later[&marked];
                commits = touched.get(&delta.path).map_or(0, |ids| ids.iter().filter(|id| newer.contains(id)).count());
            }
            changes.push(Change {
                uncommitted: open.contains(&delta.path),
                commits,
                base: file_base.map(|id| id.to_string()),
                fingerprint,
                path: delta.path,
                old_path: delta.old_path,
                status: delta.status,
                undone: undone.is_some(),
                brief: false,
            });
        }
        let listed: HashSet<&str> = changes.iter().map(|c| c.path.as_str()).collect();
        let mut brief = Vec::new();
        for (path, commit) in self.brief(&touched, &last, &open_gone, base, head)? {
            if listed.contains(path.as_str()) {
                continue;
            }
            if marks.get(path).is_some_and(|m| m.fingerprint == MISSING) {
                if open.contains(path) {
                    seen_open.push(path.clone());
                }
                continue;
            }
            brief.push(Change {
                path: path.clone(),
                old_path: None,
                status: "deleted",
                uncommitted: open.contains(path),
                commits: touched[path].len(),
                base: Some(commit.to_string()),
                fingerprint: MISSING.into(),
                undone: false,
                brief: true,
            });
        }
        changes.append(&mut brief);
        Ok(Overview {
            branch: self.branch(),
            head: head.map(|id| id.to_string()),
            base: base.map(|id| id.to_string()),
            start_lost,
            commits: self.commit_ids(head, base)?.len(),
            uncommitted: open.len(),
            changes,
            seen_open,
        })
    }

    /// The commit to start from, and whether the remembered one no longer exists.
    pub(crate) fn base(&self, head: Option<Oid>, start: &Start) -> Result<(Option<Oid>, bool)> {
        Ok(match start {
            Start::Days(days) => (self.commit_before(head, *days)?, false),
            Start::Nothing => (None, false),
            Start::Commit(id) => match self.known(id) {
                Some(id) => (Some(id), false),
                None => (self.commit_before(head, 7)?, true),
            },
        })
    }

    /// Files that came and went since the start, each with the last commit that had it. A
    /// comparison with the start can't contain them, because they are missing on both sides.
    fn brief<'t>(
        &self,
        touched: &'t HashMap<String, Vec<Oid>>,
        last: &Last,
        open_gone: &HashSet<String>,
        base: Option<Oid>,
        head: Option<Oid>,
    ) -> Result<Vec<(&'t String, Oid)>> {
        let mut found = Vec::new();
        for path in touched.keys() {
            let had_it = match last.get(path) {
                _ if open_gone.contains(path) => head,
                Some((id, "deleted")) => self.repo.find_commit(*id)?.parent_id(0).ok(),
                // Still there, or it has another name by now.
                _ => None,
            };
            let Some(had_it) = had_it else { continue };
            if self.fingerprint(path) == MISSING && !base.map_or(Ok(false), |base| self.has_file(base, path))? {
                found.push((path, had_it));
            }
        }
        found.sort_unstable();
        Ok(found)
    }

    /// Files that were ticked off and changed again, but are back to how they were at the
    /// start. A comparison with the start (`differing`) does not contain them.
    fn undone<'m>(&self, marks: &'m HashMap<String, FileMark>, differing: &[Delta1]) -> Result<Vec<(Delta1, &'m FileMark)>> {
        let mut listed: HashSet<String> = differing.iter().map(|d| d.path.clone()).collect();
        let mut candidates: Vec<_> =
            marks.iter().filter(|(path, mark)| !listed.contains(*path) && self.fingerprint(path) != mark.fingerprint).collect();
        candidates.sort_by_key(|(path, _)| *path);
        let mut since: HashMap<Option<Oid>, Vec<Delta1>> = HashMap::new();
        let mut found = Vec::new();
        for (path, mark) in candidates {
            let marked = mark.commit.as_deref().and_then(|c| self.known(c));
            if let std::collections::hash_map::Entry::Vacant(entry) = since.entry(marked) {
                entry.insert(self.changes_to_disk(marked)?);
            }
            let delta = match since[&marked].iter().find(|d| d.path == *path || d.old_path.as_ref() == Some(path)) {
                Some(d) => Delta1 { path: d.path.clone(), old_path: d.old_path.clone(), status: d.status },
                // Equal to the commit of that time: uncommitted work was thrown away, or only the file's time is new.
                None if mark.uncommitted => {
                    let status = if self.fingerprint(path) == MISSING { "deleted" } else { "modified" };
                    Delta1 { path: path.clone(), old_path: None, status }
                }
                None => continue,
            };
            if listed.insert(delta.path.clone()) {
                found.push((delta, mark));
            }
        }
        Ok(found)
    }

    fn has_file(&self, commit: Oid, path: &str) -> Result<bool> {
        Ok(self.tree(Some(commit))?.is_some_and(|tree| tree.get_path(std::path::Path::new(path)).is_ok()))
    }

    pub(crate) fn known(&self, id: &str) -> Option<Oid> {
        let id = Oid::from_str(id).ok()?;
        self.repo.find_commit(id).ok().map(|c| c.id())
    }

    /// The last commit on the current line of work that is older than `days`.
    fn commit_before(&self, head: Option<Oid>, days: i64) -> Result<Option<Oid>> {
        let cutoff = now() - days * 86_400;
        let mut next = head;
        while let Some(id) = next {
            let commit = self.repo.find_commit(id)?;
            if commit.time().seconds() <= cutoff {
                return Ok(Some(id));
            }
            next = commit.parent_id(0).ok();
        }
        Ok(None)
    }

    pub(crate) fn commit_ids(&self, head: Option<Oid>, hide: Option<Oid>) -> Result<Vec<Oid>> {
        let Some(head) = head else { return Ok(Vec::new()) };
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TIME)?;
        walk.push(head)?;
        if let Some(hide) = hide {
            walk.hide(hide)?;
        }
        Ok(walk.take(COMMIT_LIMIT).collect::<std::result::Result<_, _>>()?)
    }

    /// The commits that touched each file, newest first, and what the newest one did to every
    /// name; a name that was given up by a move counts as "renamed".
    pub(crate) fn touched_since(&self, head: Option<Oid>, base: Option<Oid>) -> Result<(HashMap<String, Vec<Oid>>, Last)> {
        let mut touched: HashMap<String, Vec<Oid>> = HashMap::new();
        let mut last = Last::new();
        for id in self.commit_ids(head, base)? {
            for delta in self.commit_changes(id)? {
                if let Some(old) = delta.old_path {
                    last.entry(old).or_insert((id, "renamed"));
                }
                last.entry(delta.path.clone()).or_insert((id, delta.status));
                touched.entry(delta.path).or_default().push(id);
            }
        }
        Ok((touched, last))
    }
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}
