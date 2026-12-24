use crate::{Error, RepoReader, Result};
use git2::ObjectType;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use similar::{ChangeTag, DiffTag, TextDiff};
use std::fs;

const SIZE_LIMIT: u64 = 1_000_000;
/// Two lines count as one edited line from this share of common text on.
const SAME_LINE: f32 = 0.45;

/// Files that hold keys or passwords. They are listed, never shown or compared.
const PROTECTED: [&str; 11] = ["kdbx", "kdb", "jks", "keystore", "p12", "pfx", "pem", "key", "ppk", "p8", "gpg"];

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Rev {
    /// The file as it is on disk now.
    Disk,
    Commit(String),
    /// The state right before that commit.
    Before(String),
    /// The file did not exist.
    Nothing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Text,
    Same,
    Binary,
    TooLarge,
    Protected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SegmentKind {
    Same,
    Added,
    Removed,
}

#[derive(Debug, Clone, Serialize)]
pub struct Segment {
    pub kind: SegmentKind,
    pub text: String,
}

/// One line. An edited line is a single row that holds both versions.
#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub old: Option<usize>,
    pub new: Option<usize>,
    pub segments: Vec<Segment>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Comparison {
    pub kind: Kind,
    pub added: usize,
    pub removed: usize,
    pub edited: usize,
    pub rows: Vec<Row>,
}

/// A file and what it is compared with, as in `Change`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Since {
    pub path: String,
    pub old_path: Option<String>,
    pub base: Option<String>,
    /// The commit it is compared up to; `None` means the file on disk.
    #[serde(default)]
    pub to: Option<String>,
}

impl Since {
    pub(crate) fn end(&self) -> Rev {
        self.to.clone().map_or(Rev::Disk, Rev::Commit)
    }
}

/// A reworded line counts as one removed and one added, as in Git.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct LineCount {
    pub added: usize,
    pub removed: usize,
}

pub(crate) enum Content {
    Missing,
    Bytes(Vec<u8>),
    TooLarge,
}

impl RepoReader {
    pub fn compare(&self, old: (&Rev, &str), new: (&Rev, &str)) -> Result<Comparison> {
        if is_protected(old.1) || is_protected(new.1) {
            return Ok(Comparison::without_text(Kind::Protected));
        }
        Ok(match self.texts(old, new)? {
            Ok([old, new]) => compare_text(&old, &new),
            Err(kind) => Comparison::without_text(kind),
        })
    }

    /// Both texts, or why there are none to compare.
    pub(crate) fn texts(&self, old: (&Rev, &str), new: (&Rev, &str)) -> Result<std::result::Result<[String; 2], Kind>> {
        let mut texts = [String::new(), String::new()];
        for (text, (rev, path)) in texts.iter_mut().zip([old, new]) {
            match self.content(rev, path)? {
                Content::TooLarge => return Ok(Err(Kind::TooLarge)),
                Content::Missing => {}
                Content::Bytes(bytes) => match decode(&bytes) {
                    Some(decoded) => *text = decoded,
                    None => return Ok(Err(Kind::Binary)),
                },
            }
        }
        Ok(Ok(texts))
    }

    /// The numbers `compare` would show for each file. Files without a text to compare are left out.
    pub fn line_counts(&self, files: &[Since]) -> HashMap<String, LineCount> {
        let count = |file: &Since| {
            let old = file.old_path.as_ref().unwrap_or(&file.path);
            let rev = file.base.clone().map_or(Rev::Nothing, Rev::Commit);
            // One file that can't be read must not take the numbers of all others with it.
            let [old, new] = self.texts((&rev, old), (&file.end(), &file.path)).ok()?.ok()?;
            Some((file.path.clone(), count_lines(&old, &new)))
        };
        files.iter().filter_map(count).collect()
    }

