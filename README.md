# Change Watcher

A desktop app that shows what changed in your projects since you last looked. It is made for people who let AI agents work in several projects at once and lose track of what they commit. You open it when you want to catch up: it does not run in the background or send notifications.

![A project in Change Watcher: the changed files on the left, the comparison of a rules file on the right](docs/screenshots/compare.png)

## Features

- News across all projects: what was done since you last looked
- One comparison per file for everything you have not seen, word by word
- Pinned sentences: a warning when a rule such as "never push" disappears
- Watched files, such as rules and skills, always at the top
- The commit behind every change, and the life of a file
- A map of where a lot changed, and files that went back and forth
- A graph of all branches, and what another branch changed
- English and German, light and dark, and full keyboard control

More detail: [docs/USER-GUIDE.md](docs/USER-GUIDE.md)

![The news page: a timeline of the day and the commits of three projects](docs/screenshots/news.png)

## It only reads

The app never changes anything in a project, not even Git's own files. A test compares every file and time stamp of a repository before and after all functions have run. The app does not go online. It saves one settings file, in its own data folder. More about your data is in the [privacy policy](https://norfila.com/apps/change-watcher/privacy/).

The contents of files that usually hold keys or passwords are never shown. [How this is ensured](docs/USER-GUIDE.md#it-only-reads)

## Install

From the [Releases page](https://github.com/norfila/change-watcher/releases).

**Windows** (64-bit):

- **Installer** (`-setup.exe`): installs for your user account only, without administrator rights.
- **Portable** (`-portable.zip`): unpack it anywhere and start `Change Watcher.exe`. Settings are still kept in your user profile.

The files are not signed, so Windows may warn before the first start. The app needs Microsoft's WebView2, which Windows 11 includes; if it is missing, the app says where to get it.

**macOS** (14.5 or newer, Apple silicon and Intel), from version 0.3.0 on:

1. Open the `.dmg` and drag Change Watcher into the Applications folder.
2. Start it. macOS blocks the first start, because the app is not registered with Apple. Click **Done**, not **Move to Trash**.
3. Open System Settings → Privacy & Security, scroll down and click **Open Anyway**. This is needed once for each version you download.

It was tried on macOS 27 with Apple silicon, but not on an Intel Mac or an older macOS.

**Linux** (Ubuntu 24.04, Debian 13 or newer), from version 0.3.0 on:

- `-linux-x64.deb` is for most computers, `-linux-arm64.deb` for those with an ARM processor.
- Install it from the folder it is in, for example: `sudo apt install ./change-watcher-0.4.0-linux-x64.deb`

It was tried on Ubuntu 26.04 with an ARM processor. The x64 version was only built, checked and started automatically.

## Build from source

Needs [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 24 and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```
npm install
npm run desktop          # start for development
npm run desktop:build    # build the program and an installer
npm run desktop:build -- --no-bundle    # only the program, in target/release
npm run release          # the files for the Releases page, for your system, in target/publish/files
```

On macOS, `npm run release` needs Rust's parts for both kinds of processor: `rustup target add aarch64-apple-darwin x86_64-apple-darwin`. On Linux it makes a package for Debian and Ubuntu.

Checks:

```
npm run typecheck
npm run test:ui
npm run test:locales
cargo test --workspace
npm run lint:readonly
```

The Rust tests need `git` to set up their trial repositories; the app does not.

## Project structure

| Path | Contents |
|---|---|
| `crates/repo-reader` | Reads repositories: overview, history, comparison |
| `src-tauri` | The app window, its settings file, and opening files in other programs |
| `src` | The interface (React); texts are in `src/i18n/locales`, one file per language |

## License

[MIT](LICENSE)
