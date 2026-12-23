#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod open;
mod store;

use repo_reader::{Comparison, discover, Error, FileHistory, FileMark, Found, LineCount, Opening, Overview, Recent, RepoReader, Result, Rev, Since, Start, Trace};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use store::{Pin, Preferences, Project, Seen, State, Store};
use tauri::Manager;

type App<'a> = tauri::State<'a, Mutex<Store>>;

const COMMITS_LISTED: usize = 2000;
const VERSIONS_LISTED: usize = 100;
/// Pins are for sentences, not for copies of files.
const PINS_KEPT: usize = 100;
const PIN_LENGTH: usize = 500;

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
            let name = folder.file_name().unwrap_or(folder.as_os_str()).to_string_lossy().into_owned();
            fresh.push(Project { id: String::new(), name, path: folder, starred: Vec::new(), seen: Seen::default(), pins: Vec::new() });
        }
    }
    let mut added = Vec::new();
    let state = change(&app, |state| {
        let mut next = state.projects.iter().filter_map(|p| p.id.parse::<u64>().ok()).max().unwrap_or(0);
        for mut project in fresh {
            next += 1;
            project.id = next.to_string();
            added.push(project.id.clone());
            state.projects.push(project);
        }
        state.projects.sort_by_key(|p| p.name.to_lowercase());
    })?;
    Ok(Added { state, added, skipped })
}

fn same_folder(a: &Path, b: &Path) -> bool {
    a == b || matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Takes the project off the list. The folder itself is not touched.
#[tauri::command(async)]
fn remove_project(app: App, id: String) -> Result<State> {
    change(&app, |state| state.projects.retain(|p| p.id != id))
}

#[tauri::command(async)]
fn set_seen(app: App, id: String, seen: Seen) -> Result<State> {
    change_project(&app, &id, |project| project.seen = seen)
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

#[tauri::command(async)]
fn file_history(app: App, id: String, path: String) -> Result<FileHistory> {
    RepoReader::open(&project(&app, &id)?.path)?.file_history(&path, VERSIONS_LISTED)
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
            let folder = match std::env::var_os("CHANGE_VISUALIZER_DATA_DIR") {
                Some(folder) => PathBuf::from(folder),
                None => app.path().app_data_dir()?,
            };
            app.manage(Mutex::new(Store::open(folder)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state, save_preferences, add_projects, remove_project, set_seen, set_starred, set_pins, find_sentence, trace_sentence, list_files, overview, removed_lines, work_since, recent, file_history, compare, line_counts, opening, open_file, show_in_folder
        ])
        .run(tauri::generate_context!())
        .expect("the app window could not be opened");
}
