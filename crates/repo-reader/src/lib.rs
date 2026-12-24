//! Reads Git repositories for the change viewer.
//!
//! Nothing in this crate writes. That holds in three ways:
//! - there is no function here that writes, and `clippy.toml` in the workspace
//!   root bans the calls that could (files, processes, libgit2's write calls);
//! - libgit2 is used instead of the `git` program, so no hook, filter or other
//!   program named in a repository's configuration is ever started, and it is
//!   built without network support;
//! - `tests/read_only.rs` compares every byte and time stamp of a repository
//!   before and after each function has run.
#![forbid(unsafe_code)]

mod branches;
mod churn;
mod compare;
mod error;
mod graph;
mod history;
mod opening;
mod origins;
mod overview;
mod removed;
mod repo;
mod sentence;

pub use branches::{Branch, BranchWork};
pub use churn::{Churn, FileChurn};
pub use compare::{Comparison, Kind, LineCount, Rev, Row, Segment, SegmentKind, Since};
pub use error::{Error, Result};
pub use graph::{Graph, Label, LabelKind, Node};
pub use history::{Commit, CommitDetails, FileHistory, FileTouch, Moment, Recent, Version};
pub use opening::Opening;
pub use origins::{Origins, Step};
pub use overview::{Change, FileMark, Overview, Start};
pub use repo::{discover, RepoReader};
pub use sentence::{Found, Trace};
