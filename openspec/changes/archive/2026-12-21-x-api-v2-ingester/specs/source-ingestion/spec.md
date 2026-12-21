## MODIFIED Requirements

### Requirement: X ingester reads one handle's recent tweets

`xIngester` SHALL handle Sources of kind `x`. An `x` Source SHALL name the account it follows in `config.handle`; the
handle is required, and a Source without a valid one SHALL fail in isolation rather than fall back to reading something
else. A handle SHALL be accepted with or without a leading `@`, SHALL be trimmed, and SHALL be refused unless it is one
to fifteen letters, digits, or underscores — the form X itself resolves — since it is placed directly into a search
operator.

The ingester SHALL read the X API v2 recent search, `GET https://api.x.com/2/tweets/search/recent`, for
`from:<handle> -is:retweet`, with `max_results` 100, `tweet.fields=possibly_sensitive`, `expansions=author_id`, and
`user.fields=username`. It SHALL send `X_API_BEARER_TOKEN` as `Authorization: Bearer <token>`. It SHALL require no
Integration (`integration_id` is null) and no per-user OAuth: one operator-level token serves every Source. It SHALL
find one Resource per tweet, `kind` `read`, deduped by canonical URL, and SHALL skip a tweet X marks
`possibly_sensitive`. It SHALL leave `embedding` and `embedding_model` unset for the review pipeline. It SHALL leave
`fallbackMode` unset on a complete read, because X has no keyless fallback.

The request's `start_time` SHALL follow "An X Source reads only what it posted since its last read", sent to the
second. A retweet duplicates a tweet the account's own timeline already returns, and an unbounded window spends reads
on stale posts.

A 429 on the first page SHALL be retried once, after waiting until the `x-rate-limit-reset` time X names plus a random
spread of up to five seconds, so Scans that X limited at once do not retry together. A 402 SHALL fail with its own
error that says the X credits are spent, never as an unexplained failed request. X's response body SHALL go to the logs
only: the failure reason the Scan records names the status and nothing from the body.

#### Scenario: A handle's recent tweets become Resources

- **WHEN** a Source of kind `x` whose `config.handle` names an account is scanned
- **THEN** `xIngester` reads the recent search for `from:<handle>` and finds one `read` Resource per tweet it returned

#### Scenario: A handle is taken with or without its @

- **WHEN** a Source's `config.handle` is ` @Karpathy `
- **THEN** the ingester reads the account `Karpathy`

#### Scenario: A Source without a usable handle fails in isolation

- **WHEN** a Source of kind `x` has no `config.handle`, or one X would not resolve — empty, over fifteen characters, or
  carrying spaces or query operators
- **THEN** that Source fails without aborting the Scan, and the Scan still records what its other Sources found

#### Scenario: Retweets and stale tweets are excluded at the query

- **WHEN** `xIngester` issues its request
- **THEN** the query carries `-is:retweet`, and `start_time` is no older than the recency window allows

#### Scenario: An account with nothing recent yields no Resources without failing

- **WHEN** the configured handle has posted nothing inside the recency window
- **THEN** the ingester finds zero Resources and does not fail the Source

#### Scenario: Missing key or provider error degrades only this Source

- **WHEN** `X_API_BEARER_TOKEN` is absent, the first recent search page errors, or X answers 402 because the credits
  are spent
- **THEN** the `x` Source fails in isolation without aborting the Scan, the Scan records a reason without X's response
  body, and `fallbackMode` is left unset

#### Scenario: A rate-limited request is retried once

- **WHEN** X answers the first recent search page with 429
- **THEN** the request waits until the `x-rate-limit-reset` time and is issued once more, and no retry is spent on any
  other failure or on a later page

### Requirement: X accounts are suggestable alongside the other Source kinds

Source suggestion SHALL propose `x` Sources by handle, the way it proposes a subreddit or a channel. Each proposal SHALL
be confirmed before the user sees it, through X's user lookup, `GET https://api.x.com/2/users/by/username/:username`
with `user.fields=public_metrics`, rather than by reading the account's tweets, so an account that posts rarely is not
mistaken for one that does not exist. The lookup answers a missing or suspended account with a success status, an
`errors` array, and no `data`, so the response body SHALL decide, never the HTTP status.

