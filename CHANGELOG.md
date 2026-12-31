# Changelog

## [0.4.0] - 2026-12-31

### Added
- The projects in the list on the left can be put in any order: drag them, or use Alt + ↑ and Alt + ↓. News, the day and the dialogs follow it. "Sort all by name" brings back the old order; until you move a project, nothing changes.
- A right click on a project opens a menu: open its folder, mark all as seen, pinned sentences, hide it from News, move, rename or remove it. The project need not be open.
- Alt + ← and the back button of the mouse go back to the page before.
- Everything is as you left it when you come back to a page: the filter, the open file, folded groups and the place in the list, as long as the app is open.
- A dialog asks before it throws away what you typed.
- The titles of commits on the News page and in Recent work open the details of the commit.
- The News page says how many projects are hidden, and has a button that chooses projects when all of them are.
- A notice with "Undo" says where a file went after a click on its star.

### Changed
- The day on the News page shows only the projects with commits on that day, and can be folded. In a low window it starts folded. The commits of a stretch of work open right below their project.
- The News page uses the width of a wide window, and News stays in sight above the list of projects.
- Files are sorted by folder and name.
- The map joins files that are too small for a name in one tile; a click shows them.
- Long names and paths are cut in the middle, so that the end that tells them apart stays. "…/" shows that a path is shortened.
- The warning about a pinned sentence takes one line in a low window, to leave more room for the text.
- Numbers are written as in the language of the app, no longer as in that of the system.
- Small buttons are easier to hit, and texts that only explained what one sees are gone.

### Fixed
- The window no longer scrolls away once a file in a long list counts as opened.
- The filter finds files in folded groups too, and stays when you switch to the uncommitted files.
- A notice stays while the pointer or the keyboard is on it.
- Save and Cancel stay in sight in a low window, and the arrows for the next change are off at the first and last one.
- Pinning a text that was marked only in part takes whole words.
- After you pin a sentence, Esc closes the dialog. When a button goes away, such as "Undo", the keyboard goes on in the page.
- macOS: a dropdown opened with the mouse listens to the arrow keys and Esc. Before, the arrow keys opened another file behind it, and Esc closed the comparison or the settings.
- macOS: in the graph, the arrow keys go on from the commit you clicked, not from the top.
- macOS: the overview of keys names Cmd instead of Ctrl, and Shift + F10 opens the menu of a file as it says.
- Linux: the description of the package no longer ends with "(none)".

## [0.3.0] - 2026-12-25

### Added
- The number of uncommitted files is a button now: it shows only those files, compared with the last commit, also when they were marked as seen before.
- A download for macOS 14.5 or newer, for Apple silicon and Intel. It has not been tried on an Intel Mac yet.
- A download for Linux, for Ubuntu 24.04, Debian 13 or newer, for x64 and ARM. The x64 version has not been tried by hand yet.

### Changed
- "Mark all as seen" works in every view, whatever is chosen under "Compare with" or typed as a filter. It says how many files it marks, and is off when there is nothing new.
- The numbers above the changes say "new" when they count from the time you last marked the project as seen, so that "0 commits" does not look like a total.

## [0.2.0] - 2026-12-24

### Changed
- The app is now called Change Watcher; it was Repo Owl. On its first start it copies the settings of the earlier version and leaves the old file as it is.
- The app has a new icon: binoculars instead of the owl.

## [0.1.0] - 2026-12-24

First release, for Windows.

### Added
- News page: what was done in all projects since you last looked, with a timeline of the day.
- Changes since you last marked a project as seen, as a list or by folder, compared word by word, in one text or side by side.
- Watched files, such as rules and skills, and pinned sentences with a warning when one disappears.
- The commit behind every change, and every change of a file over time.
- A map of where a lot changed, files that went back and forth, a graph of all branches, and what another branch changed.
- Opening files from a right-click menu; what could run by accident only opens as text.
- English and German, light and dark, keyboard control.
