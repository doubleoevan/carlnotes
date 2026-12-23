//! The report of a depot and the summary of one parcel.

use super::search::find_parcel;
use crate::{Parcel, ParcelStatus, ParcelSummary, Pool, Scan, StoreError};

/// The most scans that a summary lists.
const SUMMARY_SCAN_LIMIT: i64 = 50;

/// Lists each parcel in a depot with its latest scan.
pub async fn build_depot_report(
    pool: &Pool,
    depot_id: i64,
) -> Result<Vec<ParcelStatus>, StoreError> {
    let parcels: Vec<Parcel> = sqlx::query_as(
        "select id, depot_id, tracking_code, recipient, postcode, weight_grams \
         from parcels where depot_id = $1 order by id",
    )
    .bind(depot_id)
    .fetch_all(pool)
    .await?;

    let mut report = Vec::with_capacity(parcels.len());
    for parcel in parcels {
        let latest_scan: Option<Scan> = sqlx::query_as(
            "select parcel_id, location, scanned_at from scans \
             where parcel_id = $1 order by scanned_at desc limit 1",
        )
        .bind(parcel.id)
        .fetch_optional(pool)
        .await?;
        report.push(ParcelStatus {
            parcel,
            latest_scan,
        });
    }
    Ok(report)
}

/// Reads a parcel with its latest scans.
pub async fn build_parcel_summary(
    pool: &Pool,
    parcel_id: i64,
) -> Result<Option<ParcelSummary>, StoreError> {
    let Some(parcel) = find_parcel(pool, parcel_id).await? else {
        return Ok(None);
    };
    let scans: Vec<Scan> = sqlx::query_as(
        "select parcel_id, location, scanned_at from scans \
         where parcel_id = $1 order by scanned_at desc limit $2",
    )
    .bind(parcel_id)
    .bind(SUMMARY_SCAN_LIMIT)
    .fetch_all(pool)
    .await?;
    Ok(Some(ParcelSummary { parcel, scans }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Adds one scan of a parcel at each location.
    async fn seed_scans(pool: &Pool, parcel_id: i64, locations: &[&str]) -> Result<(), StoreError> {
        for (scanned_at, location) in locations.iter().enumerate() {
            sqlx::query("insert into scans (parcel_id, location, scanned_at) values ($1, $2, $3)")
                .bind(parcel_id)
                .bind(location)
                .bind(scanned_at as i64)
                .execute(pool)
                .await?;
        }
        Ok(())
    }

    #[sqlx::test(fixtures("parcels"))]
    async fn a_summary_lists_the_newest_scan_first(pool: Pool) -> Result<(), StoreError> {
        seed_scans(&pool, 1, &["Leeds", "Hull", "York"]).await?;
        let summary = build_parcel_summary(&pool, 1)
            .await?
            .expect("the parcel is seeded");
        assert_eq!(summary.scans[0].location, "York");
        Ok(())
    }
}
