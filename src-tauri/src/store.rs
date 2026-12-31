//! The app's own settings: which projects are listed and what was seen.
//!
//! This is the only file in the app that writes, and it writes one file, in
//! the app's data folder. It refuses to work if that folder is inside a project.
#![allow(clippy::disallowed_methods)]

use repo_reader::{Error, FileMark, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    /// "system" or a language code.
    pub language: String,
    /// "system", "light" or "dark".
    pub theme: String,
    /// How two versions are shown: "inline" or "split" (side by side).
    pub layout: String,
    /// How the changed files are listed: "list" or "tree" (by folder).
    pub files: String,
    /// Whether a comparison names the commit above each change, not only for the chosen one.
    pub commit_names: bool,
    /// Whether the strip with all changes of a file is open above its comparison.
    pub file_life: bool,
    /// Whether the names of added and deleted files are coloured in the list of changes.
    pub color_names: bool,
    /// Whether "+0" and "−0" are left out.
    pub hide_zeros: bool,
    pub watched: Vec<String>,
    pub routine: Vec<String>,
    /// Files in which agents report; their new text is part of the news.
    pub reports: Vec<String>,
    /// Widths of the panes the user has resized, in pixels.
    pub panes: HashMap<String, u32>,
}

impl Default for Preferences {
    fn default() -> Self {
        let list = |items: &[&str]| items.iter().map(|s| s.to_string()).collect();
        Self {
            language: "system".into(),
            theme: "system".into(),
            layout: "inline".into(),
            files: "list".into(),
            commit_names: false,
            file_life: false,
            color_names: true,
            hide_zeros: true,
            watched: list(&["Rules/", "Skills/", "AGENTS.md", "CLAUDE.md"]),
            routine: list(&["HANDOVER.md", "BACKLOG.md", "DECISIONS.md", "_trash/", "*.lock", "package-lock.json"]),
            reports: list(&["HANDOVER.md", "DECISIONS.md"]),
            panes: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Seen {
    /// When everything was marked as seen, in seconds; `None` if never.
    pub at: Option<i64>,
    pub commit: Option<String>,
    /// Files ticked off since, and files that were uncommitted at that time.
    pub files: HashMap<String, FileMark>,
    /// Files whose comparison was on the screen since then, with the fingerprint they had.
    pub opened: HashMap<String, String>,
    /// Watched files that were marked as seen without being opened.
    pub unread: HashMap<String, Unread>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Unread {
    /// The commit to compare with: the look before the file was skipped.
    pub base: Option<String>,
    pub old_path: Option<String>,
    pub at: i64,
    pub opened: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    #[serde(default)]
    pub starred: Vec<String>,
    #[serde(default)]
    pub seen: Seen,
    #[serde(default)]
    pub pins: Vec<Pin>,
    /// Left out of the news page; it stays in the list of projects.
    #[serde(default)]
    pub news_hidden: bool,
}

/// A sentence that has to stay in a file. The only text from a project that is saved here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pin {
    pub path: String,
    pub text: String,
    pub at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    pub preferences: Preferences,
    pub projects: Vec<Project>,
    /// Whether the user put the projects in an order of their own. Until then they are sorted by name.
    pub own_order: bool,
    /// The highest number a project ever had.
    pub last_id: u64,
}

/// Longer names would not fit anywhere.
const NAME_LENGTH: usize = 80;

impl State {
    fn note_ids(&mut self) {
        let used = self.projects.iter().filter_map(|p| p.id.parse().ok()).max().unwrap_or(0);
        self.last_id = self.last_id.max(used);
    }

    /// Gives the project a number that no other one ever had, so that nothing kept or saved late for a removed one can end up with it.
    pub fn add(&mut self, mut project: Project) -> String {
        self.note_ids();
        self.last_id += 1;
        project.id = self.last_id.to_string();
        self.projects.push(project);
        self.last_id.to_string()
    }

    /// Only the name shown in the app; an empty one brings back the folder's name.
    pub fn rename(&mut self, id: &str, name: &str) {
        if let Some(project) = self.projects.iter_mut().find(|p| p.id == id) {
            let name: String = name.trim().chars().take(NAME_LENGTH).collect();
            project.name = if name.is_empty() { folder_name(&project.path) } else { name };
        }
        self.sort();
    }

    /// By name, unless the user has an order of their own; then new projects stay at the end.
    pub fn sort(&mut self) {
        if !self.own_order {
            self.projects.sort_by_key(|p| p.name.to_lowercase());
        }
    }

    /// Puts the projects in the order of these numbers, or by name again without any. It only moves them:
    /// numbers that are not in the list do nothing, and projects that are not named follow at the end.
    pub fn arrange(&mut self, order: Option<&[String]>) {
        self.own_order = order.is_some();
        if let Some(order) = order {
            self.projects.sort_by_key(|p| order.iter().position(|id| *id == p.id).unwrap_or(order.len()));
        }
        self.sort();
    }
}

pub fn folder_name(path: &Path) -> String {
    path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()
}

/// The app's data folder under its earlier names, newest first. They are next to the one it has now.
const EARLIER_FOLDERS: [&str; 2] = ["io.github.norfila.repo-owl", "io.github.norfila.changevisualizer"];

pub struct Store {
    folder: PathBuf,
    pub state: State,
}

impl Store {
    pub fn open(folder: PathBuf) -> Self {
        let file = folder.join("settings.json");
        if !file.exists() {
            if let Some(state) = earlier_settings(&folder) {
                let store = Self { folder, state };
                // If this fails, the next start or the next change tries again.
                let _ = store.save(&store.state);
                return store;
            }
        }
        let state = match fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                // Unreadable: keep it aside instead of overwriting it.
                let _ = fs::copy(&file, folder.join("settings.unreadable.json"));
                State::default()
            }),
            Err(_) => State::default(),
        };
        Self { folder, state }
    }

