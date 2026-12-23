//! The quote route: the cheapest carrier rate for a weight.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use parcel_store::rates::{find_carrier_rate, CarrierRate};
use serde::Deserialize;

use crate::state::{to_server_error, AppState};

/// Registers the quote route.
pub fn routes() -> Router<AppState> {
    Router::new().route("/quotes", get(get_quote))
}

/// The weight that a quote is asked for.
#[derive(Deserialize)]
struct QuoteQuery {
    weight_grams: i32,
}

/// Quotes the cheapest carrier for a weight.
async fn get_quote(
    State(state): State<AppState>,
    Query(query): Query<QuoteQuery>,
) -> Result<Json<CarrierRate>, StatusCode> {
    let rate = find_carrier_rate(&state.pool, query.weight_grams)
        .await
        .map_err(to_server_error)?;
    rate.map(Json).ok_or(StatusCode::NOT_FOUND)
}
