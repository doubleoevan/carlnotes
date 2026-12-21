# Tasks

## 1. Ingester

- [x] 1.1 Read the recent search with `from:<handle> -is:retweet`, the clamped `start_time`, 100 posts a page, the
  sensitive mark and the expanded username, following `next_token` up to three pages
- [x] 1.2 Read the user lookup with `public_metrics` for the handle check, dropping a missing or never-posted account
- [x] 1.3 Send `X_API_BEARER_TOKEN` as a bearer token, retry a 429 once after `x-rate-limit-reset`, and throw
  `XCreditsDepletedError` on a 402
- [x] 1.4 Keep a suggestion whose handle check meets spent credits

## 2. Cost

- [x] 2.1 Set the post rate to $0.005 and the user rate to $0.010, and drop the per-request minimum

## 3. Checks and docs

- [x] 3.1 Rewrite the X unit tests for the v2 response shape, the page limit, and the 402
- [x] 3.2 Run the live X smoke test against the X API and re-enable it in the smoke coverage script
- [x] 3.3 Replace `TWITTERAPI_IO_API_KEY` and twitterapi.io in `.env.example`, the README, and the skills

## 4. Spend and reliability

- [x] 4.1 Charge the X reads as the Budget's limit-exempt spend, which `Scan.cost` includes and the spend limit leaves
  out
- [x] 4.2 Start a Source's search from its last read, the start of the newest succeeded Scan in which it read without
  failing, with `start_time` inside X's seven days after the longest rate-limit wait
- [x] 4.3 Wait out a rate limit on the first page only, with a random spread, and pass the Scan's stop signal to the
  wait and the requests
- [x] 4.4 Count an author once per Scan, keep X's response bodies in the logs, and derive the X cost estimate from the
  read limit
- [x] 4.5 Move the Scan Budget out of `packages/models/budget.ts` into `packages/models/scanBudget.ts`, so the rates and
  the Budget each have their own module
- [x] 4.6 Start a minute before the last read, mark a read that a later page cut short as `x-partial-read`, never retry
  a request that may not wait, and start an older passed Budget with no limit-exempt spend