A confirmed account MUST exist **and** have posted at least once: a handle a model invented often lands on a real but
dormant account someone registered and abandoned, which would confirm and then return nothing on every Scan. An
account whose `public_metrics.tweet_count` is 0 has never posted. A refused request — a rate limit, a server error, or
a 402 for spent credits — SHALL be treated as X declining to answer, so the suggestion is kept rather than dropped,
matching how a throttled subreddit is treated. The lookup runs inside the suggestion's eight-second time limit, so it
SHALL NOT wait out a rate limit and SHALL abort after seven seconds.

Two `x` proposals SHALL dedupe on the handle alone, ignoring case and any leading `@`, so a Topic already following an
account is never offered it again.

#### Scenario: A suggested handle that exists and posts is kept

- **WHEN** suggestion proposes an `x` Source whose handle names a real account that has posted
- **THEN** the account is confirmed by lookup and the suggestion reaches the editor

#### Scenario: An invented handle is dropped

- **WHEN** suggestion proposes a handle no account holds
- **THEN** the lookup's body has an `errors` array and no `data`, and the suggestion is dropped

#### Scenario: A real but dormant account is dropped

- **WHEN** suggestion proposes a handle held by a real account that has never posted
- **THEN** the suggestion is dropped, since ingesting it could never produce a Resource

#### Scenario: A rate-limited lookup keeps the suggestion

- **WHEN** X answers a lookup with 429, a server error, or a 402 for spent credits
- **THEN** the suggestion is kept rather than dropped, since X declined to answer rather than denying the account

#### Scenario: One account is one suggestion however it was written

- **WHEN** a Topic already follows `@Sama` and suggestion proposes `sama`
- **THEN** the proposal is recognized as one the Topic already holds and is not offered

### Requirement: Ingesting an X Source generates no queries

An `x` Source already names the account it follows, so ingesting it SHALL issue only the recent search for that
handle and its following pages. It SHALL NOT call a model to decide what to search for: doing so would spend a model
call and extra reads to rediscover what the Source's own config states. Choosing which account to follow belongs to
source suggestion, which reads the Topic's own words and spends no post reads.

#### Scenario: Ingest issues one request and no model call

- **WHEN** an `x` Source is ingested
- **THEN** no query-generation model call is made, and the only requests issued are the recent search pages for its
  handle

### Requirement: A tweet's canonical URL, title, and snippet

`xIngester` SHALL build each Resource's canonical URL as `https://x.com/<userName>/status/<id>` from the tweet id and
the `username` of the expanded user its `author_id` names, so the dedupe key has one shape whatever X returns. A tweet
whose author is missing from the expanded users SHALL be skipped. It SHALL set the Resource's `snippet` to the tweet's
text and leave `content` unset. It SHALL set the Resource's `title` to `@<userName> on X` instead of leaving it for the
derive-a-title rule, whose URL fallback would otherwise yield a bare numeric status id for a tweet whose text does not
read like a name.

X rewrites every URL a tweet contains into a `t.co` shortener, which names nothing on its own. Those links SHALL be
stripped from the snippet, and a tweet whose text was only such links SHALL include no snippet instead of a bare
shortener. This matters more here than elsewhere because review never fetches a tweet, so the snippet is the only text
scoring will ever see.

#### Scenario: The canonical URL is built from the handle and the id

- **WHEN** `xIngester` finds a Resource for a tweet
- **THEN** its url is `https://x.com/<userName>/status/<id>`, built from the tweet id and its author's expanded
  `username`

#### Scenario: The tweet text is the snippet and the handle names the Resource

- **WHEN** `xIngester` finds a Resource for a tweet
- **THEN** its `snippet` holds the tweet's text, its `title` is `@<userName> on X`, and its `content` is unset

#### Scenario: A shortened link is not mistaken for what the tweet said

- **WHEN** a tweet's text is `worth reading https://t.co/8B2G4GhOqU`
- **THEN** the found Resource's `snippet` is `worth reading`

#### Scenario: A tweet that was only a link includes no snippet

- **WHEN** a tweet's text is nothing but one or more `t.co` links
- **THEN** the found Resource's `snippet` is null instead of a bare shortener url

## REMOVED Requirements

### Requirement: One X request per Source bounds what a Scan reads

**Reason**: The X API v2 reads up to 100 posts a page and bills $0.005 for each one. The ingester follows the
pagination cursor up to a page limit instead of reading one page.

**Migration**: "A page limit per Source bounds what a Scan reads" replaces it.

### Requirement: The X ingester returns its real cost

**Reason**: X's pay-per-use plan bills per resource returned and has no per-request minimum, so an empty response no
longer costs anything.

