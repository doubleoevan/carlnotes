//! The parcel routes: a depot's report, one parcel's summary and a postcode's parcels.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use parcel_store::parcels::{build_depot_report, build_parcel_summary, list_parcels_by_postcode};
use parcel_store::{Parcel, ParcelStatus, ParcelSummary};

use crate::state::{to_server_error, AppState};

/// Registers the parcel routes.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/depots/:depot_id/report", get(get_depot_report))
        .route("/parcels/:parcel_id", get(get_parcel_summary))
        .route("/postcodes/:postcode/parcels", get(list_postcode_parcels))
}

/// Returns each parcel in a depot with its latest scan.
async fn get_depot_report(
    State(state): State<AppState>,
    Path(depot_id): Path<i64>,
) -> Result<Json<Vec<ParcelStatus>>, StatusCode> {
    let report = build_depot_report(&state.pool, depot_id)
        .await
        .map_err(to_server_error)?;
    Ok(Json(report))
}

/// Returns a parcel with its latest scans.
async fn get_parcel_summary(
    State(state): State<AppState>,
    Path(parcel_id): Path<i64>,
) -> Result<Json<ParcelSummary>, StatusCode> {
    let summary = build_parcel_summary(&state.pool, parcel_id)
        .await
        .map_err(to_server_error)?;
    summary.map(Json).ok_or(StatusCode::NOT_FOUND)
}

/// Returns the newest parcels of a postcode.
async fn list_postcode_parcels(
    State(state): State<AppState>,
    Path(postcode): Path<String>,
) -> Result<Json<Vec<Parcel>>, StatusCode> {
    let parcels = list_parcels_by_postcode(&state.pool, &postcode)
        .await
        .map_err(to_server_error)?;
    Ok(Json(parcels))
}
