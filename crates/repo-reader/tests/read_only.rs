//! Runs every reading function on a busy repository and checks that not one
//! byte, time stamp or file name in it has changed.
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use repo_reader::{discover, FileMark, Found, Kind, LabelKind, Opening, RepoReader, Rev, Since, Start};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, SystemTime};

fn git(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .current_dir(dir)
        .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"])
        .args(args)
        .output()
        .expect("git runs");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
}

fn commit(dir: &Path, message: &str) {
    git(dir, &["add", "-A"]);
    git(dir, &["commit", "-q", "-m", message]);
}

/// Commits of the same second have no order, so tests that need one say when.
fn commit_ago(dir: &Path, message: &str, seconds: u64) {
    git(dir, &["add", "-A"]);
    let time = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs() - seconds;
    let out = Command::new("git").current_dir(dir).env("GIT_COMMITTER_DATE", format!("{time} +0000"))
        .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message])
        .output().expect("git runs");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

type Snapshot = BTreeMap<String, (Vec<u8>, SystemTime)>;

fn snapshot(root: &Path) -> Snapshot {
    fn walk(root: &Path, dir: &Path, out: &mut Snapshot) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let meta = fs::symlink_metadata(&path).unwrap();
            let name = path.strip_prefix(root).unwrap().to_string_lossy().into_owned();
            let bytes = if meta.is_file() { fs::read(&path).unwrap() } else { Vec::new() };
            out.insert(name, (bytes, meta.modified().unwrap()));
            if meta.is_dir() {
                walk(root, &path, out);
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

/// Two commits of history, a rename, then uncommitted work of every kind.
fn busy_repository(dir: &Path) {
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    fs::create_dir_all(dir.join("Rules")).unwrap();
    fs::write(dir.join("Rules/testing.md"), "# Testing\n\nRun all tests.\nTell me what you tested.\nOne more line.\n").unwrap();
    fs::write(dir.join("notes.md"), "a\nb\n").unwrap();
    fs::write(dir.join("gone.md"), "bye\n").unwrap();
    fs::write(dir.join("Äpfel.md"), "one\n").unwrap();
    commit(dir, "first");
    git(dir, &["mv", "Rules/testing.md", "Rules/tests.md"]);
    fs::write(dir.join("picture.bin"), [0u8, 1, 2]).unwrap();
    commit(dir, "second\n\nWhy it was done.\n\nNote: twice.\n\nCo-Authored-By: Claude <noreply@example.invalid>");

    fs::write(dir.join("Rules/tests.md"), "# Testing\n\nRun some tests.\nTell me what you tested.\nOne more line.\n").unwrap();
    fs::write(dir.join("new.md"), "new\n").unwrap();
    fs::write(dir.join("Passwörter.kdbx"), "secret").unwrap();
    fs::write(dir.join("staged.md"), "staged\n").unwrap();
    git(dir, &["add", "staged.md"]);
    fs::remove_file(dir.join("gone.md")).unwrap();
    // Same content, other time: this is what makes `git status` rewrite its index.
    let later = SystemTime::now() + Duration::from_secs(120);
    fs::File::options().write(true).open(dir.join("notes.md")).unwrap().set_modified(later).unwrap();
}

#[test]
fn reading_changes_nothing() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    busy_repository(dir);
    let before = snapshot(dir);

    assert_eq!(discover(dir), vec![dir.to_path_buf()]);
    let reader = RepoReader::open(dir).unwrap();
    let recent = reader.recent(30, 100).unwrap();
    let own: Vec<_> = recent.commits.iter().filter(|commit| !commit.merge).map(|commit| (&commit.id, commit.time, &commit.subject)).collect();
    let activity = reader.activity(30, 100).unwrap();
    assert!(reader.churn(30, 100).unwrap().files.iter().any(|file| file.path == "Rules/tests.md"));
    assert_eq!(activity.iter().map(|moment| (&moment.id, moment.time, &moment.subject)).collect::<Vec<_>>(), own);
    let first = recent.commits.last().unwrap().id.clone();
    assert_eq!(reader.graph(100).unwrap().nodes.len(), recent.commits.len());
    assert!(reader.branches().unwrap().is_empty());
    let work = reader.branch_work(&format!("refs/heads/{}", reader.overview(&Start::Days(7), &HashMap::new()).unwrap().branch.unwrap())).unwrap();
    assert_eq!((work.commits, work.behind, work.changes.len()), (0, 0, 0));
    reader.file_history("notes.md", Some(&work.tip), 5).unwrap();
    reader.version_counts("notes.md", Some(&work.tip), 5).unwrap();
    assert!(!reader.version_counts("Rules/tests.md", None, 5).unwrap().is_empty());
    let second = reader.commit(&recent.commits[0].id).unwrap();
    assert_eq!((second.commit.subject.as_str(), second.message.as_str()), ("second", "Why it was done.\n\nNote: twice."));
    assert_eq!((second.commit.helpers.len(), second.commit.file_count), (1, 2));
    assert_eq!(reader.commit("nonsense").unwrap_err().code, "notFound");
    for start in [Start::Days(7), Start::Commit(first.clone()), Start::Commit("0".repeat(40))] {
        reader.overview(&start, &HashMap::new()).unwrap();
        for change in reader.overview(&start, &HashMap::new()).unwrap().changes {
            reader.opening(&change.path).unwrap();
        }
        reader.removed_lines(&start, &HashMap::new()).unwrap();
        let changes = reader.overview(&start, &HashMap::new()).unwrap().changes;
        let since: Vec<_> = changes.into_iter().map(|c| Since { path: c.path, old_path: c.old_path, base: c.base, to: None }).collect();
        assert!(!reader.line_counts(&since).is_empty());
        for file in &since {
            assert_eq!(reader.origins(file).unwrap().is_none(), file.path.ends_with(".kdbx") || file.path.ends_with(".bin"), "{}", file.path);
        }
        assert!(!reader.work_since(&start, 100).unwrap().commits.is_empty());
        // Outdated marks make it look for changes that were undone.
        for commit in [None, Some(first.clone()), Some(recent.commits[0].id.clone())] {
            let mark = FileMark { fingerprint: "old".into(), commit, uncommitted: true };
            let marks = ["notes.md", "gone.md", "never.md"].map(|path| (path.to_string(), mark.clone()));
            assert!(reader.overview(&start, &marks.into()).unwrap().changes.iter().any(|c| c.undone));
        }
    }
    for version in reader.versions("Rules/tests.md", 50).unwrap() {
        for rev in [Rev::Commit(version.commit.clone()), Rev::Before(version.commit.clone()), Rev::Nothing] {
            reader.compare((&rev, &version.path), (&Rev::Disk, "Rules/tests.md")).unwrap();
        }
    }
    for path in reader.files().unwrap() {
        reader.find_sentence("tell me", &path);
        reader.trace_sentence("tell me", &path).unwrap();
    }
    let open: Vec<bool> = ["new.md", "picture.bin", "Passwörter.kdbx", "notes.md", "gone.md", "Äpfel.md"]
        .iter()
        .map(|path| reader.file_history(path, None, 5).unwrap().uncommitted)
        .collect();
    assert_eq!(open, [true, false, true, false, true, false]);
    for path in ["new.md", "picture.bin", "Passwörter.kdbx", "notes.md", "gone.md", "Äpfel.md"] {
        reader.compare((&Rev::Commit(first.clone()), path), (&Rev::Disk, path)).unwrap();
    }
    drop(reader);

    let after = snapshot(dir);
    assert_eq!(before.keys().collect::<Vec<_>>(), after.keys().collect::<Vec<_>>(), "files appeared or vanished");
    for (name, state) in &before {
        assert!(*state == after[name], "{name} was changed");
    }
}

/// Proves the check above can fail: plain `git status` does rewrite the index here.
#[test]
fn the_check_notices_a_write() {
    let temp = tempfile::tempdir().unwrap();
    busy_repository(temp.path());
    let before = snapshot(temp.path());
    git(temp.path(), &["status"]);
    assert!(before != snapshot(temp.path()));
}

#[test]
fn overview_lists_everything_since_the_last_look() {
    let temp = tempfile::tempdir().unwrap();
    busy_repository(temp.path());
    let reader = RepoReader::open(temp.path()).unwrap();
    let first = reader.recent(30, 10).unwrap().commits.last().unwrap().id.clone();
    let overview = reader.overview(&Start::Commit(first.clone()), &HashMap::new()).unwrap();
    let list: BTreeMap<_, _> = overview.changes.iter().map(|c| (c.path.as_str(), (c.status, c.uncommitted, c.commits))).collect();
    assert_eq!(list["Rules/tests.md"], ("renamed", true, 1));
    assert_eq!(list["picture.bin"], ("added", false, 1));
    assert_eq!(list["gone.md"], ("deleted", true, 0));
    assert_eq!(list["new.md"], ("untracked", true, 0));
    assert_eq!(list["staged.md"], ("added", true, 0));
    assert_eq!(list["Passwörter.kdbx"], ("untracked", true, 0));
    assert!(!list.contains_key("notes.md"), "only its time differs");
    assert_eq!(list.len(), 6);
    assert_eq!((overview.commits, overview.uncommitted, overview.branch.as_deref()), (1, 5, Some("main")));

    let work = reader.work_since(&Start::Commit(first.clone()), 100).unwrap();
    assert_eq!((work.commits.len(), work.cut), (overview.commits, false), "the news and the overview agree");
    assert!(work.commits.iter().all(|c| c.id != first));
    assert!(reader.work_since(&Start::Nothing, 1).unwrap().cut);

    // Ticked off: gone from the list until the file changes again.
    let new = overview.changes.iter().find(|c| c.path == "new.md").unwrap();
    let mark = FileMark { fingerprint: new.fingerprint.clone(), commit: overview.head.clone(), uncommitted: new.uncommitted };
    let marks = HashMap::from([("new.md".to_string(), mark)]);
    let has_new = |marks: &HashMap<_, _>| {
        let o = reader.overview(&Start::Commit(first.clone()), marks).unwrap();
        o.changes.iter().any(|c| c.path == "new.md")
    };
    assert!(!has_new(&marks));
    fs::write(temp.path().join("new.md"), "new and longer\n").unwrap();
    assert!(has_new(&marks));
}

/// Ticks one file off and returns what the list says about later changes.
struct Ticked {
    dir: tempfile::TempDir,
    start: Start,
    marks: HashMap<String, FileMark>,
}

impl Ticked {
    /// `Rules/a.md` and `b.md` are committed and marked as seen; `work` then changes something and `path` is ticked off.
    fn new(path: &str, work: impl Fn(&Path)) -> Self {
        let dir = tempfile::tempdir().unwrap();
        git(dir.path(), &["init", "-q", "-b", "main"]);
        fs::create_dir(dir.path().join("Rules")).unwrap();
        fs::write(dir.path().join("Rules/a.md"), "never push\nask first\nkeep it short\n").unwrap();
        fs::write(dir.path().join("b.md"), "b\n").unwrap();
        commit(dir.path(), "first");
        let head = RepoReader::open(dir.path()).unwrap().overview(&Start::Nothing, &HashMap::new()).unwrap().head;
        let mut ticked = Self { dir, start: Start::Commit(head.unwrap()), marks: HashMap::new() };
        work(ticked.dir.path());
        ticked.tick(path);
        assert!(ticked.list().iter().all(|c| c.0 != path), "a ticked file is not listed");
        ticked
    }

    fn overview(&self) -> repo_reader::Overview {
        RepoReader::open(self.dir.path()).unwrap().overview(&self.start, &self.marks).unwrap()
    }

    fn tick(&mut self, path: &str) {
        let overview = self.overview();
        let change = overview.changes.iter().find(|c| c.path == path).expect("listed before it is ticked off");
        if let Some(old) = &change.old_path {
            self.marks.remove(old);
        }
        let mark = FileMark { fingerprint: change.fingerprint.clone(), commit: overview.head.clone(), uncommitted: change.uncommitted };
        self.marks.insert(path.into(), mark);
    }

    fn list(&self) -> Vec<(String, &'static str, bool)> {
        self.overview().changes.into_iter().map(|c| (c.path, c.status, c.undone)).collect()
    }
}

fn weaken(dir: &Path) {
    fs::write(dir.join("Rules/a.md"), "ask first\nkeep it short\n").unwrap();
}

fn restore(dir: &Path) {
    fs::write(dir.join("Rules/a.md"), "never push\nask first\nkeep it short\n").unwrap();
}

#[test]
fn a_ticked_change_that_is_undone_comes_back() {
    let mut t = Ticked::new("Rules/a.md", |dir| {
        weaken(dir);
        commit(dir, "weaker");
    });
    restore(t.dir.path());
    assert_eq!(t.list().len(), 1, "undone, not committed yet");
    commit(t.dir.path(), "undo");
    assert_eq!(t.list(), [("Rules/a.md".into(), "modified", true)]);

    // The comparison starts at the version that was ticked off, and counts from there.
    let change = t.overview().changes.remove(0);
    assert_eq!(change.commits, 1);
    let reader = RepoReader::open(t.dir.path()).unwrap();
    let rows = reader.compare((&Rev::Commit(change.base.unwrap()), "Rules/a.md"), (&Rev::Disk, "Rules/a.md")).unwrap();
    assert_eq!((rows.added, rows.removed), (1, 0));

    t.tick("Rules/a.md");
    assert_eq!(t.list(), []);
}

#[test]
fn ticked_uncommitted_work_that_is_thrown_away_comes_back() {
    let mut t = Ticked::new("Rules/a.md", weaken);
    git(t.dir.path(), &["checkout", "-q", "--", "Rules/a.md"]);
    assert_eq!(t.list(), [("Rules/a.md".into(), "modified", true)]);
    t.tick("Rules/a.md");
    assert_eq!(t.list(), []);

    let t = Ticked::new("new.md", |dir| fs::write(dir.join("new.md"), "new\n").unwrap());
    assert_eq!(t.overview().seen_open, ["new.md"]);
    fs::remove_file(t.dir.path().join("new.md")).unwrap();
    assert_eq!(t.list(), [("new.md".into(), "deleted", true)]);
}

#[test]
fn a_ticked_deletion_or_move_that_is_undone_comes_back() {
    let t = Ticked::new("b.md", |dir| {
        fs::remove_file(dir.join("b.md")).unwrap();
        commit(dir, "delete");
    });
    git(t.dir.path(), &["revert", "--no-edit", "HEAD"]);
    assert_eq!(t.list(), [("b.md".into(), "added", true)]);

    let mut t = Ticked::new("c.md", |dir| {
        git(dir, &["mv", "Rules/a.md", "c.md"]);
        commit(dir, "move");
    });
    git(t.dir.path(), &["revert", "--no-edit", "HEAD"]);
    assert_eq!(t.list(), [("Rules/a.md".into(), "renamed", true)]);
    t.tick("Rules/a.md");
    assert_eq!(t.list(), []);
}

#[test]
fn files_that_came_and_went_are_listed() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let (write, remove) = (|name: &str, text: &str| fs::write(dir.join(name), text).unwrap(), |name: &str| fs::remove_file(dir.join(name)).unwrap());
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    write("old.md", "was here before\n");
    commit(dir, "first");
    let reader = RepoReader::open(dir).unwrap();
    let start = Start::Commit(reader.overview(&Start::Nothing, &HashMap::new()).unwrap().head.unwrap());
    write("short.md", "one\n");
    write("open.md", "a\nb\n");
    write("before.md", "this file gets another name\nand keeps its text\n");
    write("back.md", "came back\n");
    commit(dir, "create");
    write("short.md", "one\ntwo\n");
    git(dir, &["mv", "before.md", "after.md"]);
    remove("back.md");
    commit(dir, "change");
    remove("short.md");
    remove("old.md");
    write("back.md", "came back\n");
    commit(dir, "delete");
    remove("open.md");
    write("never.md", "not in any commit\n");
    remove("never.md");

    let mut marks = HashMap::new();
    let list = |marks: &HashMap<String, FileMark>| {
        let overview = RepoReader::open(dir).unwrap().overview(&start, marks).unwrap();
        let rows: Vec<_> = overview.changes.iter().map(|c| (c.path.clone(), c.status, c.brief, c.uncommitted, c.commits)).collect();
        (rows, overview)
    };
    let (rows, overview) = list(&marks);
    let brief: Vec<_> = rows.iter().filter(|row| row.2).cloned().collect();
    assert_eq!(brief, [("open.md".into(), "deleted", true, true, 1), ("short.md".into(), "deleted", true, false, 3)]);
    let mut others: Vec<_> = rows.iter().filter(|row| !row.2).map(|row| (row.0.as_str(), row.1)).collect();
    others.sort_unstable();
    assert_eq!(others, [("after.md", "added"), ("back.md", "added"), ("old.md", "deleted")]);

    // The comparison and the numbers show the last text.
    let since: Vec<_> = overview.changes.iter().filter(|c| c.brief).map(|c| Since { path: c.path.clone(), base: c.base.clone(), ..Since::default() }).collect();
    let counts = reader.line_counts(&since);
    assert_eq!((counts["short.md"].removed, counts["open.md"].removed), (2, 2));

    // Ticked off, they are gone, also once the deletion is committed.
    for change in overview.changes.iter().filter(|c| c.brief) {
        marks.insert(change.path.clone(), FileMark { fingerprint: change.fingerprint.clone(), commit: overview.head.clone(), uncommitted: change.uncommitted });
    }
    let (rows, overview) = list(&marks);
    assert!(rows.iter().all(|row| !row.2));
    assert_eq!(overview.seen_open, ["open.md"]);
    commit(dir, "delete the other");
    assert!(list(&marks).0.iter().all(|row| !row.2));

    // With a new start nothing is left of them.
    let start = Start::Commit(overview.head.unwrap());
    assert!(reader.overview(&start, &marks).unwrap().changes.iter().all(|c| !c.brief));
}

