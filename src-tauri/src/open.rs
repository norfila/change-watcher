//! Hands a file to another program. This is the only place in the app that starts one, and only when
//! the user picks it from the menu. `repo_reader` decides what may be opened and how.
#![allow(clippy::disallowed_methods)]

use repo_reader::{Error, Opening, Result};
use std::path::Path;
use tauri_plugin_opener::{open_path, reveal_item_in_dir};

pub fn open(path: &Path, opening: Opening) -> Result<()> {
    let done = match opening {
        // On macOS a folder such as `Tool.app` is a program.
        Opening::Folder if cfg!(target_os = "macos") => return show(path),
        Opening::Document | Opening::Folder => open_path(path, None::<&str>),
        Opening::Text => return open_as_text(path),
        Opening::Gone => return Err(Error::new("fileGone", path.display().to_string())),
        Opening::Other => return show(path),
    };
    done.map_err(failed)
}

pub fn show(path: &Path) -> Result<()> {
    reveal_item_in_dir(path).map_err(failed)
}

/// By its full path, so that no other program with the same name is started.
#[cfg(windows)]
fn open_as_text(path: &Path) -> Result<()> {
    let windows = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    // A file name can't contain quotes on Windows.
    open_path(format!("\"{}\"", path.display()), Some(format!(r"{windows}\System32\notepad.exe"))).map_err(failed)
}

#[cfg(target_os = "macos")]
fn open_as_text(path: &Path) -> Result<()> {
    open_path(path, Some("TextEdit")).map_err(failed)
}

/// With the program that is set for plain text, because no text editor is on every other system.
/// A browser would run the scripts in a web page, so then the file is only shown.
#[cfg(not(any(windows, target_os = "macos")))]
fn open_as_text(path: &Path) -> Result<()> {
    use gio::prelude::AppInfoExt;
    let is_browser = |app: &gio::AppInfo| app.supported_types().iter().any(|kind| kind.starts_with("x-scheme-handler/http"));
    match gio::AppInfo::default_for_type("text/plain", false).filter(|app| !is_browser(app)) {
        Some(editor) => editor.launch(&[gio::File::for_path(path)], None::<&gio::AppLaunchContext>).map_err(|e| Error::new("notOpened", e.to_string())),
        None => show(path),
    }
}

fn failed(error: tauri_plugin_opener::Error) -> Error {
    Error::new("notOpened", error.to_string())
}