    /// Whether the app's own files would end up inside this project.
    pub fn is_inside(&self, project: &Path) -> bool {
        // The data folder may not exist yet, so its nearest existing parent counts.
        let own = self.folder.ancestors().find_map(|p| p.canonicalize().ok());
        match (own, project.canonicalize()) {
            (Some(own), Ok(project)) => own.starts_with(project),
            _ => false,
        }
    }

    /// Changes the state only if it could be saved.
    pub fn change(&mut self, edit: impl FnOnce(&mut State)) -> Result<State> {
        let mut next = self.state.clone();
        // Before the edit, which may remove the project with the highest one.
        next.note_ids();
        edit(&mut next);
        if next.projects.iter().any(|p| self.is_inside(&p.path)) {
            return Err(Error::new("containsSettings", self.folder.display().to_string()));
        }
        self.save(&next).map_err(|e| Error::new("settingsNotSaved", e.to_string()))?;
        self.state = next;
        Ok(self.state.clone())
    }

    fn save(&self, state: &State) -> std::io::Result<()> {
        fs::create_dir_all(&self.folder)?;
        let draft = self.folder.join("settings.json.new");
        fs::write(&draft, serde_json::to_vec_pretty(state)?)?;
        fs::rename(draft, self.folder.join("settings.json"))
    }
}

