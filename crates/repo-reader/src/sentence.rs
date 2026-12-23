//! Finds out whether a sentence still stands in a file, and when it was lost.

use crate::compare::Content;
use crate::{RepoReader, Result, Rev, Version};
use git2::{ObjectType, TreeWalkMode, TreeWalkResult};
use serde::Serialize;

const VERSIONS_SEARCHED: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Found {
    Here,
    /// The file is there, the sentence is not.
    Missing,
    FileGone,
    /// Too large, no text, a file with keys, or it could not be opened. Says nothing about the sentence.
    Unreadable,
}

/// Where a lost sentence was last seen.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trace {
    /// The newest version that has the sentence.
    pub last: Version,
    /// The commit that took it out; `None` if that is not committed yet.
    pub lost: Option<Version>,
}

impl RepoReader {
    /// Looks for the wording in the file as it is on disk. Line breaks, emphasis and upper case do not count.
    pub fn find_sentence(&self, text: &str, path: &str) -> Found {
        match self.text_of(&Rev::Disk, path) {
            Ok(Some(content)) if contains(&content, text) => Found::Here,
            Ok(Some(_)) => Found::Missing,
            Ok(None) => Found::FileGone,
            Err(()) => Found::Unreadable,
        }
    }

    pub fn trace_sentence(&self, text: &str, path: &str) -> Result<Option<Trace>> {
        let mut lost = None;
        for version in self.versions(path, VERSIONS_SEARCHED)? {
            let content = self.text_of(&Rev::Commit(version.commit.clone()), &version.path);
            if matches!(content, Ok(Some(content)) if contains(&content, text)) {
                return Ok(Some(Trace { last: version, lost }));
            }
            lost = Some(version);
        }
        Ok(None)
    }

    /// All files Git knows about or would add. Some may be gone from the disk.
    pub fn files(&self) -> Result<Vec<String>> {
        let head = self.head()?;
        let mut files = Vec::new();
        if let Some(tree) = self.tree(head)? {
            tree.walk(TreeWalkMode::PreOrder, |folder, entry| {
                if entry.kind() == Some(ObjectType::Blob) {
                    files.push(format!("{folder}{}", String::from_utf8_lossy(entry.name_bytes())));
                }
                TreeWalkResult::Ok
            })?;
        }
        files.extend(self.changes_to_disk(head)?.into_iter().filter(|d| d.status != "deleted").map(|d| d.path));
        files.sort();
        files.dedup();
        Ok(files)
    }

    /// `Ok(None)`: there is no such file. `Err`: there is one, but it can't be read as text.
    fn text_of(&self, rev: &Rev, path: &str) -> std::result::Result<Option<String>, ()> {
        match self.content(rev, path) {
            Ok(Content::Missing) => Ok(None),
            Ok(Content::Bytes(bytes)) => crate::compare::decode(&bytes).map(Some).ok_or(()),
            Ok(Content::TooLarge) | Err(_) => Err(()),
        }
    }
}

/// The words of a text as they are read: one space between them, no Markdown emphasis, lower case.
fn plain(text: &str) -> String {
    let text: String = text.chars().filter(|c| !matches!(c, '*' | '_' | '`')).collect();
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn contains(content: &str, sentence: &str) -> bool {
    let (content, sentence) = (plain(content), plain(sentence));
    // The sign of a list, heading or quote is not part of the sentence.
    let sentence = sentence.trim_start_matches(['-', '+', '#', '>', ' ']);
    if sentence.is_empty() {
        return false;
    }
    let word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    content.match_indices(sentence).any(|(at, _)| {
        let end = at + sentence.len();
        // "never push" does not stand in "never pushed".
        !(word(sentence.chars().next()) && word(content[..at].chars().next_back()))
            && !(word(sentence.chars().next_back()) && word(content[end..].chars().next()))
    })
}

#[cfg(test)]
mod tests {
    use super::contains;

    #[test]
    fn only_the_wording_counts() {
        let file = "# Git\n\n- **Never push** without\n  being asked.\n- Keep `main` clean.\n";
        for sentence in ["never push", "- **Never push** without being asked.", "Never push without\nbeing asked.", "keep main clean", "# Git"] {
            assert!(contains(file, sentence), "{sentence}");
        }
        for sentence in ["never", "push without being"] {
            assert!(contains(file, sentence), "{sentence}");
        }
        for sentence in ["never pus", "ever push", "never push unless asked", "", " - ", "**"] {
            assert!(!contains(file, sentence), "{sentence}");
        }
        assert!(!contains("never pushed", "never push") && contains("never pushed, never push", "never push"));
        assert!(contains("Über ÄPFEL reden", "über äpfel"));
    }
}
