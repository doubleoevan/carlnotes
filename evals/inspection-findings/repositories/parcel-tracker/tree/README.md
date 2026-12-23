# parcel-tracker

Parcels on their way through depots: a depot's report, a parcel's summary, carrier quotes, shipping labels, and the
recount of every depot from its scanner feed. The API runs on axum, the store on sqlx over Postgres, and the worker on
Tokio.

```bash
DATABASE_URL=postgres://localhost/parcels cargo run -p parcel-api
DATABASE_URL=postgres://localhost/parcels cargo run -p parcel-worker
```

`api` holds the routes, `store` holds every query, and `worker` holds the recounts. The API and the worker reach the
database through `parcel-store` alone.
