//! The customs forms that a sender downloads.

use axum::extract::Path;
use axum::http::StatusCode;
use axum::routing::get;
use axum::Router;

use crate::state::AppState;

/// Registers the form route.
pub fn routes() -> Router<AppState> {
    Router::new().route("/forms/:form_name", get(get_customs_form))
}

/// Returns the customs form that a name picks.
async fn get_customs_form(Path(form_name): Path<String>) -> Result<String, StatusCode> {
    let form_path = format!("api/forms/{form_name}");
    tokio::fs::read_to_string(form_path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)
}
