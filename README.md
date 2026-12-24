# Repo Owl

A desktop app that shows what changed in your projects since you last looked. It is made for people who let AI agents work in several projects at once and lose track of what they commit.

- **News:** the start page tells what was done in all projects that you have not marked as seen yet, with commit titles and the new text of handovers and decision logs. These are the agents' own words, not a summary by the app.
- **The day:** above the news, a timeline shows when work was done in each project, with a thin line for every commit and small bars for the last 14 days. Click a stretch of work to list its commits.
- **Since you last marked it as seen:** many commits to one file become one comparison. "Mark all as seen" sets a new starting point and says how many of the files you had opened. Watched files you never opened stay listed, compared with the version from before.
- **Lines per file:** the list has the same numbers as the comparison, such as `+12 −3`. A zero is left out. All of a new file counts as added; the comparison says if lines were removed from it later, and shows its first version.
- **What happened to a file:** a letter at the end of the row, as in Visual Studio Code: `A` added, `D` deleted, `R` renamed or moved. A file without a letter was changed. `AD` was created and deleted since you last looked; its last text can still be read. The settings can turn off the coloured names and bring back `+0` and `−0`.
- **As a list or by folder:** the list has watched files (rules, skills and what you star) at the top; the folder view shows where each file is.
- **Pinned sentences:** pin a sentence such as "never push", and the app warns you when it is no longer in its file, with the commit that removed it. Only the wording is checked; a new sentence that weakens the old one goes unnoticed.
- **Compare:** with the version you last marked as seen, the previous version or any older one, word by word, in one text or side by side.
- **Which commit:** click a change, or go to it with F8, and the line below the text names the commit that last changed it, or that removed it. Its details (`C`) show the full message and everything else it changed. A button shows the names above all changes at once.
- **Recent work:** the commits of the last days on all branches, seen or not, grouped by folder. A new group starts after a pause of an hour.
- **Map:** where a lot changed in the last 7, 14 or 30 days. The area is the number of changed lines, added up over all commits of the current branch, and colour marks what you have not marked as seen yet. Click a folder to go in, a file to compare it. Files from commits that added or deleted 100 or more at once, such as a library, are left out unless you want them.
- **Back and forth:** next to the map, the files whose own new lines were replaced or removed again in three or more commits. It can be a sign of trouble, or just polishing.
- **The life of a file:** a strip above the comparison with a bar for each commit: up for added lines, down for removed ones. Click a bar to see only that change. The button with the bars opens it, for files with two or more changes.
- **Graph:** all commits on all branches, with the lines where they split and merge, the names of branches and tags, and what is not committed yet. A click on a commit shows its message and files.
- **Another branch:** if a project has more than one branch, choose one at the top to see what it changed since it split off, file by file. Your folder stays on its branch.
- **Open a file:** right-click a file to open it with its usual program or to show it in its folder. Scripts and web pages are only opened as text, so they can't run by accident.
- **Your own names:** the pencil next to a project's name renames it in the app; the folder keeps its name.
- **Only the news you want:** the icon at the top right of the News page chooses which projects it shows. The others stay in the list with their number.
- **Keyboard:** arrow keys go through the files, Enter marks one as seen and opens the next, F8 jumps to the next change. `?` shows all keys.

English and German, light and dark. The borders between the panes can be dragged; a double-click resets them.

## It only reads

The app never changes anything in a project, not even Git's own files.

- All access is in `crates/repo-reader`, which has no function that writes. `clippy.toml` bans the known calls that could, as a safety net for later changes.
- It reads Git data with a built-in library (libgit2) without network support. It never starts `git` or a hook.
- The proof is a test that compares every file and time stamp of a repository, `.git` included, before and after all functions have run.
- It starts another program only when you open a file from the right-click menu (`src-tauri/src/open.rs`). What you do in that program can of course change the file.
  - Known document types, images and code that can't run by itself open with the program your system has set for them.
  - Scripts, unknown text files, and web pages, SVG and XML files, which can contain scripts, open in Notepad or TextEdit. On Linux they are only shown in their folder.
  - Programs, other unknown files and files that usually hold keys are only shown in their folder.
- The window itself may only open the folder picker. Rust checks every file again before it opens it, and refuses files outside the project.
- The app saves one settings file, in its own data folder (Windows: `%APPDATA%\io.github.norfila.changevisualizer`, from the app's first name). The system's web view, which draws the window, keeps its cache under `%LOCALAPPDATA%`. A project that contains the settings folder can't be added. The only text from your files that it saves are the sentences you pin.

The contents of files that usually hold keys or passwords (`.kdbx`, `.pem`, `.env` and similar) are never shown or compared. If such a file is committed, libgit2 may read it to see whether it changed, as Git does.

## Limits

- Only files Git knows about are shown. Ignored files are not.
- A line that was added and removed again between the two versions is not in the comparison, so its commits are not named there either.
- Changes appear when the window gets the focus or you press refresh, not live.
- Built and tested on Windows only. The code has no Windows-specific parts, but macOS and Linux still need a build and a test.

## Build

Needs [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 24 and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```
npm install
npm run desktop          # start for development
npm run desktop:build    # build the program and an installer
npm run desktop:build -- --no-bundle    # only the program, in target/release
```

Checks:

```
npm run typecheck
npm run test:ui
npm run test:locales
cargo test --workspace
npm run lint:readonly
```

The Rust tests need `git` to set up their trial repositories; the app does not.

## Layout

| Path | Contents |
|---|---|
| `crates/repo-reader` | Reads repositories: overview, history, comparison |
| `src-tauri` | The app window, its settings file, and opening files in other programs |
| `src` | The interface (React); texts are in `src/i18n/locales`, one file per language |

## License

[MIT](LICENSE)
