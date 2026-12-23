//! Runs every reading function on a busy repository and checks that not one
//! byte, time stamp or file name in it has changed.
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use repo_reader::{discover, FileMark, Found, Kind, Opening, RepoReader, Rev, Since, Start};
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
    commit(dir, "second\n\nCo-Authored-By: Claude <noreply@example.invalid>");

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
    let first = recent.commits.last().unwrap().id.clone();
    for start in [Start::Days(7), Start::Commit(first.clone()), Start::Commit("0".repeat(40))] {
        reader.overview(&start, &HashMap::new()).unwrap();
        for change in reader.overview(&start, &HashMap::new()).unwrap().changes {
            reader.opening(&change.path).unwrap();
        }
        reader.removed_lines(&start, &HashMap::new()).unwrap();
        let changes = reader.overview(&start, &HashMap::new()).unwrap().changes;
        let since: Vec<_> = changes.into_iter().map(|c| Since { path: c.path, old_path: c.old_path, base: c.base }).collect();
        assert!(!reader.line_counts(&since).is_empty());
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
        .map(|path| reader.file_history(path, 5).unwrap().uncommitted)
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
    let since = |path: &str, old: Option<&str>, base: Option<&String>| Since { path: path.into(), old_path: old.map(Into::into), base: base.cloned() };
    let files = [since("moved.md", Some("old.md"), Some(&base)), since("gone.md", None, Some(&base)), since("new.md", None, None), since("k.pem", None, None), since("b.bin", None, None), since("../out.md", None, None)];
    let counts = reader.line_counts(&files);
    let of = |path: &str| (counts[path].added, counts[path].removed);
    assert_eq!((of("moved.md"), of("gone.md"), of("new.md")), ((2, 1), (0, 2), (3, 0)));
    assert_eq!(counts.len(), 3, "keys, binary files and paths outside have no numbers");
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
    for path in ["../a.md", "", "C:/Windows/win.ini", "/etc/hosts"] {
        assert_eq!(of(path).unwrap_err().code, "outsideProject", "{path}");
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
