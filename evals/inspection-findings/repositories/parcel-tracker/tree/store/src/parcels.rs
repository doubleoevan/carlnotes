//! The parcels: a depot's report, one parcel's summary, and the lookups.

mod reports;
mod search;

pub use reports::{build_depot_report, build_parcel_summary};
pub use search::{find_parcel, find_parcel_by_tracking_code, list_parcels_by_postcode};
