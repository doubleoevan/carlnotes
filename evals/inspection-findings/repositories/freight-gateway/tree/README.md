# freight-gateway

The freight gateway: the HTTP API that shippers use to track, label and cancel their shipments, and the job that keeps
lane rates current. Shippers sign in with an API token, and each token belongs to one account.

- `gateway/` is the public API over Postgres.
- `rates/` prices shipments and refreshes lane rates from the partner's API.

```bash
go build ./gateway/... ./rates/...
go test ./rates/...
go run ./gateway
go run ./rates/cmd/refresh
```
