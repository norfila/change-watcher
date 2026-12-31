#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod open;
mod store;

use repo_reader::{Branch, BranchWork, Churn, CommitDetails, Comparison, discover, Error, FileHistory, FileMark, Found, Graph, LineCount, Moment, Opening, Origins, Overview, Recent, RepoReader, Result, Rev, Since, Start, Trace};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use store::{folder_name, Pin, Preferences, Project, Seen, State, Store};
use tauri::window::Color;
use tauri::{Manager, Theme, WebviewWindow};

type App<'a> = tauri::State<'a, Mutex<Store>>;

const COMMITS_LISTED: usize = 2000;
const VERSIONS_LISTED: usize = 100;
/// Pins are for sentences, not for copies of files.
const PINS_KEPT: usize = 100;
const PIN_LENGTH: usize = 500;

/// `--bg` in styles.css, for the moment before the first picture of the page.
const LIGHT: Color = Color(0xF4, 0xF5, 0xF8, 0xFF);
const DARK: Color = Color(0x14, 0x17, 0x1F, 0xFF);
/// If the page has not said by then that it is ready, something is wrong with it, and an empty window says more than none.
const SHOWN_AFTER: Duration = Duration::from_secs(5);

fn project(app: &App, id: &str) -> Result<Project> {
    let store = app.lock().unwrap_or_else(|e| e.into_inner());
    let found = store.state.projects.iter().find(|p| p.id == id).cloned();
    found.ok_or_else(|| Error::new("notFound", id))
}

fn change(app: &App, edit: impl FnOnce(&mut State)) -> Result<State> {
    app.lock().unwrap_or_else(|e| e.into_inner()).change(edit)
}

fn change_project(app: &App, id: &str, edit: impl FnOnce(&mut Project)) -> Result<State> {
    change(app, |state| {
        if let Some(project) = state.projects.iter_mut().find(|p| p.id == id) {
            edit(project);
        }
    })
}

