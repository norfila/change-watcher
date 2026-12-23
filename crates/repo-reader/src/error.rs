use serde::Serialize;

pub type Result<T> = std::result::Result<T, Error>;

/// `code` is what the interface translates; `detail` is for looking closer.
#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub detail: String,
}

impl Error {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into() }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

impl std::error::Error for Error {}

impl From<git2::Error> for Error {
    fn from(e: git2::Error) -> Self {
        let code = match e.code() {
            git2::ErrorCode::Owner => "notOwner",
            git2::ErrorCode::NotFound => "notFound",
            _ => "git",
        };
        Self::new(code, e.message().to_string())
    }
}