#[test]
fn a_ticked_file_with_only_a_new_time_stays_quiet() {
    let mut t = Ticked::new("Rules/a.md", |dir| {
        weaken(dir);
        commit(dir, "weaker");
    });
    // "Mark all as seen" moves the start here, and the mark may still be around.
    t.start = Start::Commit(t.overview().head.unwrap());
    std::thread::sleep(Duration::from_millis(20));
    weaken(t.dir.path());
    assert_eq!(t.list(), []);
}

/// The move itself was seen, so a later change is compared with the file in its new place.
#[test]
fn a_change_after_a_ticked_move_is_a_normal_change() {
    let t = Ticked::new("c.md", |dir| {
        git(dir, &["mv", "Rules/a.md", "c.md"]);
        commit(dir, "move");
    });
    fs::write(t.dir.path().join("c.md"), "never push\nask first\nkeep it very short\n").unwrap();
    let change = t.overview().changes.remove(0);
    assert_eq!((change.path.as_str(), change.old_path, change.status), ("c.md", None, "modified"));
}

#[test]
fn versions_follow_a_rename_and_key_files_stay_closed() {
    let temp = tempfile::tempdir().unwrap();
    busy_repository(temp.path());
    let reader = RepoReader::open(temp.path()).unwrap();
    let versions = reader.versions("Rules/tests.md", 10).unwrap();
    let names: Vec<_> = versions.iter().map(|v| (v.subject.as_str(), v.path.as_str())).collect();
    assert_eq!(names, [("second", "Rules/tests.md"), ("first", "Rules/testing.md")]);
    let c = reader.compare((&Rev::Commit(versions[1].commit.clone()), "Rules/testing.md"), (&Rev::Disk, "Rules/tests.md")).unwrap();
    assert_eq!((c.kind, c.edited, c.added, c.removed), (Kind::Text, 1, 0, 0));
    let vault = reader.compare((&Rev::Nothing, "Passwörter.kdbx"), (&Rev::Disk, "Passwörter.kdbx")).unwrap();
    assert_eq!((vault.kind, vault.rows.len()), (Kind::Protected, 0));
    assert_eq!(reader.recent(30, 10).unwrap().commits[0].helpers, ["Claude"]);
}

