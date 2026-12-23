//! The shipping label of a parcel and the manifest of a depot.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::Router;
use parcel_store::parcels::find_parcel;

use crate::state::{to_server_error, AppState};

/// The template that every label is printed from.
const LABEL_TEMPLATE_PATH: &str = "api/templates/label.txt";

/// Registers the label route and the manifest route.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/parcels/:parcel_id/label", get(render_label))
        .route("/depots/:depot_id/manifest", get(get_depot_manifest))
}

/// Prints the shipping label of a parcel.
async fn render_label(
    State(state): State<AppState>,
    Path(parcel_id): Path<i64>,
) -> Result<String, StatusCode> {
    let parcel = find_parcel(&state.pool, parcel_id)
        .await
        .map_err(to_server_error)?
        .ok_or(StatusCode::NOT_FOUND)?;
    let template = std::fs::read_to_string(LABEL_TEMPLATE_PATH).map_err(to_server_error)?;
    Ok(template
        .replace("{{recipient}}", &parcel.recipient)
        .replace("{{postcode}}", &parcel.postcode)
        .replace("{{tracking_code}}", &parcel.tracking_code))
}

/// Returns the manifest that the depot wrote at its last close.
async fn get_depot_manifest(Path(depot_id): Path<i64>) -> Result<String, StatusCode> {
    let manifest_path = format!("manifests/depot-{depot_id}.csv");
    let manifest = tokio::task::spawn_blocking(move || std::fs::read_to_string(manifest_path))
        .await
        .map_err(to_server_error)?;
    manifest.map_err(|_| StatusCode::NOT_FOUND)
}
