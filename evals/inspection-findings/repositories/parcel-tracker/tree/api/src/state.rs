//! The state that every route shares and the status of a failed route.

use std::time::Duration;

use axum::http::StatusCode;
use parcel_store::Pool;

/// The time that a request to another service may take.
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);

/// The pool and the HTTP client of the process.
#[derive(Clone)]
pub struct AppState {
    pub pool: Pool,
    pub http: reqwest::Client,
}

impl AppState {
    /// Opens the pool and builds the client that every route shares.
    pub async fn connect(database_url: &str) -> Result<Self, Box<dyn std::error::Error>> {
        Ok(Self {
            pool: parcel_store::connect(database_url).await?,
            http: reqwest::Client::builder().timeout(HTTP_TIMEOUT).build()?,
        })
    }
}

/// Logs a failure and returns the status that the client sees.
pub fn to_server_error(error: impl std::fmt::Display) -> StatusCode {
    tracing::error!(%error, "a request failed");
    StatusCode::INTERNAL_SERVER_ERROR
}