#[test]
fn each_version_counts_what_its_commit_changed() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    let lines = |from: usize, to: usize| (from..to).map(|n| format!("line number {n}\n")).collect::<String>();
    let steps: [(&str, Option<String>); 5] = [("made", Some(lines(0, 30))), ("cut", Some(lines(0, 20))), ("moved", None), ("more", Some(lines(0, 25))), ("binary", Some("a\0b".into()))];
    let mut name = "old.md";
    for (n, (message, text)) in steps.iter().enumerate() {
        match text {
            Some(text) => fs::write(dir.join(name), text).unwrap(),
            None => {
                git(dir, &["mv", "old.md", "new.md"]);
                name = "new.md";
                fs::write(dir.join(name), lines(0, 20) + "one more line\n").unwrap();
            }
        }
        commit_ago(dir, message, 100 - n as u64);
    }
    let reader = RepoReader::open(dir).unwrap();
    let numbers = |limit: usize| {
        let counts = reader.version_counts("new.md", None, limit).unwrap();
        let versions = reader.file_history("new.md", None, limit).unwrap().versions;
        versions.iter().map(|v| (v.subject.clone(), counts.get(&v.commit).map(|c| (c.added, c.removed)))).collect::<Vec<_>>()
    };
    let expected = [("binary", None), ("more", Some((5, 1))), ("moved", Some((1, 0))), ("cut", Some((0, 10))), ("made", Some((30, 0)))];
    let expected: Vec<_> = expected.iter().map(|(name, counts)| (name.to_string(), *counts)).collect();
    assert_eq!(numbers(10), expected);
    // Also where the list ends: the name before is known.
    assert_eq!(numbers(3), expected[..3]);
}

