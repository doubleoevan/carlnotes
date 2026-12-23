//! The weight bands of the carriers' rate cards.

use serde::Serialize;
use sqlx::FromRow;

use crate::{Pool, StoreError};

/// A carrier's price for parcels up to a weight.
#[derive(Debug, Serialize, FromRow)]
pub struct CarrierRate {
    pub carrier: String,
    pub max_weight_grams: i32,
    pub price_cents: i32,
}

/// Finds the cheapest rate that carries a weight.
pub async fn find_carrier_rate(
    pool: &Pool,
    weight_grams: i32,
) -> Result<Option<CarrierRate>, StoreError> {
    sqlx::query_as(
        "select carrier, max_weight_grams, price_cents from carrier_rates \
         where max_weight_grams >= $1 order by price_cents, carrier limit 1",
    )
    .bind(weight_grams)
    .fetch_optional(pool)
    .await
}
