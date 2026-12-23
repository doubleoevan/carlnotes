//! The parcel worker: the hourly recount of the priority depots and the daily recount of every depot.

mod refresh;

use std::time::Duration;

use parcel_store::depots::list_depot_page;
use parcel_store::{Depot, Pool, StoreError};

/// The time between two recounts of the priority depots.
const RECOUNT_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// The time that a scanner feed may take to reply.
const SCANNER_TIMEOUT: Duration = Duration::from_secs(30);

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = parcel_store::connect(&std::env::var("DATABASE_URL")?).await?;
    let client = reqwest::Client::builder()
        .timeout(SCANNER_TIMEOUT)
        .build()?;

    let mut recounts = tokio::time::interval(RECOUNT_INTERVAL);
    for hour in 0_u64.. {
        recounts.tick().await;
        let depots = list_depots(&pool).await?;
        let priority_ids: Vec<i64> = depots
            .iter()
            .filter(|depot| depot.is_priority)
            .map(|depot| depot.id)
            .collect();
        let failed_count = refresh::refresh_priority_depots(&client, &priority_ids).await;
        tracing::info!(failed_count, "the priority recount finished");

        if hour % 24 == 0 {
            let depot_ids: Vec<i64> = depots.iter().map(|depot| depot.id).collect();
            refresh::refresh_all_depots(&client, &depot_ids).await;
        }
    }
    Ok(())
}

/// Reads every depot, a page at a time.
async fn list_depots(pool: &Pool) -> Result<Vec<Depot>, StoreError> {
    let mut depots: Vec<Depot> = Vec::new();
    loop {
        let after_id = depots.last().map_or(0, |depot| depot.id);
        let page = list_depot_page(pool, after_id).await?;
        if page.is_empty() {
            return Ok(depots);
        }
        depots.extend(page);
    }
}
