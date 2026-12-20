## MODIFIED Requirements

### Requirement: X ingester reads one handle's recent tweets

`xIngester` SHALL handle Sources of kind `x`. An `x` Source SHALL name the account it follows in `config.handle`; the handle is required, and a Source without a valid one SHALL fail in isolation rather than fall back to reading something else. A handle SHALL be accepted with or without a leading `@`, SHALL be trimmed, and SHALL be refused unless it is one to fifteen letters, digits, or underscores — the form X itself resolves — since it is placed directly into a search operator.

The ingester SHALL issue exactly one search request per Source per Scan, for `from:<handle>`, through xdataapi.io's `GET /v1/tweets/search` with `product=Latest` and `count=20`, using `XDATAAPI_API_KEY` in the `x-api-key` header. It SHALL require no Integration (`integration_id` is null) and no per-user OAuth: one operator-level key serves every Source. It SHALL find one Resource per tweet, `kind` `read`, deduped by canonical URL, and SHALL leave `embedding` and `embedding_model` unset for the curation pipeline. It SHALL leave `fallbackMode` unset — X has no keyless fallback.

The issued query SHALL carry `-filter:retweets` and a `since_time:` bound of the last seven days, appended by the ingester, since a retweet duplicates a tweet the account's own timeline already returns and an unbounded window spends reads on stale posts.

#### Scenario: A handle's recent tweets become Resources

- **WHEN** a Source of kind `x` whose `config.handle` names an account is scanned
- **THEN** `xIngester` issues one `from:<handle>` request and finds one `read` Resource per tweet it returned

#### Scenario: A handle is taken with or without its @

- **WHEN** a Source's `config.handle` is ` @Karpathy `
- **THEN** the ingester reads the account `Karpathy`

#### Scenario: A Source without a usable handle fails in isolation

- **WHEN** a Source of kind `x` has no `config.handle`, or one X would not resolve — empty, over fifteen characters, or carrying spaces or query operators
- **THEN** that Source fails without aborting the Scan, and the Scan still records what its other Sources found

#### Scenario: Retweets and stale tweets are excluded at the query

- **WHEN** `xIngester` issues its request
- **THEN** the issued query carries `-filter:retweets` and a `since_time:` bound of the last seven days

#### Scenario: An account with nothing recent yields no Resources without failing

- **WHEN** the configured handle has posted nothing inside the recency window
- **THEN** the ingester finds zero Resources and does not fail the Source

#### Scenario: Missing key or provider error degrades only this Source

- **WHEN** `XDATAAPI_API_KEY` is absent or the search request errors
- **THEN** the `x` Source fails in isolation without aborting the Scan, and `fallbackMode` is left unset

#### Scenario: A rate-limited request is retried once

- **WHEN** the provider answers with 429, which it returns above its request or search limit
- **THEN** the request pauses for the seconds its `retry-after` header names, or a fixed default when it names none, bounded by a maximum wait, and is issued once more, and no retry is spent on any other failure

### Requirement: X accounts are suggestable alongside the other Source kinds

Source suggestion SHALL propose `x` Sources by handle, the way it proposes a subreddit or a channel. Each proposal SHALL be confirmed before the user sees it, through the provider's own account lookup rather than by reading the account's tweets, so an account that posts rarely is not mistaken for one that does not exist. The lookup (`GET /v1/users/{handle}`) answers a missing, suspended, or deactivated account with 404, so a 404 SHALL drop the suggestion, and a found account's tweet count SHALL decide whether it has posted.

A confirmed account MUST exist **and** have posted at least once: a handle a model invented often lands on a real but dormant account someone registered and abandoned, which would confirm and then return nothing on every Scan. A refused request — a rate limit or a server error — SHALL be treated as the provider declining to answer, so the suggestion is kept rather than dropped, matching how a throttled subreddit is treated.

Two `x` proposals SHALL dedupe on the handle alone, ignoring case and any leading `@`, so a Topic already following an account is never offered it again.

#### Scenario: A suggested handle that exists and posts is kept

- **WHEN** suggestion proposes an `x` Source whose handle names a real account that has posted
- **THEN** the account is confirmed by lookup and the suggestion reaches the editor

#### Scenario: An invented handle is dropped

- **WHEN** suggestion proposes a handle no account holds
- **THEN** the lookup answers 404 and the suggestion is dropped

#### Scenario: A real but dormant account is dropped

- **WHEN** suggestion proposes a handle held by a real account that has never posted
- **THEN** the suggestion is dropped, since ingesting it could never produce a Resource

#### Scenario: A rate-limited lookup keeps the suggestion

- **WHEN** the provider answers a lookup with 429 or a server error
- **THEN** the suggestion is kept rather than dropped, since the provider declined to answer rather than denying the account

#### Scenario: One account is one suggestion however it was written

- **WHEN** a Topic already follows `@Sama` and suggestion proposes `sama`
- **THEN** the proposal is recognized as one the Topic already holds and is not offered
