# Changelog

## [Unreleased]

### Fixed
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