**Migration**: "The X ingester returns what X bills" replaces it.

## ADDED Requirements

### Requirement: A page limit per Source bounds what a Scan reads

One `x` Source SHALL read at most three pages of 100 posts in one Scan. The ingester SHALL follow `meta.next_token`
until a page names none or the page limit is reached, and every page SHALL share one `start_time`. The bound SHALL be
structural: the Scan's Budget is charged once after every Source returns, so the bound MUST hold without consulting
it. A Topic that wants more X coverage adds more handles, each bounded on its own.

#### Scenario: A prolific account cannot run up the bill

- **WHEN** the configured handle has posted more than 300 times inside the recency window
- **THEN** the ingester reads three pages, follows no further cursor, and finds at most 300 tweets

#### Scenario: A quiet account reads one page

- **WHEN** the first page names no `next_token`
- **THEN** the ingester issues that one request and no other

#### Scenario: More coverage is more handles, each bounded

- **WHEN** a Topic holds three `x` Sources
- **THEN** each reads its own pages and each is bounded on its own

### Requirement: The X ingester returns what X bills

`xIngester` SHALL return X's pay-per-use rates applied to the resources its pages returned: $0.005 per post and $0.010
per expanded user, counting an author once however many pages expand it, with nothing per request. The rates SHALL live
as named constants beside the other best-effort rates. X's own metering, which bills a resource once per UTC day, is
authoritative.

#### Scenario: A completed X read reports what it spent

- **WHEN** `xIngester` reads a handle whose pages returned tweets
- **THEN** it returns a `cost` equal to the post rate on those tweets plus the user rate on each distinct expanded
  user, and that cost is charged into the Scan Budget's `ingestion` bucket

#### Scenario: An empty response costs nothing

- **WHEN** a page returns zero tweets and no users
- **THEN** it contributes nothing to the returned cost

### Requirement: A later X page's failure keeps the pages already read

A recent search page after the first that fails SHALL end the reads for that Source and SHALL return the pages
already read, whose posts X has already billed. Only the first page's failure SHALL fail the Source. The Source SHALL
report the `x-partial-read` fallback mode, so the read is not a last read and the next Scan reads the same window again.
A later page SHALL NOT wait out a rate limit.

#### Scenario: A later page's failure keeps what was read

- **WHEN** the first page succeeds and the second page errors
- **THEN** the Source returns the first page's Resources and its cost with the `x-partial-read` fallback mode, and the
  next Scan's `start_time` does not move past the unread posts

### Requirement: An X Source reads only what it posted since its last read

X bills a post again on each UTC day it is read. The `start_time` SHALL be one minute before the start of the newest
succeeded Scan in which this Source read without failing, or the seven-day recency window if that is later or no such
Scan exists. It SHALL stay inside recent search's seven days with room for the longest rate-limit wait, and SHALL be at
least one minute before now.

#### Scenario: A daily Scan reads one day

- **WHEN** an `x` Source read without failing in a Scan that started yesterday
- **THEN** today's request sends one minute before that Scan's start as `start_time`

#### Scenario: A first read looks back the whole window

- **WHEN** an `x` Source has never read without failing, or last did so more than seven days ago
- **THEN** the request reads the recency window, which stays inside seven days even after a fifteen-minute rate-limit
  wait

### Requirement: X reads do not count toward the Scan's spend limit

The X reads SHALL be the Scan Budget's limit-exempt spend: they SHALL count toward `Scan.cost` and the `ingestion`
stage cost, and SHALL NOT count toward the spend limit that gates embedding, fetch, and scoring. The page limit bounds
them instead, so one busy account cannot stop a Scan from scoring what its other Sources found.

#### Scenario: A busy account leaves scoring running

- **WHEN** a Topic's `x` Source reads three full pages, which cost more than the Scan's spend limit
- **THEN** the Scan's cost includes those reads, and the Scan still embeds, fetches, and scores its Resources

#### Scenario: Other spend still reaches the limit

- **WHEN** the Scan's other stages spend up to the limit
- **THEN** no more Resources are scored, whatever the X reads cost

### Requirement: A stopped Scan stops the X reads

A Scan that the user stops SHALL end an `x` Source's rate-limit wait and abort its request in flight, and SHALL read no
page after the stop.

#### Scenario: A stop ends the wait

- **WHEN** a user stops a Scan whose `x` Source is waiting out a rate limit
- **THEN** the wait ends at once, no retry is sent, and the Source reads no more pages
