# Parcel tracker guide

The workspace holds three crates: `api`, the public routes, `store`, every query, and `worker`, the recounts. `api`
and `worker` depend on `store`. `store` depends on neither.

## Commands

- `cargo build --workspace` builds the three crates.
- `cargo test -p parcel-store` runs the store's tests on the database that `DATABASE_URL` names.
- `cargo clippy --workspace --all-targets` checks the three crates.
- `cargo run -p parcel-api` starts the API, and `cargo run -p parcel-worker` starts the worker.

## Entry points

`api/src/main.rs` merges the routes that each module registers. `worker/src/main.rs` runs the recounts.

## Vocabulary

- A depot is a building that parcels pass through.
- A scan is one reading of a parcel's label at a depot.
- A recount asks a depot's scanner feed to count the parcels that the depot holds.

## Rules

- Only `store` names `sqlx`. A route or a recount calls a function of `parcel-store`.
- Read settings in a `main.rs` and pass them down.