/// The window starts hidden; the page calls this when it has something to show.
#[tauri::command]
fn show_window(window: WebviewWindow) {
    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Without this the window is white until the page is drawn.
fn prepare(window: WebviewWindow, theme: &str) {
    let dark = match theme {
        "dark" => true,
        "light" => false,
        _ => window.theme().is_ok_and(|theme| theme == Theme::Dark),
    };
    let _ = window.set_background_color(Some(if dark { DARK } else { LIGHT }));
    std::thread::spawn(move || {
        std::thread::sleep(SHOWN_AFTER);
        show_window(window);
    });
}

#[tauri::command]
fn load_state(app: App) -> State {
    app.lock().unwrap_or_else(|e| e.into_inner()).state.clone()
}

#[tauri::command(async)]
fn save_preferences(app: App, preferences: Preferences) -> Result<State> {
    change(&app, |state| state.preferences = preferences)
}

#[derive(Serialize)]
struct Skipped {
    path: PathBuf,
    code: &'static str,
}

#[derive(Serialize)]
struct Added {
    state: State,
    added: Vec<String>,
    skipped: Vec<Skipped>,
}

/// Adds each folder, or the projects found inside it.
#[tauri::command(async)]
fn add_projects(app: App, paths: Vec<PathBuf>) -> Result<Added> {
    let mut fresh: Vec<Project> = Vec::new();
    let mut skipped = Vec::new();
    for path in paths {
        let found = discover(&path);
        if found.is_empty() {
            skipped.push(Skipped { path, code: "noProjectFound" });
            continue;
        }
        for folder in found {
            let store = app.lock().unwrap_or_else(|e| e.into_inner());
            let known = store.state.projects.iter().chain(&fresh).any(|p| same_folder(&p.path, &folder));
            let code = if known {
                Some("alreadyAdded")
            } else if store.is_inside(&folder) {
                Some("containsSettings")
            } else {
                RepoReader::open(&folder).err().map(|e| e.code)
            };
            if let Some(code) = code {
                skipped.push(Skipped { path: folder, code });
                continue;
            }
            let name = folder_name(&folder);
            fresh.push(Project { id: String::new(), name, path: folder, starred: Vec::new(), seen: Seen::default(), pins: Vec::new(), news_hidden: false });
        }
    }
    let mut added = Vec::new();
    let state = change(&app, |state| {
        for project in fresh {
            added.push(state.add(project));
        }
        state.sort();
    })?;
    Ok(Added { state, added, skipped })
}

fn same_folder(a: &Path, b: &Path) -> bool {
    a == b || matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Changes the name in the app. The folder keeps its own.
#[tauri::command(async)]
fn rename_project(app: App, id: String, name: String) -> Result<State> {
    change(&app, |state| state.rename(&id, &name))
}

#[tauri::command(async)]
fn set_news_hidden(app: App, id: String, hidden: bool) -> Result<State> {
    change_project(&app, &id, |project| project.news_hidden = hidden)
}

/// The order in the list; without one they are sorted by name.
#[tauri::command(async)]
fn arrange_projects(app: App, order: Option<Vec<String>>) -> Result<State> {
    change(&app, |state| state.arrange(order.as_deref()))
}

/// Takes the project off the list. The folder itself is not touched.
#[tauri::command(async)]
fn remove_project(app: App, id: String) -> Result<State> {
    change(&app, |state| state.projects.retain(|p| p.id != id))
}

/// Stars that move along with their files are saved in the same step.
#[tauri::command(async)]
fn set_seen(app: App, id: String, seen: Seen, starred: Option<Vec<String>>) -> Result<State> {
    change_project(&app, &id, |project| {
        project.seen = seen;
        if let Some(starred) = starred {
            project.starred = starred;
        }
    })
}

#[tauri::command(async)]
fn set_starred(app: App, id: String, starred: Vec<String>) -> Result<State> {
    change_project(&app, &id, |project| project.starred = starred)
}

#[tauri::command(async)]
fn set_pins(app: App, id: String, pins: Vec<Pin>) -> Result<State> {
    if pins.len() > PINS_KEPT || pins.iter().any(|pin| pin.text.chars().count() > PIN_LENGTH) {
        return Err(Error::new("pinTooLarge", id));
    }
    change_project(&app, &id, |project| project.pins = pins)
}

/// Whether the sentence stands in each of these files.
#[tauri::command(async)]
fn find_sentence(app: App, id: String, text: String, paths: Vec<String>) -> Result<Vec<Found>> {
    let reader = RepoReader::open(&project(&app, &id)?.path)?;
    Ok(paths.iter().map(|path| reader.find_sentence(&text, path)).collect())
}

#[tauri::command(async)]
fn trace_sentence(app: App, id: String, text: String, path: String) -> Result<Option<Trace>> {
    RepoReader::open(&project(&app, &id)?.path)?.trace_sentence(&text, &path)
}

#[tauri::command(async)]
fn list_files(app: App, id: String) -> Result<Vec<String>> {
    RepoReader::open(&project(&app, &id)?.path)?.files()
}

/// Without `days`: since the last look, or the last 7 days if there was none. The window
/// passes what it shows as `seen`, because that may not be saved yet.
#[tauri::command(async)]
fn overview(app: App, id: String, days: Option<i64>, seen: Option<Seen>) -> Result<Overview> {
    let project = project(&app, &id)?;
    let (start, marks) = range(days, seen.unwrap_or(project.seen));
    RepoReader::open(&project.path)?.overview(&start, &marks)
}

/// Lines removed or rewritten by file, for the same time as the overview.
#[tauri::command(async)]
fn removed_lines(app: App, id: String, days: Option<i64>, seen: Option<Seen>) -> Result<HashMap<String, usize>> {
    let project = project(&app, &id)?;
    let (start, marks) = range(days, seen.unwrap_or(project.seen));
    RepoReader::open(&project.path)?.removed_lines(&start, &marks)
}

/// Marks only count since the last look.
fn range(days: Option<i64>, seen: Seen) -> (Start, HashMap<String, FileMark>) {
    match days {
        Some(days) => (Start::Days(days.clamp(1, 3650)), HashMap::new()),
        None => (start_of(&seen), seen.files),
    }
}

fn start_of(seen: &Seen) -> Start {
    match (seen.at, &seen.commit) {
        (None, _) => Start::Days(7),
        (Some(_), Some(commit)) => Start::Commit(commit.clone()),
        (Some(_), None) => Start::Nothing,
    }
}

/// The commits since the last look, for the news.
#[tauri::command(async)]
fn work_since(app: App, id: String, seen: Seen) -> Result<Recent> {
    RepoReader::open(&project(&app, &id)?.path)?.work_since(&start_of(&seen), COMMITS_LISTED)
}

#[tauri::command(async)]
fn recent(app: App, id: String, days: i64) -> Result<Recent> {
    RepoReader::open(&project(&app, &id)?.path)?.recent(days.clamp(1, 3650), COMMITS_LISTED)
}

/// When work was committed, for the day on the news page.
#[tauri::command(async)]
fn activity(app: App, id: String, days: i64) -> Result<Vec<Moment>> {
    RepoReader::open(&project(&app, &id)?.path)?.activity(days.clamp(1, 3650), COMMITS_LISTED)
}

#[tauri::command(async)]
fn churn(app: App, id: String, days: i64) -> Result<Churn> {
    RepoReader::open(&project(&app, &id)?.path)?.churn(days.clamp(1, 3650), COMMITS_LISTED)
}

/// The branches the project folder is not on.
#[tauri::command(async)]
fn branches(app: App, id: String) -> Result<Vec<Branch>> {
    RepoReader::open(&project(&app, &id)?.path)?.branches()
}

/// What another branch changed. Nothing is switched.
#[tauri::command(async)]
fn branch_work(app: App, id: String, branch: String) -> Result<BranchWork> {
    RepoReader::open(&project(&app, &id)?.path)?.branch_work(&branch)
}

/// All commits on all branches, for the graph.
#[tauri::command(async)]
fn graph(app: App, id: String) -> Result<Graph> {
    RepoReader::open(&project(&app, &id)?.path)?.graph(COMMITS_LISTED)
}

/// The full message and the files of one commit.
#[tauri::command(async)]
fn commit(app: App, id: String, commit: String) -> Result<CommitDetails> {
    RepoReader::open(&project(&app, &id)?.path)?.commit(&commit)
}

#[tauri::command(async)]
fn file_history(app: App, id: String, path: String, to: Option<String>) -> Result<FileHistory> {
    RepoReader::open(&project(&app, &id)?.path)?.file_history(&path, to.as_deref(), VERSIONS_LISTED)
}

/// How many lines each of these commits added to the file and removed from it.
#[tauri::command(async)]
fn version_counts(app: App, id: String, path: String, to: Option<String>) -> Result<HashMap<String, LineCount>> {
    RepoReader::open(&project(&app, &id)?.path)?.version_counts(&path, to.as_deref(), VERSIONS_LISTED)
}

#[derive(Deserialize)]
struct Side {
    rev: Rev,
    path: String,
}

#[tauri::command(async)]
fn compare(app: App, id: String, old: Side, new: Side) -> Result<Comparison> {
    RepoReader::open(&project(&app, &id)?.path)?.compare((&old.rev, &old.path), (&new.rev, &new.path))
}

/// How many lines the comparison of each file shows as added and removed.
#[tauri::command(async)]
fn line_counts(app: App, id: String, files: Vec<Since>) -> Result<HashMap<String, LineCount>> {
    Ok(RepoReader::open(&project(&app, &id)?.path)?.line_counts(&files))
}

/// The commit behind each changed line of a comparison.
#[tauri::command(async)]
fn origins(app: App, id: String, file: Since) -> Result<Option<Origins>> {
    RepoReader::open(&project(&app, &id)?.path)?.origins(&file)
}

/// How a file or folder may be opened, for the menu.
#[tauri::command(async)]
fn opening(app: App, id: String, path: String) -> Result<Opening> {
    Ok(RepoReader::open(&project(&app, &id)?.path)?.opening(&path)?.1)
}

/// Decides again how to open it, so that it does not matter what the window asks for.
#[tauri::command(async)]
fn open_file(app: App, id: String, path: String) -> Result<()> {
    let (path, opening) = RepoReader::open(&project(&app, &id)?.path)?.opening(&path)?;
    open::open(&path, opening)
}

#[tauri::command(async)]
fn show_in_folder(app: App, id: String, path: String) -> Result<()> {
    let (path, _) = RepoReader::open(&project(&app, &id)?.path)?.opening(&path)?;
    open::show(&path)
}

/// Shows the project's folder in the file manager, also when its Git history can't be read.
#[tauri::command(async)]
fn open_project(app: App, id: String) -> Result<()> {
    let path = project(&app, &id)?.path;
    if !path.is_dir() {
        return Err(Error::new("folderMissing", path.display().to_string()));
    }
    open::open(&path, Opening::Folder)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // The variable is for trying things out without touching real settings.
            let folder = match std::env::var_os("CHANGE_WATCHER_DATA_DIR") {
                Some(folder) => PathBuf::from(folder),
                None => app.path().app_data_dir()?,
            };
            let store = Store::open(folder);
            if let Some(window) = app.get_webview_window("main") {
                prepare(window, &store.state.preferences.theme);
            }
            app.manage(Mutex::new(store));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_window, load_state, save_preferences, add_projects, rename_project, set_news_hidden, arrange_projects, remove_project, set_seen, set_starred, set_pins, find_sentence, trace_sentence, list_files, overview, removed_lines, work_since, recent, activity, churn, branches, branch_work, graph, commit, file_history, version_counts, compare, line_counts, origins, opening, open_file, show_in_folder, open_project
        ])
        .run(tauri::generate_context!())
        .expect("the app window could not be opened");
}
