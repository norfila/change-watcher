//! Finds the commit behind each changed line of a comparison with the file on disk, or at the end of another branch.
//!
//! The file is followed from the start to now, commit by commit, with the same line comparison the
//! view uses. Each line keeps the commit that added it, each line of the start the one that removed it.

use crate::compare::{decode, Content};
use crate::overview::COMMIT_LIMIT;
use crate::{RepoReader, Result, Rev, Since};
use git2::{Oid, Sort};
use serde::Serialize;
use similar::{DiffTag, TextDiff};
use std::collections::HashMap;
use std::rc::Rc;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Step {
    /// `None` for work that is not committed yet.
    pub commit: Option<String>,
    pub time: i64,
    pub subject: String,
    pub author: String,
}

/// By line, the place in `steps`. `None` where no commit can be named: the line was there at the
/// start already, or still is, only in another place.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Origins {
    pub steps: Vec<Step>,
    /// For the lines as they are now.
    pub added: Vec<Option<usize>>,
    /// For the lines as they were at the start.
    pub removed: Vec<Option<usize>>,
}

#[derive(Clone, Copy)]
enum Fate {
    Here(usize),
    Gone(usize),
    Unknown,
}

/// The file at one commit.
struct State {
    blob: Option<Oid>,
    text: String,
    added: Vec<Option<usize>>,
    start: Vec<Fate>,
}

impl State {
    /// Where the history that is looked at begins.
    fn begin(start: &str, blob: Option<Oid>, text: String) -> Self {
        let mut fates = vec![Fate::Unknown; start.lines().count()];
        for (i, j) in same_lines(start, &text) {
            fates[i] = Fate::Here(j);
        }
        Self { blob, added: vec![None; text.lines().count()], text, start: fates }
    }

    /// `step` turned the parents into this text. What any parent had is not its work.
    fn next(parents: &[Rc<State>], blob: Option<Oid>, text: String, step: usize) -> Self {
        let mut added = vec![Some(step); text.lines().count()];
        let mut found = vec![false; added.len()];
        let mut start = vec![Fate::Unknown; parents[0].start.len()];
        for parent in parents {
            let pairs: HashMap<usize, usize> = same_lines(&parent.text, &text).into_iter().collect();
            for (&i, &j) in &pairs {
                if !std::mem::replace(&mut found[j], true) {
                    added[j] = parent.added[i];
                }
            }
            for (fate, before) in start.iter_mut().zip(&parent.start) {
                let now = match before {
                    Fate::Here(i) => pairs.get(i).map_or(Fate::Gone(step), |j| Fate::Here(*j)),
                    other => *other,
                };
                *fate = match (*fate, now) {
                    (Fate::Here(j), _) | (_, Fate::Here(j)) => Fate::Here(j),
                    // One side of a merge removed it earlier; the merge only took that over.
                    (Fate::Gone(a), Fate::Gone(b)) => Fate::Gone(if a == step { b } else { a }),
                    (Fate::Gone(a), _) | (_, Fate::Gone(a)) => Fate::Gone(a),
                    _ => Fate::Unknown,
                };
            }
        }
        Self { blob, text, added, start }
    }
}

fn same_lines(old: &str, new: &str) -> Vec<(usize, usize)> {
    let old: Vec<&str> = old.lines().collect();
    let new: Vec<&str> = new.lines().collect();
    let diff = TextDiff::from_slices(&old, &new);
    let same = diff.ops().iter().filter(|op| op.tag() == DiffTag::Equal);
    same.flat_map(|op| op.old_range().zip(op.new_range())).collect()
}

struct Visit {
    id: Oid,
    blob: Option<Oid>,
    path: String,
    /// The name in the commits before this one.
    path_before: String,
}

