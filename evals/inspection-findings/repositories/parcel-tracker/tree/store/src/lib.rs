//! The parcel store: every query that the API and the worker run.

pub mod depots;
pub mod parcels;
pub mod rates;

mod models;
mod pool;

pub use models::{Depot, Parcel, ParcelStatus, ParcelSummary, Scan};
pub use pool::{connect, Pool, StoreError};
