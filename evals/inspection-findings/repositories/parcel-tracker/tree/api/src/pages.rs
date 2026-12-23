//! The public pages: a parcel's tracking page and the help page.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use parcel_store::parcels::find_parcel_by_tracking_code;

use crate::state::{to_server_error, AppState};

/// Registers the public pages.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/track/:tracking_code", get(get_tracking_page))
        .route("/help", get(get_help_page))
}

/// Shows where the parcel of a tracking code is going.
async fn get_tracking_page(
    State(state): State<AppState>,
    Path(tracking_code): Path<String>,
) -> Result<Html<String>, StatusCode> {
    let parcel = find_parcel_by_tracking_code(&state.pool, &tracking_code)
        .await
        .map_err(to_server_error)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Html(format!(
        "<h1>Parcel {tracking_code}</h1><p>On its way to {}, {}.</p>",
        parcel.recipient, parcel.postcode
    )))
}

/// Shows the help page.
async fn get_help_page() -> Html<&'static str> {
    Html("<h1>Help</h1><p>Enter the tracking code from your receipt to follow a parcel.</p>")
}