    /// The only place that reads a file's content. Files with keys stay closed for every caller.
    pub(crate) fn content(&self, rev: &Rev, path: &str) -> Result<Content> {
        let full = self.inside(path)?;
        if is_protected(path) {
            return Err(Error::new("protected", path));
        }
        let id = match rev {
            Rev::Nothing => return Ok(Content::Missing),
            Rev::Disk => {
                let Ok(meta) = fs::symlink_metadata(&full) else { return Ok(Content::Missing) };
                // A link could lead out of the project, also from a folder above.
                let real = full.canonicalize().map_err(|e| Error::new("unreadable", e.to_string()))?;
                let root = self.root.canonicalize().map_err(|e| Error::new("unreadable", e.to_string()))?;
                if !meta.is_file() || !real.starts_with(root) {
                    return Err(Error::new("outsideProject", path));
                }
                if meta.len() > SIZE_LIMIT {
                    return Ok(Content::TooLarge);
                }
                let bytes = fs::read(full).map_err(|e| Error::new("unreadable", e.to_string()))?;
                return Ok(Content::Bytes(bytes));
            }
            Rev::Commit(id) => Some(self.known(id).ok_or_else(|| Error::new("notFound", id.clone()))?),
            Rev::Before(id) => {
                let id = self.known(id).ok_or_else(|| Error::new("notFound", id.clone()))?;
                self.repo.find_commit(id)?.parent_id(0).ok()
            }
        };
        let Some(tree) = self.tree(id)? else { return Ok(Content::Missing) };
        let Ok(entry) = tree.get_path(std::path::Path::new(path)) else { return Ok(Content::Missing) };
        if entry.kind() != Some(ObjectType::Blob) {
            return Ok(Content::Missing);
        }
        // The header is enough for the size; a huge file is never loaded.
        let (size, _) = self.repo.odb()?.read_header(entry.id())?;
        if size as u64 > SIZE_LIMIT {
            return Ok(Content::TooLarge);
        }
        Ok(Content::Bytes(self.repo.find_blob(entry.id())?.content().to_vec()))
    }
}

impl Comparison {
    fn without_text(kind: Kind) -> Self {
        Self { kind, added: 0, removed: 0, edited: 0, rows: Vec::new() }
    }
}

pub(crate) fn is_protected(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    let secret_env = (name == ".env" || name.starts_with(".env.")) && name != ".env.example";
    secret_env || name.rsplit_once('.').is_some_and(|(_, ext)| PROTECTED.contains(&ext))
}

pub(crate) fn decode(bytes: &[u8]) -> Option<String> {
    let wide = |pair: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = bytes[2..].as_chunks().0.iter().map(|c| pair(*c)).collect();
        String::from_utf16_lossy(&units)
    };
    let text = match bytes {
        [0xFF, 0xFE, ..] => wide(u16::from_le_bytes),
        [0xFE, 0xFF, ..] => wide(u16::from_be_bytes),
        _ if bytes.iter().take(8000).any(|b| *b == 0) => return None,
        _ => String::from_utf8_lossy(bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes)).into_owned(),
    };
    // Windows and Unix line ends are the same text to a reader.
    Some(text.replace("\r\n", "\n"))
}

pub(crate) fn compare_text(old: &str, new: &str) -> Comparison {
    if old == new {
        return Comparison::without_text(Kind::Same);
    }
    let old: Vec<&str> = old.lines().collect();
    let new: Vec<&str> = new.lines().collect();
    let diff = TextDiff::from_slices(&old, &new);
    let mut out = Comparison::without_text(Kind::Text);
    for op in diff.ops() {
        let (tag, o, n) = op.as_tag_tuple();
        if tag == DiffTag::Equal {
            for (i, j) in o.zip(n) {
                out.rows.push(row(Some(i), Some(j), SegmentKind::Same, new[j]));
            }
            continue;
        }
        let (mut i, mut j) = (o.start, n.start);
        for (pi, pj, segments) in pair_lines(&old, &new, o.clone(), n.clone()) {
            out.removed_rows(&old, i..pi);
            out.added_rows(&new, j..pj);
            out.edited += 1;
            out.rows.push(Row { old: Some(pi + 1), new: Some(pj + 1), segments });
            (i, j) = (pi + 1, pj + 1);
        }
        out.removed_rows(&old, i..o.end);
        out.added_rows(&new, j..n.end);
    }
    if out.added + out.removed + out.edited == 0 {
        // Only the line end at the very end of the file differs.
        return Comparison::without_text(Kind::Same);
    }
    out
}