#[test]
fn lines_removed_along_the_way_are_counted() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    fs::write(dir.join("new.md"), "a\nb\nc\nd\ne\nf\n").unwrap();
    fs::write(dir.join("gone.md"), "x\ny\n").unwrap();
    fs::write(dir.join("k.pem"), "1\n2\n").unwrap();
    commit(dir, "first");
    fs::write(dir.join("new.md"), "a\nb\nc\nd\ne\n").unwrap();
    fs::write(dir.join("k.pem"), "1\n").unwrap();
    commit(dir, "one line less");
    let reader = RepoReader::open(dir).unwrap();
    let marked = reader.recent(30, 10).unwrap().commits.into_iter().find(|c| c.subject == "one line less").unwrap().id;
    git(dir, &["mv", "new.md", "moved.md"]);
    fs::remove_file(dir.join("gone.md")).unwrap();
    commit(dir, "move");
    fs::write(dir.join("moved.md"), "a\nb\nC\nd\n").unwrap();

    // Everything is new since the start, and still three lines were removed or rewritten.
    let all = reader.removed_lines(&Start::Nothing, &HashMap::new()).unwrap();
    assert_eq!(all, HashMap::from([("moved.md".to_string(), 3)]));
    // Ticked off after the first of them.
    let mark = FileMark { fingerprint: "old".into(), commit: Some(marked), uncommitted: false };
    let rest = reader.removed_lines(&Start::Nothing, &HashMap::from([("moved.md".to_string(), mark)])).unwrap();
    assert_eq!(rest["moved.md"], 2);
}

