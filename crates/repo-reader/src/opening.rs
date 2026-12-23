//! Decides how a file may be opened with another program. Nothing is started here.

use crate::compare::{decode, Content};
use crate::{Error, RepoReader, Result, Rev};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Types that are shown and never run, whatever program is set for them. Everything else could be a
/// script or a program: Windows runs `.js`, `.py` and `.sh` files when they are opened,
/// and a browser runs the scripts inside web pages, SVG images and XML files.
const DOCUMENTS: [&str; 65] = [
    "md", "markdown", "txt", "log", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "diff", "patch",
    "canvas", "css", "scss", "pdf", "rtf", "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub", // text and office, without macros
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tif", "tiff", "heic", // images
    "mp3", "wav", "ogg", "flac", "m4a", "mp4", "webm", "mkv", "mov", // sound and film
    "kt", "kts", "java", "rs", "c", "h", "cpp", "hpp", "cs", "go", "swift", "dart", "tsx", "jsx", "vue", "gradle", // code that needs a compiler
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Opening {
    /// With the program that is set for it.
    Document,
    /// Only in a text editor, because it might run otherwise.
    Text,
    /// Not at all; it can be shown in its folder.
    Other,
    Folder,
    Gone,
}

impl RepoReader {
    pub fn opening(&self, path: &str) -> Result<(PathBuf, Opening)> {
        // Collected anew, so that Windows gets its own separators.
        let full: PathBuf = self.inside(path)?.components().collect();
        if full.symlink_metadata().is_err() {
            return Ok((full, Opening::Gone));
        }
        let real = |path: &Path| path.canonicalize().map_err(|e| Error::new("unreadable", e.to_string()));
        let target = real(&full)?;
        if !target.starts_with(real(&self.root)?) {
            return Err(Error::new("outsideProject", path));
        }
        let opening = if target.is_dir() {
            Opening::Folder
        } else if is_document(&full) && is_document(&target) {
            // Both names count: a link can have another type than the file it leads to.
            Opening::Document
        } else {
            match self.content(&Rev::Disk, path) {
                Ok(Content::Bytes(bytes)) if decode(&bytes).is_some() => Opening::Text,
                _ => Opening::Other,
            }
        };
        Ok((full, opening))
    }
}

fn is_document(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| DOCUMENTS.contains(&e.to_lowercase().as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_that_can_run_counts_as_a_document() {
        let runs = "exe com bat cmd ps1 psm1 psd1 vbs vbe js jse mjs cjs wsf wsh wsc msc msi msp mst scr pif cpl hta reg lnk url scf jar jnlp py pyw pyz pl rb php sh bash zsh fish command app desktop ts lua ahk au3 docm xlsm pptm dotm xll chm hlp inf sct ws gadget application appref-ms settingcontent-ms iso img vhd vhdx kdbx html htm xhtml mhtml svg xml";
        for name in runs.split(' ') {
            assert!(!is_document(Path::new(&format!("a.{name}"))), "{name}");
            assert!(!is_document(Path::new(&format!("a.md.{}", name.to_uppercase()))), "{name}");
        }
        for name in ["README.md", "a.b.KT", "x/picture.PNG"] {
            assert!(is_document(Path::new(name)), "{name}");
        }
        assert!(!is_document(Path::new("LICENSE")) && !is_document(Path::new(".md")));
    }
}