/// The settings from under the newest earlier name that has some. Those files are only read, never changed.
fn earlier_settings(folder: &Path) -> Option<State> {
    EARLIER_FOLDERS.iter().find_map(|name| {
        let bytes = fs::read(folder.with_file_name(name).join("settings.json")).ok()?;
        serde_json::from_slice(&bytes).ok()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(path: &Path) -> Project {
        Project { id: "1".into(), name: "x".into(), path: path.into(), starred: vec![], seen: Seen::default(), pins: vec![], news_hidden: false }
    }

    #[test]
    fn settings_survive_a_restart() {
        let temp = tempfile::tempdir().unwrap();
        let (own, other) = (temp.path().join("own"), temp.path().join("project"));
        fs::create_dir(&other).unwrap();
        let mut store = Store::open(own.clone());
        store.change(|s| s.projects.push(project(&other))).unwrap();
        store.change(|s| s.preferences.theme = "dark".into()).unwrap();
        store.change(|s| s.projects[0].news_hidden = true).unwrap();
        let again = Store::open(own.clone());
        assert!(again.state.projects[0].news_hidden);
        assert_eq!((again.state.projects.len(), again.state.preferences.theme.as_str()), (1, "dark"));
        assert_eq!(fs::read_dir(own).unwrap().count(), 1);
        assert_eq!(fs::read_dir(other).unwrap().count(), 0);
    }

    #[test]
    fn a_number_is_never_used_twice() {
        let temp = tempfile::tempdir().unwrap();
        let own = temp.path().join("own");
        fs::create_dir(&own).unwrap();
        // As in settings from before the last number was saved.
        fs::write(own.join("settings.json"), r#"{"projects":[{"id":"3","name":"a","path":"a","seen":{}}]}"#).unwrap();
        let mut store = Store::open(own.clone());
        store.change(|s| s.projects.clear()).unwrap();
        let mut store = Store::open(own);
        let mut id = String::new();
        store.change(|s| id = s.add(project(&temp.path().join("b")))).unwrap();
        assert_eq!(id, "4");
    }

    #[test]
    fn a_new_name_stays_in_the_app() {
        let temp = tempfile::tempdir().unwrap();
        let (own, folder) = (temp.path().join("own"), temp.path().join("folder"));
        fs::create_dir(&folder).unwrap();
        let mut store = Store::open(own.clone());
        store.change(|s| s.projects = vec![project(&folder), Project { id: "2".into(), name: "m".into(), ..project(&folder) }]).unwrap();
        store.change(|s| s.rename("1", "  A better name ")).unwrap();
        let names = |store: &Store| store.state.projects.iter().map(|p| p.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&Store::open(own)), ["A better name", "m"]);
        store.change(|s| s.rename("1", &"ü".repeat(200))).unwrap();
        assert_eq!(names(&store)[1].chars().count(), 80);
        store.change(|s| s.rename("1", "  ")).unwrap();
        assert_eq!(names(&store), ["folder", "m"]);
        assert_eq!((folder.is_dir(), fs::read_dir(&folder).unwrap().count()), (true, 0));
    }

    #[test]
    fn an_own_order_stays_until_it_is_given_up() {
        let temp = tempfile::tempdir().unwrap();
        let own = temp.path().join("own");
        let mut store = Store::open(own.clone());
        let named = |name: &str| Project { name: name.into(), ..project(&temp.path().join(name)) };
        store.change(|s| { for name in ["c", "a", "b"] { s.add(named(name)); } s.sort(); }).unwrap();
        let names = |store: &Store| store.state.projects.iter().map(|p| p.name.clone()).collect::<Vec<_>>().join(" ");
        assert_eq!(names(&store), "a b c");
        let ids = |list: &[&str]| list.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        // "c" has the number 1, "a" 2 and "b" 3.
        store.change(|s| s.arrange(Some(&ids(&["3", "1", "2"])))).unwrap();
        assert_eq!(names(&Store::open(own.clone())), "b c a");
        store.change(|s| s.rename("3", "z")).unwrap();
        store.change(|s| { s.add(named("0")); s.sort(); }).unwrap();
        assert_eq!(names(&store), "z c a 0", "a new name and a new project change nothing in the order");
        store.change(|s| s.arrange(Some(&ids(&["2", "99", "2"])))).unwrap();
        assert_eq!(names(&store), "a z c 0", "no project is lost or doubled");
        store.change(|s| s.arrange(None)).unwrap();
        assert_eq!(names(&Store::open(own)), "0 a c z");
    }

    #[test]
    fn settings_from_an_older_version_still_load() {
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("settings.json"), r#"{"preferences":{"language":"de","theme":"dark"},"projects":[{"id":"1","name":"a","path":"a","seen":{"at":5,"commit":null,"files":{"a.md":{"fingerprint":"f"}}}}]}"#).unwrap();
        let state = Store::open(temp.path().into()).state;
        assert_eq!((state.projects[0].seen.files.len(), state.projects[0].seen.unread.len()), (1, 0));
        assert!(state.projects[0].pins.is_empty() && !state.projects[0].news_hidden);
        assert!(!state.own_order);
        let preferences = state.preferences;
        assert_eq!((preferences.language.as_str(), preferences.layout.as_str(), preferences.files.as_str()), ("de", "inline", "list"));
        assert_eq!(preferences.reports, ["HANDOVER.md", "DECISIONS.md"]);
    }

    #[test]
    fn settings_from_under_an_earlier_name_are_taken_over_once() {
        let temp = tempfile::tempdir().unwrap();
        let (first, own) = (temp.path().join(EARLIER_FOLDERS[1]), temp.path().join("own"));
        let old = r#"{"preferences":{"theme":"dark"},"projects":[]}"#;
        fs::create_dir(&first).unwrap();
        fs::write(first.join("settings.json"), "{ broken").unwrap();
        assert_eq!(Store::open(own.clone()).state.preferences.theme, "system");
        assert!(!own.exists());
        fs::write(first.join("settings.json"), old).unwrap();
        let mut store = Store::open(own.clone());
        assert_eq!(store.state.preferences.theme, "dark");
        assert!(own.join("settings.json").exists());
        store.change(|s| s.preferences.theme = "light".into()).unwrap();
        assert_eq!(Store::open(own).state.preferences.theme, "light");
        assert_eq!(fs::read_to_string(first.join("settings.json")).unwrap(), old);
    }

    #[test]
    fn the_newest_earlier_name_counts() {
        let temp = tempfile::tempdir().unwrap();
        for (name, theme) in EARLIER_FOLDERS.iter().zip(["dark", "light"]) {
            fs::create_dir(temp.path().join(name)).unwrap();
            fs::write(temp.path().join(name).join("settings.json"), format!(r#"{{"preferences":{{"theme":"{theme}"}}}}"#)).unwrap();
        }
        assert_eq!(Store::open(temp.path().join("own")).state.preferences.theme, "dark");
    }

    #[test]
    fn never_writes_into_a_project() {
        let temp = tempfile::tempdir().unwrap();
        let mut store = Store::open(temp.path().join("a/own"));
        let error = store.change(|s| s.projects.push(project(temp.path()))).unwrap_err();
        assert_eq!(error.code, "containsSettings");
        assert!(store.state.projects.is_empty());
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 0);
    }

    #[test]
    fn an_unreadable_file_is_kept() {
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("settings.json"), "{ broken").unwrap();
        let mut store = Store::open(temp.path().into());
        store.change(|_| ()).unwrap();
        assert_eq!(fs::read_to_string(temp.path().join("settings.unreadable.json")).unwrap(), "{ broken");
    }
}
