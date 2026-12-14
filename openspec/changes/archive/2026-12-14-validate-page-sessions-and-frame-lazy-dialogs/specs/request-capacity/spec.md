## MODIFIED Requirements

### Requirement: A visitor's render past the concurrency limit is shed

Each replica of the app service and of the web service SHALL count the page renders in progress for requests without
a valid session, from the start of the render until the ui's server returns the page's headers, and a visitor's
render that would pass `RENDER_CONCURRENCY`, 16 by default, SHALL get a 503 at once, with a `Retry-After` of 2 to 6
seconds and `Cache-Control: private, no-cache`, so the edge keeps serving its copy, stale if the origin errs, and caches
nothing from the shed response. The 503's body SHALL be a small HTML page that says the site is busy and requests the
same address again after the same 2 to 6 seconds, never a bare line of text. Each replica SHALL total the renders it
starts and the renders it sheds each minute for its gauge line, as the performance-telemetry capability states. A render
for a request whose session cookie names a valid session SHALL be neither counted nor shed. A render whose session
cookie is missing, malformed, expired, or forged SHALL be counted and shed like a visitor's. A render SHALL release its count however it ends.

#### Scenario: A burst past the limit is shed

- **WHEN** a seventeenth visitor render arrives while sixteen are in progress on one replica
- **THEN** it gets a 503 with a retry of 2 to 6 seconds, and the sixteen finish

#### Scenario: A signed-in render is never shed

- **WHEN** a render whose session cookie names a valid session arrives while the visitor limit is reached
- **THEN** it renders

#### Scenario: Signed-in renders never shed a visitor

- **WHEN** a visitor's render arrives while only signed-in renders are in progress, however many
- **THEN** it renders

#### Scenario: A failed render releases its count

- **WHEN** a render throws
- **THEN** the next visitor render is counted as if the failed one had finished

#### Scenario: A shed visitor gets a page that retries

- **WHEN** a browser's page request is shed
- **THEN** the 503's body is an HTML page that says the site is busy, and the browser requests the same address again
  2 to 6 seconds later, as its Retry-After says, without the visitor doing anything

#### Scenario: A minute's sheds are counted

- **WHEN** a replica renders 40 pages and sheds 78 in one minute
- **THEN** its gauge line for that minute reports 40 renders and 78 sheds, and the next minute's counts start from
  zero

#### Scenario: Each service sheds on its own count

- **WHEN** sixteen visitor renders are in progress on a `web` replica while an `app` replica renders none
- **THEN** a seventeenth visitor render on the `web` replica is shed, and a visitor render that reaches the `app`
  replica renders

#### Scenario: A cookie that names no session is shed like a visitor's

- **WHEN** a render whose session cookie is forged or expired arrives while the visitor limit is reached
- **THEN** it gets a 503 with a retry of 2 to 6 seconds

### Requirement: A visitor's page requests are limited by address

A visitor's `GET` and `HEAD` requests that render a page at the origin, a page the ui's server renders, a blog page, or
a release page, SHALL be limited to 120 a minute per client address, counted in Redis so every replica shares the count.
A request whose session cookie names a valid session, and a request whose address the trusted proxies resolve to
nothing or to an internal address, SHALL skip the limit. The session SHALL be read once per request through the api's
session lookup, without refreshing it, within one second, and only if the request brings a session cookie. A failed
or slow lookup SHALL count as a visitor's. The topic widget's route SHALL count a valid session too, because the widget
renders as a visitor for every request. A request whose session cookie
is missing, malformed, expired, or forged SHALL be counted like a visitor's. The edge's bypass on any session cookie
SHALL stay, because this limit is the guard against a cookie that names no session. A limited request SHALL get a 429 with `Retry-After: 60` and `Cache-Control: private,
no-cache`. The limit SHALL set no rate limit headers, so a page the edge shares never shows one visitor's count. Static
files SHALL be served before the limit and never count.

#### Scenario: A scraper is limited

- **WHEN** one address requests 121 pages in a minute without a session cookie
- **THEN** the last gets a 429 with a one-minute retry

#### Scenario: A signed-in user is never limited here

- **WHEN** a signed-in user loads many pages in a minute
- **THEN** none is rejected by this limit

#### Scenario: A forged or expired cookie gets the visitor limit

- **WHEN** one address requests 121 pages in a minute with a forged session cookie, and another with an expired one
- **THEN** the last request from each address gets a 429 with a one-minute retry

#### Scenario: The topic widget counts a valid session

- **WHEN** one address with a valid session requests a topic widget 121 times in a minute
- **THEN** the last gets a 429 with a one-minute retry
