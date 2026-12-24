//! All commits with their parents and names, for drawing the history as a graph.

use crate::history::{helpers, subject};
use crate::{RepoReader, Result};
use git2::{Oid, Sort};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LabelKind {
    /// Not on any branch, but this is where the working folder is.
    Head,
    Branch,
    Remote,
    Tag,
}

/// A branch or tag that points to a commit.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Label {
    pub kind: LabelKind,
    pub name: String,
    /// The branch the working folder is on.
    pub current: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Node {
    pub id: String,
    /// The first one is the line of work the commit was made on.
    pub parents: Vec<String>,
    pub time: i64,
    pub subject: String,
    pub author: String,
    pub helpers: Vec<String>,
    pub labels: Vec<Label>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Graph {
    /// Newest first, and every commit before its parents.
    pub nodes: Vec<Node>,
    /// The commit the working folder is on.
    pub head: Option<String>,
    /// There are more commits than are listed.
    pub cut: bool,
}

impl RepoReader {
    pub fn graph(&self, limit: usize) -> Result<Graph> {
        let head = self.head()?;
        let mut labels = self.labels(head)?;
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        for id in labels.keys().copied().chain(head) {
            walk.push(id)?;
        }
        let mut nodes = Vec::new();
        let mut cut = false;
        for id in walk {
            if nodes.len() == limit {
                cut = true;
                break;
            }
            let id = id?;
            let commit = self.repo.find_commit(id)?;
            nodes.push(Node {
                id: id.to_string(),
                parents: commit.parent_ids().map(|parent| parent.to_string()).collect(),
                time: commit.time().seconds(),
                subject: subject(&commit),
                author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
                helpers: helpers(&commit),
                labels: labels.remove(&id).unwrap_or_default(),
            });
        }
        Ok(Graph { nodes, head: head.map(|id| id.to_string()), cut })
    }

    fn labels(&self, head: Option<Oid>) -> Result<HashMap<Oid, Vec<Label>>> {
        let on = self.branch();
        let mut labels: HashMap<Oid, Vec<Label>> = HashMap::new();
        for reference in self.repo.references()? {
            let reference = reference?;
            let kind = if reference.is_branch() {
                LabelKind::Branch
            } else if reference.is_remote() {
                LabelKind::Remote
            } else if reference.is_tag() {
                LabelKind::Tag
            } else {
                continue;
            };
            let name = String::from_utf8_lossy(reference.shorthand_bytes()).into_owned();
            // `origin/HEAD` only repeats another branch, and a tag can stand on something else than a commit.
            let alias = reference.symbolic_target_bytes().is_some();
            let Some(commit) = reference.peel_to_commit().ok().filter(|_| !alias) else { continue };
            let current = kind == LabelKind::Branch && on.as_deref() == Some(name.as_str());
            labels.entry(commit.id()).or_default().push(Label { kind, name, current });
        }
        if let (Some(head), None) = (head, &on) {
            labels.entry(head).or_default().push(Label { kind: LabelKind::Head, name: "HEAD".into(), current: true });
        }
        for list in labels.values_mut() {
            list.sort_by(|a, b| b.current.cmp(&a.current).then_with(|| a.cmp(b)));
        }
        Ok(labels)
    }
}
