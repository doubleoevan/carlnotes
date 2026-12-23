//! The depots, read a page at a time.

use crate::{Depot, Pool, StoreError};

/// The most depots that one page holds.
const DEPOT_PAGE_SIZE: i64 = 100;

/// Lists the depots after an id, in id order.
pub async fn list_depot_page(pool: &Pool, after_id: i64) -> Result<Vec<Depot>, StoreError> {
    sqlx::query_as("select id, name, is_priority from depots where id > $1 order by id limit $2")
        .bind(after_id)
        .bind(DEPOT_PAGE_SIZE)
        .fetch_all(pool)
        .await
}

/// Counts the depots.
pub async fn count_depots(pool: &Pool) -> Result<i64, StoreError> {
    sqlx::query_scalar("select count(*) from depots")
        .fetch_one(pool)
        .await
}
