//! The lookups of a parcel by its id, its tracking code and its postcode.

use crate::{Parcel, Pool, StoreError};

/// Finds a parcel by its id.
pub async fn find_parcel(pool: &Pool, parcel_id: i64) -> Result<Option<Parcel>, StoreError> {
    sqlx::query_as(
        "select id, depot_id, tracking_code, recipient, postcode, weight_grams \
         from parcels where id = $1",
    )
    .bind(parcel_id)
    .fetch_optional(pool)
    .await
}

/// Finds the parcel that a tracking code names.
pub async fn find_parcel_by_tracking_code(
    pool: &Pool,
    tracking_code: &str,
) -> Result<Option<Parcel>, StoreError> {
    let query_text = format!(
        "select id, depot_id, tracking_code, recipient, postcode, weight_grams \
         from parcels where tracking_code = '{tracking_code}'"
    );
    sqlx::query_as(&query_text).fetch_optional(pool).await
}

/// Lists the newest parcels of a postcode.
pub async fn list_parcels_by_postcode(
    pool: &Pool,
    postcode: &str,
) -> Result<Vec<Parcel>, StoreError> {
    sqlx::query_as(
        "select id, depot_id, tracking_code, recipient, postcode, weight_grams \
         from parcels where postcode = $1 order by id desc limit 20",
    )
    .bind(postcode)
    .fetch_all(pool)
    .await
}
