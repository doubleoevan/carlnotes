# Proposal

## Why

twitterapi.io shut down permanently on 2026-12-19. Every `x` Source has failed since then, and source suggestion can no
longer confirm a handle. The official X API v2 pay-per-use plan has the same two reads: a recent search for one
account's posts and a user lookup by username.

## What Changes

- The X ingester reads `GET https://api.x.com/2/tweets/search/recent` for `from:<handle> -is:retweet`. It asks for 100
  posts a page, the possibly sensitive mark, and the expanded author's username. It follows `next_token` for up to
  three pages.
- A Source that read before starts a minute before its last read, the start of the newest succeeded Scan in which it
  read without failing. A later page's failure marks the read `x-partial-read`, so it is not a last read. X bills a post again on each UTC day, so a daily Topic no longer pays for the same seven days every day. A
  first read looks back seven days, inside X's limit with room for a rate-limit wait.
- The X reads are the Scan Budget's limit-exempt spend. `Scan.cost` includes them, and the spend limit that gates
  embedding, fetch, and scoring leaves them out, so one busy account cannot stop a Scan from scoring.
- The handle check reads `GET https://api.x.com/2/users/by/username/:username` with `public_metrics`. It still drops a
  missing account, which X answers with 200, an `errors` array and no `data`, and an account whose `tweet_count` is 0.
- `X_API_BEARER_TOKEN` is sent as a bearer token and replaces `TWITTERAPI_IO_API_KEY` everywhere.
- The cost is X's pay-per-use rate per resource returned: $0.005 per post and $0.010 per user, with no per-request
  minimum.
- A 429 on the first page still gets one retry, now after waiting until `x-rate-limit-reset` plus a random spread. A
  later page and a handle check do not wait. A stopped Scan ends the wait and the reads. A 402 fails with its own error
  that says the credits are spent. X's response bodies go to the logs, not into the reason a Scan records. A handle
  check that meets spent credits keeps the suggestion.
- The smoke coverage script runs the live X check again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-ingestion`: the X ingester's endpoint, query, token, rate limit and credit errors, its page limit, its read
  window, its cost and its place outside the spend limit, the stop signal, and the handle check's lookup.
- `scheduled-scans`: the operator-paid ingest spend names the X API.

## Impact

`packages/pipeline/ingest/x.ts` and its tests, `packages/pipeline/x.smoke.ts`,
`packages/pipeline/suggestedSourceChecks.ts`, the stop signal through `packages/pipeline/ingest/ingester.ts`,
`ingest/index.ts` and the worker's ingest activity, the new `packages/db/sourceLastRead.ts`, the X rates in
`packages/models/budget.ts`, and the Scan Budget with its limit-exempt spend, which moves out of `budget.ts` into
`packages/models/scanBudget.ts` along with its 29 importers. Also the cost estimate in
`apps/api/tool/topicSourceTools.ts`, `.env.example`, `scripts/smoke-coverage.sh`, the README, the architecture doc, and
the ingester-authoring, domain-model and audit-structure skills. A scan of a busy account costs more than before: at most
300 posts, about $1.51, where twitterapi.io read at most 20 for $0.003. No schema, route or stored value changes. A
heartbeat checkpoint from before the change resumes with no limit-exempt spend.
