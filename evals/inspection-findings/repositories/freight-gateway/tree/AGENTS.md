# Freight gateway guide

The workspace holds two Go modules: `gateway`, the public API, and `rates`, the pricing library and its refresh job.
`gateway` may import `rates`. `rates` never imports `gateway`.

## Commands

- `go build ./gateway/... ./rates/...` builds both modules.
- `go test ./rates/...` runs the tests.
- `go vet ./gateway/... ./rates/...` checks both modules.
- `go run ./gateway` starts the API, and `go run ./rates/cmd/refresh` starts the hourly refresh job.

## Entry points

`gateway/main.go` registers every route. `rates/cmd/refresh/main.go` runs the job.

## Vocabulary

- A shipment is one consignment that an account sends.
- A lane is an origin and a destination that a carrier serves.
- A billable weight is the larger of the actual weight and the weight its volume counts as.

## Rules

- Every change to a shipment is recorded through `audit.Record`. The log is deleted after seven days, so a log line is
  no audit record.
- Read settings in a `main.go` and pass them down.
