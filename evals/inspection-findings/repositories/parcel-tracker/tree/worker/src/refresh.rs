//! The recount of a depot's parcels from its scanner feed.

use futures::future::join_all;
use futures::stream::{self, StreamExt};

/// The most priority depots recounted at once.
const PRIORITY_CONCURRENCY: usize = 8;

/// Recounts one depot's parcels from its scanner feed.
async fn refresh_depot(client: &reqwest::Client, depot_id: i64) -> Result<(), reqwest::Error> {
    let recount_url = format!("https://scanners.internal/depots/{depot_id}/recount");
    client.post(recount_url).send().await?.error_for_status()?;
    Ok(())
}

/// Recounts the parcels of every depot.
pub async fn refresh_all_depots(client: &reqwest::Client, depot_ids: &[i64]) {
    let recounts = depot_ids
        .iter()
        .map(|depot_id| refresh_depot(client, *depot_id));
    let outcomes = join_all(recounts).await;
    for (depot_id, outcome) in depot_ids.iter().zip(outcomes) {
        if let Err(error) = outcome {
            tracing::warn!(depot_id, %error, "a depot's recount failed");
        }
    }
}

/// Recounts the priority depots, a few at a time, and returns how many failed.
pub async fn refresh_priority_depots(client: &reqwest::Client, depot_ids: &[i64]) -> usize {
    stream::iter(depot_ids)
        .map(|depot_id| refresh_depot(client, *depot_id))
        .buffer_unordered(PRIORITY_CONCURRENCY)
        .filter(|outcome| std::future::ready(outcome.is_err()))
        .count()
        .await
}