#[test]
fn line_counts_fit_the_comparison() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    fs::write(dir.join("old.md"), "a\nthe second line here\nc\n").unwrap();
    fs::write(dir.join("gone.md"), "x\ny\n").unwrap();
    commit(dir, "first");
    let reader = RepoReader::open(dir).unwrap();
    let base = reader.recent(30, 10).unwrap().commits[0].id.clone();
    git(dir, &["mv", "old.md", "moved.md"]);
    fs::write(dir.join("moved.md"), "a\nthe second row here\nc\nd\n").unwrap();
    fs::remove_file(dir.join("gone.md")).unwrap();
    fs::write(dir.join("new.md"), "1\n2\n3\n").unwrap();
    fs::write(dir.join("k.pem"), "1\n").unwrap();
    fs::write(dir.join("b.bin"), b"a\0b").unwrap();
    let since = |path: &str, old: Option<&str>, base: Option<&String>| Since { path: path.into(), old_path: old.map(Into::into), base: base.cloned(), to: None };
    let files = [since("moved.md", Some("old.md"), Some(&base)), since("gone.md", None, Some(&base)), since("new.md", None, None), since("k.pem", None, None), since("b.bin", None, None), since("../out.md", None, None)];
    let counts = reader.line_counts(&files);
    let of = |path: &str| (counts[path].added, counts[path].removed);
    assert_eq!((of("moved.md"), of("gone.md"), of("new.md")), ((2, 1), (0, 2), (3, 0)));
    assert_eq!(counts.len(), 3, "keys, binary files and paths outside have no numbers");
}

/// The names of the commits behind the lines, "?" where there is none and "open" for uncommitted work.
fn behind(reader: &RepoReader, path: &str, old_path: Option<&str>, base: Option<String>) -> (String, String) {
    let file = Since { path: path.into(), old_path: old_path.map(Into::into), base, to: None };
    let origins = reader.origins(&file).unwrap().unwrap();
    let name = |step: &Option<usize>| match step.map(|n| &origins.steps[n]) {
        None => "?",
        Some(step) if step.commit.is_none() => "open",
        Some(step) => step.subject.as_str(),
    };
    let names = |lines: &[Option<usize>]| lines.iter().map(name).collect::<Vec<_>>().join(" ");
    (names(&origins.added), names(&origins.removed))
}

#[test]
fn each_changed_line_has_its_commit() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
    write("a.md", "one\ntwo\nthree\nfour\nfive\n");
    commit(dir, "first");
    write("a.md", "one\ntwo\n\nmiddle\nthree\nfour\nfive\n");
    commit(dir, "second");
    git(dir, &["mv", "a.md", "b.md"]);
    commit(dir, "moved");
    write("b.md", "one\n\nmiddle\nthree is new\nfour\nfive\n");
    commit(dir, "third");
    write("other.md", "x\n");
    commit(dir, "elsewhere");
    write("b.md", "one\r\n\r\nmiddle\r\nthree is new\r\nfour\r\nlast\r\n");
    let reader = RepoReader::open(dir).unwrap();
    let commits = reader.recent(30, 100).unwrap().commits;
    let id = |subject: &str| commits.iter().find(|c| c.subject == subject).map(|c| c.id.clone());
    let is = |(added, removed): (String, String), a: &str, r: &str| assert_eq!((added.as_str(), removed.as_str()), (a, r));

    is(behind(&reader, "b.md", Some("a.md"), id("first")), "? second second third ? open", "? third third ? open");
    // The whole file, and a start later on.
    is(behind(&reader, "b.md", None, None), "first second second third first open", "");
    is(behind(&reader, "b.md", None, id("elsewhere")), "? ? ? ? ? open", "? ? ? ? ? open");
    // Renamed and not committed yet.
    fs::rename(dir.join("b.md"), dir.join("c.md")).unwrap();
    is(behind(&reader, "c.md", Some("b.md"), id("moved")), "? ? ? third ? open", "? third ? ? third ? open");
    // Renamed twice, the second time not committed: its name in the last commit is not known here.
    let twice = Since { path: "c.md".into(), old_path: Some("a.md".into()), base: id("first"), to: None };
    assert!(reader.origins(&twice).unwrap().is_none());
}

