# Tasks

## 1. Provider

- [x] 1.1 Send the X search and the handle lookup to xdataapi.io with `XDATAAPI_API_KEY`, and read its `data` shape
- [x] 1.2 Drop a suggested handle on a 404 lookup, and read the tweet count of a found account
- [x] 1.3 Wait the `retry-after` interval on a 429, bounded, before the one retry
- [x] 1.4 Set `X_COST_PER_READ` to one credit per tweet and remove `X_COST_MINIMUM_PER_REQUEST`

## 2. Tests and docs

- [x] 2.1 Move the X test fixtures to the new response shape, and test the 429 wait and an empty response's zero cost
- [x] 2.2 Run the live X smoke check again when `XDATAAPI_API_KEY` is set
- [x] 2.3 Rename the key in `.env.example`, the README stack line and the agent skills

## 3. Verify

- [ ] 3.1 Add `XDATAAPI_API_KEY` to Doppler and run `bun run smoke:x`
- [ ] 3.2 Run the quality gate
