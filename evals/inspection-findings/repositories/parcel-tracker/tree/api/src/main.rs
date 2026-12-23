//! The parcel API: reports, quotes, labels, forms and pages over the parcel store.

mod forms;
mod labels;
mod pages;
mod parcels;
mod quotes;
mod state;
mod webhooks;

use axum::Router;

use crate::state::AppState;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let state = AppState::connect(&std::env::var("DATABASE_URL")?).await?;
    let router = Router::new()
        .merge(forms::routes())
        .merge(labels::routes())
        .merge(pages::routes())
        .merge(parcels::routes())
        .merge(quotes::routes())
        .merge(webhooks::routes())
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await?;
    axum::serve(listener, router).await?;
    Ok(())
}