#[test]
fn a_merge_does_not_take_the_credit() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    let write = |text: &str| fs::write(dir.join("a.md"), text).unwrap();
    write("1\n2\n3\n4\n5\n6\n7\n8\n9\n");
    commit(dir, "first");
    git(dir, &["checkout", "-q", "-b", "side"]);
    write("top\n1\n3\n4\n5\n6\n7\n8\n9\n");
    commit(dir, "side");
    git(dir, &["checkout", "-q", "main"]);
    write("1\n2\n3\n4\n5\n6\n7\n9\nend\n");
    commit(dir, "main");
    git(dir, &["merge", "-q", "--no-ff", "-m", "merge", "side"]);
    let reader = RepoReader::open(dir).unwrap();
    let commits = reader.recent(30, 100).unwrap().commits;
    let id = |subject: &str| commits.iter().find(|c| c.subject == subject).map(|c| c.id.clone());
    assert_eq!(behind(&reader, "a.md", None, id("first")), ("side ? ? ? ? ? ? ? main".into(), "? side ? ? ? ? ? main ?".into()));
    // On its own, the merge is what it brought in.
    let merge = reader.commit(&id("merge").unwrap()).unwrap();
    assert_eq!((merge.commit.merge, merge.commit.files.len(), merge.commit.files[0].path.as_str()), (true, 1, "a.md"));
    // The side branch began before this start.
    assert_eq!(behind(&reader, "a.md", None, id("main")), ("side ? ? ? ? ? ? ? ?".into(), "? side ? ? ? ? ? ? ?".into()));
}

#[test]
fn the_graph_has_every_branch_once() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    assert!(RepoReader::open(dir).unwrap().graph(10).unwrap().nodes.is_empty());
    let step = |name: &str| {
        fs::write(dir.join(name), name).unwrap();
        commit(dir, name);
    };
    step("first");
    git(dir, &["tag", "v1"]);
    git(dir, &["tag", "-a", "v1-notes", "-m", "with a message"]);
    git(dir, &["tag", "tree", "HEAD^{tree}"]);
    git(dir, &["checkout", "-q", "-b", "side"]);
    step("side");
    git(dir, &["checkout", "-q", "main"]);
    step("main");
    git(dir, &["merge", "-q", "--no-ff", "-m", "merge", "side"]);
    git(dir, &["checkout", "-q", "-b", "open", "side"]);
    step("open");
    git(dir, &["update-ref", "refs/remotes/origin/main", "main~1"]);
    git(dir, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    fs::write(dir.join("open"), "stashed").unwrap();
    git(dir, &["stash", "-q"]);

    let reader = RepoReader::open(dir).unwrap();
    let graph = reader.graph(100).unwrap();
    assert_eq!((graph.nodes.len(), graph.cut), (5, false));
    let at = |subject: &str| graph.nodes.iter().position(|node| node.subject == subject).unwrap();
    let labels = |subject: &str| graph.nodes[at(subject)].labels.iter().map(|l| format!("{:?} {}{}", l.kind, l.name, if l.current { "*" } else { "" })).collect::<Vec<_>>().join(", ");
    assert_eq!(labels("open"), "Branch open*");
    assert_eq!((labels("merge"), labels("side"), labels("main")), ("Branch main".into(), "Branch side".into(), "Remote origin/main".into()));
    assert_eq!(labels("first"), "Tag v1, Tag v1-notes");
    assert_eq!(graph.head.as_ref(), Some(&graph.nodes[at("open")].id));
    assert_eq!(graph.nodes[at("merge")].parents, [graph.nodes[at("main")].id.clone(), graph.nodes[at("side")].id.clone()]);
    for (index, node) in graph.nodes.iter().enumerate() {
        assert!(node.parents.iter().all(|parent| graph.nodes[index + 1..].iter().any(|later| later.id == *parent)));
    }
    assert!(reader.graph(2).unwrap().cut);
    git(dir, &["checkout", "-q", "--detach", "main"]);
    let away = RepoReader::open(dir).unwrap().graph(100).unwrap();
    assert!(away.nodes.iter().any(|n| n.subject == "merge" && n.labels[0].kind == LabelKind::Head && n.labels.len() == 2));
}

