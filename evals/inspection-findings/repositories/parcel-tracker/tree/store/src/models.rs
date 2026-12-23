//! The rows that the store reads.

use serde::Serialize;
use sqlx::FromRow;

/// A depot that parcels pass through.
#[derive(Debug, Serialize, FromRow)]
pub struct Depot {
    pub id: i64,
    pub name: String,
    pub is_priority: bool,
}

/// A parcel on its way to a recipient.
#[derive(Debug, Serialize, FromRow)]
pub struct Parcel {
    pub id: i64,
    pub depot_id: i64,
    pub tracking_code: String,
    pub recipient: String,
    pub postcode: String,
    pub weight_grams: i32,
}

/// One scan of a parcel, with the time in seconds since 1970.
#[derive(Debug, Serialize, FromRow)]
pub struct Scan {
    pub parcel_id: i64,
    pub location: String,
    pub scanned_at: i64,
}

/// A parcel with its latest scan.
#[derive(Debug, Serialize)]
pub struct ParcelStatus {
    pub parcel: Parcel,
    pub latest_scan: Option<Scan>,
}

/// A parcel with its latest scans, newest first.
#[derive(Debug, Serialize)]
pub struct ParcelSummary {
    pub parcel: Parcel,
    pub scans: Vec<Scan>,
}