pub(crate) fn count_lines(old: &str, new: &str) -> LineCount {
    let old: Vec<&str> = old.lines().collect();
    let new: Vec<&str> = new.lines().collect();
    let mut count = LineCount::default();
    for op in TextDiff::from_slices(&old, &new).ops().iter().filter(|op| op.tag() != DiffTag::Equal) {
        count.added += op.new_range().len();
        count.removed += op.old_range().len();
    }
    count
}

impl Comparison {
    fn removed_rows(&mut self, old: &[&str], range: std::ops::Range<usize>) {
        self.removed += range.len();
        self.rows.extend(range.map(|i| row(Some(i), None, SegmentKind::Removed, old[i])));
    }

    fn added_rows(&mut self, new: &[&str], range: std::ops::Range<usize>) {
        self.added += range.len();
        self.rows.extend(range.map(|j| row(None, Some(j), SegmentKind::Added, new[j])));
    }
}

fn row(old: Option<usize>, new: Option<usize>, kind: SegmentKind, text: &str) -> Row {
    let segments = vec![Segment { kind, text: text.to_string() }];
    Row { old: old.map(|i| i + 1), new: new.map(|i| i + 1), segments }
}

type Pair = (usize, usize, Vec<Segment>);

/// Finds which removed and added lines are the same line, edited.
fn pair_lines(old: &[&str], new: &[&str], o: std::ops::Range<usize>, n: std::ops::Range<usize>) -> Vec<Pair> {
    if o.is_empty() || n.is_empty() || o.len() * n.len() > 2500 {
        return Vec::new();
    }
    let mut pairs = Vec::new();
    let mut from = o.start;
    for j in n {
        let mut best: Option<(f32, Pair)> = None;
        for (i, line) in old.iter().enumerate().take(o.end).skip(from) {
            if line.trim().is_empty() || new[j].trim().is_empty() {
                continue;
            }
            let (score, segments) = words(line, new[j]);
            if score >= SAME_LINE && best.as_ref().is_none_or(|(s, _)| score > *s) {
                best = Some((score, (i, j, segments)));
            }
        }
        if let Some((_, pair)) = best {
            from = pair.0 + 1;
            pairs.push(pair);
        }
    }
    pairs
}

/// Word by word comparison and the share of text both lines have in common.
fn words(old: &str, new: &str) -> (f32, Vec<Segment>) {
    let diff = TextDiff::from_unicode_words(old, new);
    let mut segments: Vec<Segment> = Vec::new();
    let mut common = 0;
    for change in diff.iter_all_changes() {
        let kind = match change.tag() {
            ChangeTag::Equal => SegmentKind::Same,
            ChangeTag::Insert => SegmentKind::Added,
            ChangeTag::Delete => SegmentKind::Removed,
        };
        let text = change.value();
        if kind == SegmentKind::Same && !text.trim().is_empty() {
            common += text.len();
        }
        match segments.last_mut() {
            Some(last) if last.kind == kind => last.text.push_str(text),
            _ => segments.push(Segment { kind, text: text.to_string() }),
        }
    }
    let solid = |s: &str| s.chars().filter(|c| !c.is_whitespace()).map(char::len_utf8).sum::<usize>();
    let total = solid(old) + solid(new);
    let score = if total == 0 { 1.0 } else { 2.0 * common as f32 / total as f32 };
    (score, tidy(segments))
}