impl RepoReader {
    /// `None` if a version on the way can't be compared, or if the file can't be followed.
    pub fn origins(&self, file: &Since) -> Result<Option<Origins>> {
        let old_path = file.old_path.as_ref().unwrap_or(&file.path);
        let rev = file.base.clone().map_or(Rev::Nothing, Rev::Commit);
        let Some(now) = self.text(&file.end(), &file.path)? else { return Ok(None) };
        let Some(start) = self.text(&rev, old_path)? else { return Ok(None) };

        let head = match &file.to {
            Some(id) => self.known(id),
            None => self.head()?,
        };
        let base = file.base.as_deref().and_then(|id| self.known(id));
        // A file that was renamed since the last commit still has its old name there.
        let path = if self.blob(head, &file.path)?.is_some() { &file.path } else { old_path };
        if path != &file.path && self.blob(head, path)?.is_none() {
            // Renamed twice, the second time not committed: any name would be a guess.
            return Ok(None);
        }
        let visits = self.visits(head, base, path)?;

        let mut steps = Vec::new();
        let mut states: HashMap<Oid, Rc<State>> = HashMap::new();
        for Visit { id, blob, path, path_before } in visits.into_iter().rev() {
            let commit = self.repo.find_commit(id)?;
            let mut parents = Vec::new();
            for parent in commit.parent_ids() {
                if let Some(state) = states.get(&parent) {
                    parents.push(state.clone());
                    continue;
                }
                let Some(text) = self.text(&Rev::Commit(parent.to_string()), &path_before)? else { return Ok(None) };
                parents.push(Rc::new(State::begin(&start, self.blob(Some(parent), &path_before)?, text)));
            }
            if parents.is_empty() {
                parents.push(Rc::new(State::begin(&start, None, String::new())));
            }
            let state = match parents.iter().find(|parent| parent.blob == blob) {
                Some(parent) => parent.clone(),
                None => {
                    let Some(text) = self.text(&Rev::Commit(id.to_string()), &path)? else { return Ok(None) };
                    steps.push(Step {
                        commit: Some(id.to_string()),
                        time: commit.time().seconds(),
                        subject: crate::history::subject(&commit),
                        author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
                    });
                    Rc::new(State::next(&parents, blob, text, steps.len() - 1))
                }
            };
            states.insert(id, state);
        }

        let mut last = match head.and_then(|id| states.remove(&id)) {
            Some(state) => state,
            None => {
                let text = match head {
                    Some(id) => self.text(&Rev::Commit(id.to_string()), path)?,
                    None => Some(String::new()),
                };
                let Some(text) = text else { return Ok(None) };
                Rc::new(State::begin(&start, None, text))
            }
        };
        if last.text != now {
            steps.push(Step { commit: None, time: 0, subject: String::new(), author: String::new() });
            last = Rc::new(State::next(&[last], None, now, steps.len() - 1));
        }
        let removed = last.start.iter().map(|fate| if let Fate::Gone(step) = fate { Some(*step) } else { None }).collect();
        Ok(Some(Origins { steps, added: last.added.clone(), removed }))
    }

    /// The commits since `base`, newest first, with the name the file had in each.
    fn visits(&self, head: Option<Oid>, base: Option<Oid>, path: &str) -> Result<Vec<Visit>> {
        let mut path = path.to_string();
        let mut visits = Vec::new();
        let Some(head) = head else { return Ok(visits) };
        // Agents commit several times a second, so the time alone would not put parents first.
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        walk.push(head)?;
        if let Some(base) = base {
            walk.hide(base)?;
        }
        for id in walk.take(COMMIT_LIMIT) {
            let id = id?;
            let blob = self.blob(Some(id), &path)?;
            let mut path_before = path.clone();
            if blob.is_some() {
                let mut is_new = true;
                for parent in self.repo.find_commit(id)?.parent_ids() {
                    is_new &= self.blob(Some(parent), &path)?.is_none();
                }
                if is_new {
                    let origin = self.commit_changes(id)?.into_iter().find(|change| change.path == path);
                    path_before = origin.and_then(|change| change.old_path).unwrap_or(path_before);
                }
            }
            visits.push(Visit { id, blob, path, path_before: path_before.clone() });
            path = path_before;
        }
        Ok(visits)
    }

    fn blob(&self, commit: Option<Oid>, path: &str) -> Result<Option<Oid>> {
        Ok(self.tree(commit)?.and_then(|tree| crate::history::entry(&tree, path)))
    }

    /// A missing file is an empty text; `None` means there is no text to compare.
    fn text(&self, rev: &Rev, path: &str) -> Result<Option<String>> {
        Ok(match self.content(rev, path) {
            Ok(Content::Missing) => Some(String::new()),
            Ok(Content::Bytes(bytes)) => decode(&bytes),
            Ok(Content::TooLarge) => None,
            Err(error) if error.code == "protected" => None,
            Err(error) => return Err(error),
        })
    }
}
