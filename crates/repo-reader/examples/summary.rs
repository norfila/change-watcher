//! Prints what the app would show for the given folders, with timings:
//! cargo run --release -p repo-reader --example summary -- <folder>...
use repo_reader::{RepoReader, Start};
use std::{collections::HashMap, path::Path, time::Instant};

fn main() {
    std::thread::scope(|scope| {
        for folder in std::env::args().skip(1) {
            scope.spawn(move || match line(&folder) {
                Ok(text) => println!("{text}"),
                Err(e) => println!("{folder}: {e}"),
            });
        }
    });
}

fn line(folder: &str) -> repo_reader::Result<String> {
    let start = Instant::now();
    let reader = RepoReader::open(Path::new(folder))?;
    let overview = reader.overview(&Start::Days(7), &HashMap::new())?;
    let a = start.elapsed();
    let recent = reader.recent(30, 2000)?;
    let b = start.elapsed() - a;
    let most = overview.changes.iter().max_by_key(|c| c.commits).map(|c| (c.path.clone(), c.commits));
    let versions = most.as_ref().map(|(p, _)| reader.versions(p, 100)).transpose()?.map_or(0, |v| v.len());
    let c = start.elapsed() - a - b;
    Ok(format!(
        "{:22} changes {:5} uncommitted {:5} commits {:4} | 30 days {:4} | {versions} versions of {most:?} | overview {a:.1?} recent {b:.1?} versions {c:.1?}",
        Path::new(folder).file_name().unwrap_or_default().to_string_lossy(), overview.changes.len(), overview.uncommitted, overview.commits, recent.commits.len()
    ))
}
