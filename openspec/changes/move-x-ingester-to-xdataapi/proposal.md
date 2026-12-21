# Proposal

## Why

twitterapi.io, the provider the X ingester and the X handle lookup read from, stopped its API on 2026-12-19 and now
answers every call with HTTP 410. Every `x` Source fails each Scan, every suggested X handle fails its lookup, and the
smoke coverage skips the live X check. `x.ts` keeps the provider's names in one file, so the provider can change there
without a change to the Source, its config, or the ingester's output.

## What Changes

- `xIngester` sends its one `from:<handle>` query per Source to xdataapi.io's `GET /v1/tweets/search`, with
  `product=Latest` and `count=20`. The query keeps `-filter:retweets` and the seven-day `since_time:` bound.
- `readHandle` looks the account up with `GET /v1/users/{handle}`. A 404 drops the suggestion, a found account with a
  tweet count of zero is dormant, and a 429 or a server error keeps the suggestion as before.
- The operator key is `XDATAAPI_API_KEY`, sent in the `x-api-key` header. `TWITTERAPI_IO_API_KEY` is no longer read.
- On a 429 the one retry waits the seconds that the `retry-after` header names, else the old 5.5 second default, and
  never more than 30 seconds.
- `X_COST_PER_READ` is one credit per tweet at the provider's starter pack, and an empty response costs nothing, so
  `X_COST_MINIMUM_PER_REQUEST` goes away.
- The smoke coverage runs the live X check again when `XDATAAPI_API_KEY` is set.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-ingestion`: the X ingester requirement names the new endpoint, key and 429 wait, and the X suggestion
  requirement says a 404 lookup drops the handle.
- `scheduled-scans`: the budget requirement names xdataapi.io among the ingest spend on the operator's account.

## Impact

`packages/pipeline/ingest/x.ts` and its test, `packages/models/budget.ts`, `packages/pipeline/x.smoke.ts`,
`scripts/smoke-coverage.sh`, `.env.example`, the README stack line, and the domain-model and ingester-authoring
skills. The operator adds `XDATAAPI_API_KEY` to Doppler. No route, schema, stored value or Source config changes.