/// Joins changes that only a space separates, so a rewritten phrase reads as
/// one removal and one addition instead of alternating words.
fn tidy(segments: Vec<Segment>) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    let (mut removed, mut added) = (String::new(), String::new());
    let flush = |removed: &mut String, added: &mut String, out: &mut Vec<Segment>| {
        for (kind, text) in [(SegmentKind::Removed, removed), (SegmentKind::Added, added)] {
            if !text.is_empty() {
                out.push(Segment { kind, text: std::mem::take(text) });
            }
        }
    };
    let count = segments.len();
    for (index, segment) in segments.into_iter().enumerate() {
        match segment.kind {
            SegmentKind::Removed => removed.push_str(&segment.text),
            SegmentKind::Added => added.push_str(&segment.text),
            SegmentKind::Same => {
                let bridge = segment.text.trim().is_empty() && index + 1 < count && !removed.is_empty() && !added.is_empty();
                if bridge {
                    removed.push_str(&segment.text);
                    added.push_str(&segment.text);
                } else {
                    flush(&mut removed, &mut added, &mut out);
                    out.push(segment);
                }
            }
        }
    }
    flush(&mut removed, &mut added, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn side(c: &Comparison, skip: SegmentKind) -> Vec<String> {
        c.rows
            .iter()
            .filter(|r| if skip == SegmentKind::Added { r.old.is_some() } else { r.new.is_some() })
            .map(|r| r.segments.iter().filter(|s| s.kind != skip).map(|s| s.text.as_str()).collect())
            .collect()
    }

    #[test]
    fn edited_line_shows_only_the_changed_words() {
        let c = compare_text(
            "Stage only the files you changed and never push; Git here is local only. Say so.\n",
            "Stage only the files you changed. Say so.\n",
        );
        assert_eq!((c.added, c.removed, c.edited), (0, 0, 1));
        let gone: String = c.rows[0].segments.iter().filter(|s| s.kind == SegmentKind::Removed).map(|s| s.text.as_str()).collect();
        assert!(gone.contains("never push"), "{gone}");
        assert!(!gone.contains("Stage"), "{gone}");
    }

    #[test]
    fn both_versions_can_be_rebuilt() {
        let old = "# Rules\n\none two three\nkeep\nold line\nÄpfel und Birnen\n";
        let new = "# Rules\n\none 2 three\nadded\nkeep\nÄpfel und Kirschen\nend\n";
        let c = compare_text(old, new);
        assert_eq!(side(&c, SegmentKind::Added), old.lines().collect::<Vec<_>>());
        assert_eq!(side(&c, SegmentKind::Removed), new.lines().collect::<Vec<_>>());
        // The list has the same numbers as the comparison.
        assert_eq!(count_lines(old, new), LineCount { added: c.added + c.edited, removed: c.removed + c.edited });
    }

    #[test]
    fn unrelated_lines_stay_apart() {
        let c = compare_text("alpha beta gamma\n", "completely different words here\n");
        assert_eq!((c.added, c.removed, c.edited), (1, 1, 0));
    }

    #[test]
    fn line_ends_are_not_a_change() {
        let a = decode(b"one\r\ntwo\r\n").unwrap();
        assert_eq!(compare_text(&a, "one\ntwo\n").kind, Kind::Same);
        assert_eq!(compare_text("one", "one\n").kind, Kind::Same);
    }

    #[test]
    fn windows_unicode_text_is_readable() {
        assert_eq!(decode(b"\xFF\xFEa\0\xC4\0\r\0\n\0").as_deref(), Some("a\u{c4}\n"));
        assert_eq!(decode(b"a\0b"), None);
    }

    #[test]
    fn key_files_are_protected() {
        for path in ["Vault/Passwörter.kdbx", ".env", "a/.env.local", "app/Release.JKS"] {
            assert!(is_protected(path), "{path}");
        }
        for path in ["Rules/testing.md", ".env.example", "key.md", "src/keyboard.rs"] {
            assert!(!is_protected(path), "{path}");
        }
    }
}
