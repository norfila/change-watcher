# User guide

What each part of Change Watcher shows and how it counts. For a short overview, see the [README](../README.md).

## News

- **News:** the start page tells what was done in all projects that you have not marked as seen yet, with commit titles and the new text of handovers and decision logs. These are the agents' own words, not a summary by the app.
- **The day:** above the news, a timeline shows when work was done in each project, with a thin line for every commit and small bars for the last 14 days. It lists the projects with commits on that day; a link below shows the others. Click a stretch of work to list its commits right below it, and the date to fold the day. In a low window it starts folded.
- **Only the news you want:** the icon at the top right of the News page chooses which projects it shows. The others stay in the list with their number, and the page says how many are hidden.
- **A commit in full:** click the title of a commit to see its message and files, here and in Recent work.

## Changes in a project

- **Since you last marked it as seen:** many commits to one file become one comparison. "Mark all as seen" sets a new starting point and says how many of the files you had opened. It works in every view and always marks everything that is new, not only what is listed; the button has the number, and you can undo it. Watched files you never opened stay listed, compared with the version from before.
- **What is not committed:** click the number with the amber dot to see only the files that are not committed yet, compared with the last commit. Files you already marked as seen are included.
- **As a list or by folder:** the list has watched files (rules, skills and what you star) at the top, and sorts the others by folder and name; the folder view shows where each file is.
- **Lines per file:** the list has the same numbers as the comparison, such as `+12 −3`. A zero is left out. All of a new file counts as added; the comparison says if lines were removed from it later, and shows its first version.
- **What happened to a file:** a letter at the end of the row, as in Visual Studio Code: `A` added, `D` deleted, `R` renamed or moved. A file without a letter was changed. `AD` was created and deleted since you last looked; its last text can still be read. The settings can turn off the coloured names and bring back `+0` and `−0`.
- **Pinned sentences:** pin a sentence such as "never push", and the app warns you when it is no longer in its file, with the commit that removed it. If you mark text in a comparison to pin it, whole words are taken. Only the wording is checked; a new sentence that weakens the old one goes unnoticed.
- **Another branch:** if a project has more than one branch, choose one at the top to see what it changed since it split off, file by file. Your folder stays on its branch.

## Comparing a file

- **Compare:** with the version you last marked as seen, the previous version or any older one, word by word, in one text or side by side.
- **Which commit:** click a change, or go to it with F8, and the line below the text names the commit that last changed it, or that removed it. Its details (`C`) show the full message and everything else it changed. A button shows the names above all changes at once.
- **The life of a file:** a strip above the comparison with a bar for each commit: up for added lines, down for removed ones. Click a bar to see only that change. The button with the bars opens it, for files with two or more changes.

## The history of a project

- **Recent work:** the commits of the last days on all branches, seen or not, grouped by folder. A new group starts after a pause of an hour.
- **Map:** where a lot changed in the last 7, 14 or 30 days. The area is the number of changed lines, added up over all commits of the current branch, and colour marks what you have not marked as seen yet. Click a folder to go in, a file to compare it. Files too small for a name share one tile; click it to see them. Files from commits that added or deleted 100 or more at once, such as a library, are left out unless you want them.
- **Back and forth:** next to the map, the files whose own new lines were replaced or removed again in three or more commits. It can be a sign of trouble, or just polishing.
- **Graph:** all commits on all branches, with the lines where they split and merge, the names of branches and tags, and what is not committed yet. A click on a commit shows its message and files.

## Getting around

- **Your own order:** drag a project in the list on the left to another place, or select it and press `Alt` + `↑` or `↓`. Esc stops a drag. The News page follows the same order. New projects then come at the end. "Sort all by name" in the right-click menu goes back to the order by name.
- **Menu of a project:** right-click a project in the list to open its folder, mark everything as seen, see its pinned sentences, hide it from News, move, rename or remove it.
- **Open a file:** right-click a file to open it with its usual program or to show it in its folder. Scripts and web pages are only opened as text, so they can't run by accident.
- **Your own names:** the pencil next to a project's name renames it in the app, and so does the right-click menu in the list; the folder keeps its name.
- **Keyboard:** arrow keys go through the files, Enter marks one as seen and opens the next, F8 jumps to the next change. `Alt` + `←` or the back button of the mouse goes back to the page before. `?` shows all keys. On a MacBook, hold `fn` for F8 and F10.
- The borders between the panes can be dragged; a double-click resets them.
- **Coming back:** as long as the app is open, a page keeps its filter, its open file and your place in the list.

## It only reads

The app never changes anything in a project, not even Git's own files.

- All access is in `crates/repo-reader`, which has no function that writes. `clippy.toml` bans the known calls that could, as a safety net for later changes.
- It reads Git data with a built-in library (libgit2) without network support. It never starts `git` or a hook.
- The proof is a test that compares every file and time stamp of a repository, `.git` included, before and after all functions have run.
- It starts another program only when you open a file or folder from a right-click menu (`src-tauri/src/open.rs`). What you do in that program can of course change the file.
  - Known document types, images and code that can't run by itself open with the program your system has set for them.
  - Scripts, unknown text files, and web pages, SVG and XML files, which can contain scripts, open in Notepad, TextEdit or, on Linux, the program your system has set for plain text. If that is a web browser, they are only shown in their folder.
  - Programs, other unknown files and files that usually hold keys are only shown in their folder.
- The window itself may only open the folder picker. Rust checks every file again before it opens it, and refuses files outside the project.
- The app saves one settings file, in its own data folder (Windows: `%APPDATA%\io.github.norfila.change-watcher`, macOS: `~/Library/Application Support/io.github.norfila.change-watcher`, Linux: `~/.local/share/io.github.norfila.change-watcher`). The system's web view, which draws the window, keeps its cache under `%LOCALAPPDATA%`, `~/Library`, or `~/.local/share` and `~/.cache`. A project that contains the settings folder can't be added. The only text from your files that it saves are the sentences you pin.

The contents of files that usually hold keys or passwords (`.kdbx`, `.pem`, `.env` and similar) are never shown or compared. If such a file is committed, libgit2 may read it to see whether it changed, as Git does.

## Your data and removing the app

The app keeps its data in your user account:

- **Windows:** settings in `%APPDATA%\io.github.norfila.change-watcher`, the window's working files in `%LOCALAPPDATA%\io.github.norfila.change-watcher`.
- **macOS:** settings in `~/Library/Application Support/io.github.norfila.change-watcher`, the window's working files in the folders of the same name in `~/Library/WebKit` and `~/Library/Caches`. macOS keeps a small file with that name in `~/Library/Preferences`.
- **Linux:** settings in `~/.local/share/io.github.norfila.change-watcher`, the window's working files there and in the folder of the same name in `~/.cache`.

To remove the app:

- **Windows, installer:** uninstall it in Windows' settings under Apps.
- **Windows, portable:** delete its folder.
- **macOS:** move Change Watcher from the Applications folder to the Trash.
- **Linux:** `sudo apt remove change-watcher`

The settings stay until you delete the folders above. If you used the app under its earlier name, Repo Owl, its old settings file is still there too. Your projects stay as they are.

## Limits

- Only files Git knows about are shown. Ignored files are not.
- A line that was added and removed again between the two versions is not in the comparison, so its commits are not named there either.
- Changes appear when the window gets the focus or you press refresh, not live.
