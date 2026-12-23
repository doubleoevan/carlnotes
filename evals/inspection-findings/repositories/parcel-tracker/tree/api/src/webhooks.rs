//! The webhook test of a sender and the status of the carrier.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

use crate::state::{to_server_error, AppState};

/// Registers the webhook test and the carrier status route.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/webhooks/test", post(test_webhook))
        .route("/carrier-status", get(get_carrier_status))
}

/// The address that a sender wants a ping at.
#[derive(Deserialize)]
struct WebhookTest {
    callback_url: String,
}

/// Sends a ping to the address that a sender registered.
async fn test_webhook(
    State(state): State<AppState>,
    Json(webhook_test): Json<WebhookTest>,
) -> Result<StatusCode, StatusCode> {
    send_ping(&state.http, &webhook_test.callback_url)
        .await
        .map_err(to_server_error)
}

/// Posts the ping and returns the status of the reply.
async fn send_ping(
    client: &reqwest::Client,
    callback_url: &str,
) -> Result<StatusCode, reqwest::Error> {
    let reply = client.post(callback_url).body("ping").send().await?;
    Ok(reply.status())
}

/// Returns the status that the carrier's status page replies with.
async fn get_carrier_status(State(state): State<AppState>) -> Result<StatusCode, StatusCode> {
    read_carrier_status(&state.http)
        .await
        .map_err(to_server_error)
}

/// Reads the carrier's status page.
async fn read_carrier_status(client: &reqwest::Client) -> Result<StatusCode, reqwest::Error> {
    let reply = client
        .get("https://carrier.example.com/status")
        .send()
        .await?;
    Ok(reply.status())
}
