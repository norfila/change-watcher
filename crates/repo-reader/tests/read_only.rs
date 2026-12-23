//! Runs every reading function on a busy repository and checks that not one
//! byte, time stamp or file name in it has changed.
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use repo_reader::{discover, FileMark, Kind, RepoReader, Rev, Start};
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
    }
    for version in reader.versions("Rules/tests.md", 50).unwrap() {
        for rev in [Rev::Commit(version.commit.clone()), Rev::Before(version.commit.clone()), Rev::Nothing] {
            reader.compare((&rev, &version.path), (&Rev::Disk, "Rules/tests.md")).unwrap();
        }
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

    // Ticked off: gone from the list until the file changes again.
    let new = overview.changes.iter().find(|c| c.path == "new.md").unwrap();
    let mark = FileMark { fingerprint: new.fingerprint.clone(), commit: overview.head.clone() };
    let marks = HashMap::from([("new.md".to_string(), mark)]);
    let has_new = |marks: &HashMap<_, _>| {
        let o = reader.overview(&Start::Commit(first.clone()), marks).unwrap();
        o.changes.iter().any(|c| c.path == "new.md")
    };
    assert!(!has_new(&marks));
    fs::write(temp.path().join("new.md"), "new and longer\n").unwrap();
    assert!(has_new(&marks));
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