#[test]
fn another_branch_shows_only_its_own_work() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
    write("a.md", "one\ntwo\nthree\n");
    write("old.md", "a file\nthat only\ngets a new name\n");
    commit(dir, "first");
    git(dir, &["checkout", "-q", "-b", "side"]);
    write("a.md", "one\ntwo from the side\nthree\n");
    commit(dir, "side one");
    write("a.md", "one\ntwo from the side\nthree\nfour\n");
    git(dir, &["mv", "old.md", "new.md"]);
    commit(dir, "side two");
    git(dir, &["checkout", "-q", "main"]);
    write("later.md", "only on main\n");
    commit(dir, "main goes on");
    write("a.md", "not committed\n");
    git(dir, &["update-ref", "refs/remotes/origin/side", "side"]);
    git(dir, &["update-ref", "refs/remotes/origin/ahead", "side~1"]);
    git(dir, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/ahead"]);

    let before = snapshot(dir);
    let reader = RepoReader::open(dir).unwrap();
    let names: Vec<_> = reader.branches().unwrap().into_iter().map(|b| (b.id, b.name, b.remote)).collect();
    assert_eq!(names, [("refs/heads/side".into(), "side".into(), false), ("refs/remotes/origin/ahead".to_string(), "origin/ahead".to_string(), true)]);
    // Neither the newer commit on main nor uncommitted work looks like a change of the branch.
    let work = reader.branch_work("refs/heads/side").unwrap();
    assert_eq!((work.commits, work.behind, work.split.is_some()), (2, 1, true));
    let files: Vec<_> = work.changes.iter().map(|c| (c.path.as_str(), c.old_path.as_deref(), c.status, c.commits)).collect();
    assert_eq!(files, [("a.md", None, "modified", 2), ("new.md", Some("old.md"), "renamed", 1)]);
    let file = Since { path: "a.md".into(), old_path: None, base: work.base.clone(), to: Some(work.tip.clone()) };
    let counted = reader.line_counts(std::slice::from_ref(&file))["a.md"];
    assert_eq!((counted.added, counted.removed), (2, 1));
    let origins = reader.origins(&file).unwrap().unwrap();
    let by = |line: &Option<usize>| line.map_or("?", |step| origins.steps[step].subject.as_str());
    assert_eq!(origins.added.iter().map(by).collect::<Vec<_>>(), ["?", "side one", "?", "side two"]);
    assert_eq!(origins.removed.iter().map(by).collect::<Vec<_>>(), ["?", "side one", "?"]);
    let history = reader.file_history("new.md", Some(&work.tip), 10).unwrap();
    assert_eq!((history.uncommitted, history.versions.iter().map(|v| v.subject.as_str()).collect::<Vec<_>>()), (false, vec!["side two", "first"]));
    assert!(before == snapshot(dir), "looking at a branch changed something");

    // The branch took over main; that is not its own work either.
    git(dir, &["checkout", "-q", "-f", "side"]);
    git(dir, &["merge", "-q", "--no-ff", "-m", "take over main", "main"]);
    git(dir, &["checkout", "-q", "main"]);
    let work = RepoReader::open(dir).unwrap().branch_work("refs/heads/side").unwrap();
    assert_eq!((work.commits, work.behind, work.changes.len()), (3, 0, 2));
    git(dir, &["merge", "-q", "side"]);
    let work = RepoReader::open(dir).unwrap().branch_work("refs/heads/side").unwrap();
    assert_eq!((work.commits, work.changes.len()), (0, 0));

    // A history of its own: the newest versions are compared.
    git(dir, &["checkout", "-q", "--orphan", "apart"]);
    write("a.md", "one\nrewritten\n");
    commit(dir, "a new beginning");
    git(dir, &["checkout", "-q", "main"]);
    let reader = RepoReader::open(dir).unwrap();
    let work = reader.branch_work("refs/heads/apart").unwrap();
    assert_eq!((work.split, work.commits, work.changes.len()), (None, 1, 1));
    let file = Since { path: "a.md".into(), old_path: None, base: work.base, to: Some(work.tip) };
    let origins = reader.origins(&file).unwrap().unwrap();
    assert_eq!((origins.steps.len(), origins.added[1]), (1, Some(0)));
    for id in ["refs/heads/nowhere", "refs/tags/v1", "HEAD", "", "refs/heads/../../config"] {
        assert_eq!(reader.branch_work(id).unwrap_err().code, "branchGone", "{id}");
    }
}

#[test]
fn scripts_are_only_opened_as_text() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    fs::create_dir(dir.join("docs")).unwrap();
    for name in ["docs/a.md", "run.bat", "tool.py", "page.html", "LICENSE", "k.pem", ".env"] {
        fs::write(dir.join(name), "text\n").unwrap();
    }
    fs::write(dir.join("app.exe"), b"MZ\0\0").unwrap();
    let reader = RepoReader::open(dir).unwrap();
    let of = |path: &str| reader.opening(path).map(|(_, opening)| opening);
    assert_eq!(of("docs/a.md").unwrap(), Opening::Document);
    assert_eq!(of("docs").unwrap(), Opening::Folder);
    assert_eq!(of("deleted.md").unwrap(), Opening::Gone);
    for name in ["run.bat", "tool.py", "page.html", "LICENSE"] {
        assert_eq!(of(name).unwrap(), Opening::Text, "{name}");
    }
    for name in ["app.exe", "k.pem", ".env"] {
        assert_eq!(of(name).unwrap(), Opening::Other, "{name}");
    }
    for path in ["../a.md", "", "/etc/hosts"] {
        assert_eq!(of(path).unwrap_err().code, "outsideProject", "{path}");
    }
    // Only Windows has drive letters; elsewhere this names a file inside the project that is not there.
    let drive = of("C:/Windows/win.ini");
    if cfg!(windows) {
        assert_eq!(drive.unwrap_err().code, "outsideProject");
    } else {
        assert_eq!(drive.unwrap(), Opening::Gone);
    }
}

#[test]
fn a_lost_sentence_is_traced_to_its_commit() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    busy_repository(dir);
    let reader = RepoReader::open(dir).unwrap();
    let files = reader.files().unwrap();
    for path in ["Rules/tests.md", "new.md", "staged.md", "notes.md", "Äpfel.md"] {
        assert!(files.iter().any(|f| f == path), "{path} in {files:?}");
    }
    assert!(!files.iter().any(|f| f == "Rules/testing.md"));
    assert_eq!(reader.find_sentence("tell me what you tested", "Rules/tests.md"), Found::Here);
    assert_eq!(reader.find_sentence("Run all tests.", "Rules/tests.md"), Found::Missing);
    assert_eq!(reader.find_sentence("bye", "gone.md"), Found::FileGone);
    for path in ["Passwörter.kdbx", "picture.bin", "../x.md"] {
        assert_eq!(reader.find_sentence("secret", path), Found::Unreadable, "{path}");
    }

    // Lost on disk only, then committed, then under the old name of the file.
    let trace = reader.trace_sentence("Run all tests.", "Rules/tests.md").unwrap().unwrap();
    assert_eq!((trace.last.subject.as_str(), trace.lost.is_none()), ("second", true));
    commit(dir, "weaker");
    fs::write(dir.join("Rules/tests.md"), "other\n").unwrap();
    commit(dir, "later");
    let trace = reader.trace_sentence("Run all tests.", "Rules/tests.md").unwrap().unwrap();
    assert_eq!((trace.last.subject.as_str(), trace.lost.unwrap().subject.as_str()), ("second", "weaker"));
    let trace = reader.trace_sentence("Run all tests.", "Rules/testing.md").unwrap().unwrap();
    assert_eq!((trace.last.subject.as_str(), trace.lost.unwrap().subject.as_str()), ("first", "second"));
    assert!(reader.trace_sentence("never written", "Rules/tests.md").unwrap().is_none());
}

#[test]
fn paths_cannot_leave_the_project() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("project");
    fs::create_dir(&dir).unwrap();
    busy_repository(&dir);
    fs::write(temp.path().join("outside.txt"), "private").unwrap();
    let reader = RepoReader::open(&dir).unwrap();
    let absolute = temp.path().join("outside.txt").to_string_lossy().into_owned();
    for path in ["../outside.txt", "Rules/../../outside.txt", absolute.as_str(), ""] {
        let error = reader.compare((&Rev::Nothing, "new.md"), (&Rev::Disk, path)).unwrap_err();
        assert_eq!(error.code, "outsideProject", "{path}");
    }
    assert_eq!(RepoReader::open(temp.path()).err().unwrap().code, "notARepository");
}

#[test]
fn a_repository_without_commits_works() {
    let temp = tempfile::tempdir().unwrap();
    git(temp.path(), &["init", "-q"]);
    fs::write(temp.path().join("a.md"), "a\n").unwrap();
    let reader = RepoReader::open(temp.path()).unwrap();
    let overview = reader.overview(&Start::Days(7), &HashMap::new()).unwrap();
    assert_eq!((overview.head, overview.changes.len()), (None, 1));
    assert!(reader.recent(7, 10).unwrap().commits.is_empty());
    assert!(reader.versions("a.md", 10).unwrap().is_empty());
}

#[test]
fn churn_finds_lines_that_are_replaced_again() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    git(dir, &["init", "-q", "-b", "main"]);
    git(dir, &["config", "core.autocrlf", "false"]);
    let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
    let rest = "stays one\nstays two\nstays three\nstays four\n";
    write("a.md", &format!("old line\nstays here\n{rest}"));
    write("ends.md", "one\ntwo\n");
    write("key.pem", "secret one\n");
    commit_ago(dir, "first", 400);
    let base = RepoReader::open(dir).unwrap().recent(30, 10).unwrap().commits[0].id.clone();
    // Only what is new in this time can be replaced again, so `old line` counts because the first commit is in it.
    write("a.md", &format!("try one\nstays here\n{rest}"));
    write("ends.md", "one\r\ntwo\r\n");
    write("key.pem", "secret two\n");
    commit_ago(dir, "second", 300);
    git(dir, &["mv", "a.md", "b.md"]);
    write("b.md", &format!("try two\nstays here\n{rest}"));
    commit_ago(dir, "third: renamed, a line replaced", 200);
    write("b.md", &format!("stays here\ntry two\n{rest}"));
    fs::create_dir(dir.join("lib")).unwrap();
    for n in 0..100 {
        write(&format!("lib/{n}.txt"), &format!("file {n}\n"));
    }
    commit_ago(dir, "fourth: a line moves, a library comes in", 100);

    let churn = RepoReader::open(dir).unwrap().churn(30, 100).unwrap();
    assert!(!churn.cut);
    let file = |path: &str| churn.files.iter().find(|file| file.path == path);
    let b = file("b.md").unwrap();
    assert_eq!((b.again, b.again_commits, b.commits, b.bulk), (2, 2, 4, 0));
    assert_eq!((b.base.clone(), b.old_path.clone(), b.gone), (None, None, false));
    assert!(file("a.md").is_none(), "the file goes by its new name");
    assert_eq!((file("ends.md").unwrap().added, file("ends.md").unwrap().removed), (2, 0), "line ends are not a change");
    assert!(file("key.pem").is_none(), "files with keys stay closed");
    assert_eq!((file("lib/7.txt").unwrap().added, file("lib/7.txt").unwrap().bulk), (1, 1));

    // The file was edited before it was renamed; in the version to compare with it has its old name.
    let three = RepoReader::open(dir).unwrap().churn(30, 3).unwrap();
    let b = three.files.iter().find(|file| file.path == "b.md").unwrap();
    assert_eq!((b.base.as_ref(), b.old_path.as_deref()), (Some(&base), Some("a.md")));

    let short = RepoReader::open(dir).unwrap().churn(30, 1).unwrap();
    assert!(short.cut);
    let b = short.files.iter().find(|file| file.path == "b.md").unwrap();
    assert_eq!((b.again, b.old_path.clone()), (0, None));
    assert!(b.base.is_some() && b.base != Some(base));

    // Another branch does not count, because a file is compared with the one in the folder.
    git(dir, &["checkout", "-q", "-b", "side"]);
    write("side.md", "only there\n");
    commit_ago(dir, "side", 50);
    git(dir, &["checkout", "-q", "main"]);
    assert!(RepoReader::open(dir).unwrap().churn(30, 100).unwrap().files.iter().all(|file| file.path != "side.md"));
}
