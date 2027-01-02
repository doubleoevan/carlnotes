# Runtime architecture

## Scan

A topic Scan is one Temporal workflow, its email is a second one, and its podcast episode is a third:

```mermaid
flowchart
    Ingest[Ingest Sources] --> Score[Score · LiteLLM] --> Review[Keep best Findings] -->|second workflow| Email[Email subscribers · Resend]
    Review -->|third workflow| Episode[Record the podcast episode · Gemini speech + ffmpeg]
```

Embeddings (`embed-model`) filter and rank what the Sources found. GLM 5.4 scores every eligible ordinary Resource once,
judges safety and writes a note for every safe Finding, including a low score. The review applies Source bonuses and
prunes the saved Findings to the Topic's limit. Personal sources use a separate MiniMax M4 call per sender. M4 also
checks whether a new air time or runtime corrects the same edition in Topic Memories. MiniMax M3 writes the Scan report and checks the safety of a shared link outside a Scan.
See the [comparison and release checks](../../evals/review-pipeline/fireworks-selection.md).

Temporal persists every step and retries failed activities, so the app needs no outbox table of pending sends. Once a
Scan is complete, its workflow starts the email workflow on the `scan-emails` queue. That workflow runs one activity per
Resend call. On a rate limit the activity waits for Resend's `retry-after`, and on a 5xx it backs off. A send that fails
for good is reported to Sentry without failing the Scan. Each accepted batch records its sends with the Scan, so a retry
never mails anyone twice.

Account emails (verification, password reset, change of address, and invitations) are sent by the api outside
workflows. The api tries each one up to six times under one idempotency key: after the wait Resend names on a rate
limit, and on a backoff after a 5xx or a network failure. A send that no attempt delivers is reported to Sentry, and a
restart drops an email that is waiting for its next attempt. A flag notice goes straight to Resend and is not sent
again. Every call to Resend, from the app or the worker, first takes a rate limit slot kept in Redis. Account emails
have a slot of their own, which one call holds for 250 milliseconds, so they never wait behind a Scan's batch. Every
other call shares a slot of 200 milliseconds. Together they leave at most nine calls a second, one under Resend's
limit of ten.

A succeeded Scan also starts the podcast episode workflow, described under Podcast below.

## Podcast

Every Topic has a podcast with two AI hosts, Carl and Vienna. A succeeded Scan starts its episode as a child workflow on
the `episode-recordings` queue, and an episode never holds up the Topic's next Scan.

```mermaid
flowchart
    Scan[Succeeded Scan] -->|child workflow| Plan[Plan · up to 15 Findings]
    Plan --> Outline[Outline · title and description]
    Outline -.->|signal| Email[Scan email names the episode]
    Outline --> Segments[One script call per segment]
    Segments --> Speech[One Gemini speech call per chapter]
    Speech --> Encode[ffmpeg joins the chapters into one MP3]
    Encode --> Publish[(Object storage · season and episode number)]
    Publish --> Feeds[RSS feeds · public or per listener]
    Publish --> Player[Topic page player · docked player]
    Publish --> Page[Episode page with its transcript]
```

The plan picks up to fifteen Findings by score. It picks from the Scan's new Findings and from the ones a user liked or
bookmarked or whose page is one of the Topic's url Sources. A like, a bookmark, and a url Source's page each add a score
bonus of 0.2. A new Finding wins a tie, and the Scan's new ones are narrated first. Any slots left go to the Topic's
best that no episode has covered, then to ones that earlier episodes covered. A Finding rated thumbs down is never
narrated.

The outline call saves the episode's title and description and signals the Scan's email workflow. The email workflow
waits for that signal, so the email can name the episode. One script call per segment writes the two hosts' turns
against the outline, in up to three drafts. A draft that fails a check is retried with the reason, and a third draft is
repaired instead of failing the episode. The sign-off ends on two fixed lines and then a goodbye that the writer words
differently every time. The prompts are in `packages/models/prompts/`.

Each chapter is recorded as one two-speaker Gemini speech call through LiteLLM's pass-through. A manual Scan's
chapters are recorded on the standard tier, and a scheduled Scan's on Gemini's Flex tier, where a chapter can wait up to
six hours for capacity. A chapter whose speech fails for good is left out, and the episode publishes the rest. ffmpeg
joins the chapters into one MP3 in object storage, and the publish gives the episode its season, the UTC year, and its
number within that season.

An episode reaches listeners three ways:

- A public Topic has a public RSS feed at `/topics/:id/podcast.xml`. A private or invite Topic gives each listener
  their own feed at `/podcast-feeds/:token.xml`. Redis caches each feed while its compressed XML is at most 256 KiB.
- The topic page has the player, and a docked player follows the listener from page to page. When an episode ends, the
  next unplayed episode from the listener's other Topics starts.
- Each published episode has its own page with its transcript, rendered on the server for a public Topic.

Every episode page has its preview card, so a shared link previews whatever the Topic's visibility. A private or invite
Topic's episode page is marked noindex and shows the Topic's gate to anyone who cannot see the Topic. Covers are drawn
over `apps/docs/design/podcast/cover-base.png`.

`PODCAST_SPEECH_MODEL` set empty turns episodes off, and `PODCAST_RECORDING_CONCURRENCY` (16 by default) limits the
script slots and the total concurrent standard speech requests per replica. New recordings can use six dedicated standard chapter slots and four write slots. A scheduled scan's chapters record on a queue of their own,
`episode-scheduled-chapters`, with `PODCAST_SCHEDULED_CHAPTER_CONCURRENCY` slots on a replica (32 by default), because
each may wait hours for speech capacity and would otherwise hold the slots that a script or a person's own chapter
needs. The join of an episode's audio runs on `episode-encodes`, with `PODCAST_ENCODE_CONCURRENCY` slots on a replica (2
by default, one for each core), so episodes that finish recording together wait for a core instead of sharing one. A
script call or a standard chapter that fails is tried again, 30 seconds later and then twice as long each time, for up
to an hour, so a model's rate limit delays an episode and does not fail it. A free Topic gets a 10-minute episode after
every scan and keeps only the latest short one, while a paid plan gets 30 minutes and keeps every full episode. A scan
that finishes while a Topic's short episode is still recording makes no episode, and its findings go into the next one.
Each plan's monthly budget cutoffs in `packages/contracts/plans.ts` turn a paid plan's episodes short, then pause every
plan's episodes, so scans keep running.

## Inspection

A Health Code Inspection runs as one workflow, `runInspectionWorkflow`, under the id `inspection-<inspectionId>`, so a
restart of the row starts the same workflow again. Its stages are written to the row as they begin: `pinning`,
`snapshotting`, `reading`, `finding`, `comparing`, `recording`, `rendering`, and `done`. The pin, the snapshot, the
context, the finding pass, and the rechecks run on the `inspections` queue with two slots on a replica, and the stage
writes, the comparison, and the email on `inspection-writes`. The finding pass checkpoints after each step, so a retry
or a worker's restart resumes it and pays for no call twice.

A repeat Inspection's estimate comes from a read of the repository. `previewInspectionReadWorkflow` runs every estimate
that a person asks for on the inspections worker, so the api holds no source. A selection of 50,000,000 bytes or less
runs on the `inspection-previews` queue, which has two slots of its own on a replica, and a larger one takes a slot
beside the finding passes on `inspections`. The scheduled sweep reads a small selection itself, one at a time and with
45 seconds and 512 MiB for the source reader, and sends a larger one to the worker. The preview's one attempt has 5
minutes. The web and mobile apps poll: each request waits up to 4 seconds and returns a 202 while the preview runs, for
up to 85 seconds. A client that does not poll waits up to 90 seconds, and the sweep waits the 5 minutes. If the wait
ends first, the estimate is unavailable and nothing is charged, the preview keeps running, and a repeated request joins
it. Redis keeps a person's quotes for 15 minutes, so the start that confirms an estimate reads no source. A scheduled
Inspection whose preview fails waits for a later sweep.

The source reader, a Rust binary in `crates/source-reader/`, parses the files in a process of its own before the first
model call. It returns the repository map, the static check candidates and the package call sites. It reads files as
text, runs none of the repository's code and opens no network connection. A file that it cannot read is named in the
report, and the rest of the files are still read.

The Inspection is `succeeded` once its podcast episode
publishes from the child workflow `recordInspectionPodcastEpisodeWorkflow`, and its email follows. The `rendering`
stage waits until the topic video is ready or failed or its podcast episode is deleted. A failed Inspection keeps the
last stage it reached, and every ending releases its reservation. An Inspection writes no `scans` row.

A Fix Prompt runs no workflow. The api builds it on each read from the Inspection Finding's stored fields, with no
model call and no read of GitHub, so it shows at once and costs nothing.

## Chat

Every Topic has a chat. Chat runs in the `app` process, not as a workflow. A reply streams back while the user waits,
and the user asks again if a reply is lost.

Chat is retrieval-augmented generation (RAG) over the Topic's own Feed: the app retrieves the relevant Findings, and the
model writes its reply from them. If the Feed cannot answer, the model can call a live Exa web search, billed per call.
For a user who can edit the Topic, the model can also preview a change to the Topic's settings, Sources, or prompt. The
server applies that change through the Topic Tools only if the user's next message agrees.

```mermaid
flowchart
    Question --> Embed[Embed the question] --> Retrieve[Pick relevant topic Findings] --> Reply[Model streams the reply] --> Store[(Encrypted Chat Turn)]
    Search[Exa web search] -.-> Reply
```

Chat is signed-in only. Every chat turn writes a row, because every chat turn is metered. The model spend is charged to
the asker's own LiteLLM key, sharing the same budget a topic scan charges. Before a turn, a transcription, or a spoken
part runs, its largest cost is reserved in Redis. The budget is a soft limit: a call starts while the recorded spend and
the open reservations are below it, so a user with budget left is never rejected, a second call is rejected while the
first's reservation holds the rest of the budget, until the first releases its reservation, and the month passes the
budget by at most about one call's largest cost. A rejected turn is rejected before anything posts, and a reservation is
released once the turn's spend row is written. If Redis is down, the turn falls back to checking recorded spend against
the budget. Chat text is encrypted. A chat that outgrows its context budget is compacted. The newest turns stay whole.
Older answers are clipped to their opening characters.

## Live updates

One feature updates while you watch it: a team chat room. It pushes over Server-Sent Events (SSE), and no WebSocket
server runs. A Tasting Note does not stream. The editor saves the note's HTML a second after typing stops, with the
version it opened at, and the api writes only if the stored version still matches. Otherwise the api returns a conflict
naming who saved last, the words stay in the editor, and the person reloads to take the newer version.

The fan-out between instances is Redis pub/sub. The instance that stored a change delivers the change to its own
subscribers through an in-process `EventEmitter` first and then publishes the change. Every other instance re-broadcasts
what it receives to its own subscribers. The instance that published skips its own echo. The same Redis holds the
sessions, the caches for the mention count, the topic page's scan poll, and the homepage's topic section ids. It also
holds the shared rate limiters and the Resend rate limit slot, which the worker uses too. So more than one `app` replica
can run at once. The worker replicas share a crates.io slot of one second, a Packagist slot of 1.2 seconds and a
RubyGems.org slot of 200 milliseconds, so all their Inspections together look up one Rust crate a second and 50 Composer
packages a minute, and send RubyGems.org five requests a second. Every database connection goes through Neon's
connection pooler. There is no socket tier to operate.

```mermaid
flowchart
    Writer[Writer's browser] -->|POST| App1["app instance A"]
    App1 --> Postgres[(Postgres)]
    App1 -->|publish| Redis[(Redis)]
    Redis -->|subscribe| App2["app instance B"]
    App1 -->|SSE| ReaderA[Reader on A]
    App2 -->|SSE| ReaderB[Reader on B]
```

A chat room publishes the new chat message's id and any Topic Tool calls from that chat turn, and subscribers read the
row.

Redis replays nothing published while a subscriber was disconnected. A chat stream catches up from its cursor on the
next chat message, and every open chat stream on an instance catches up once its subscriber connection comes back. A
Redis connection that drops reconnects with a backoff from one second to thirty. While Redis is unreachable, the app
reads a session from Postgres, and each cache calls its loader. Each limit counts in its own replica's memory, so a
caller gets the full limit on each replica. A worker replica then paces its own requests to crates.io, Packagist and
RubyGems.org at the same intervals. The storing instance still delivers to its own subscribers.

## Content safety and injection defense

Two problems sit on every page a Scan reads and every file a user shares. A page can try to instruct the model, which is
prompt injection. A page or an image can be explicit or abusive, which is content safety. The app handles them with
different tools.

**Injection defense is structural.** No scanner judges text before a model reads it. These rules hold for every call:

- The prompt writer wraps every untrusted value in an `untrusted-data` tag with a random nonce made per call, and
  strips any tag a value tries to forge, so a value cannot close its own block.
- Every template restates its task after the last untrusted block, so the model reads the app's own words last.
- Every model output the pipeline consumes is locked to a Zod schema, and numbers are clamped to their range.
- Pipeline model calls get no tools, with one exception. An Inspection's finding pass binds four tools: `listFolder`,
  `readFile`, `searchText`, and `reportInspectionFinding`. Each tool reads the snapshot's files in memory and reaches
  no network, and each result is fenced under the call's nonce. A chat change applies only from a preview the user's
  next message agrees to.
- The scan report links only the urls of kept Findings, and the relevance explanation renders as plain text.

Attachment text is stored as extracted, and a url Source's page is read as fetched. Their text reaches every prompt
inside the fence, as data.

**Content safety runs in four layers**, each at the point where it costs least:

-  **Source flags.** Exa search filters out unsafe content (`moderation: true`). The Reddit ingester skips posts marked
  `over_18`. The X ingester skips tweets X marks possibly sensitive. The Bluesky ingester skips posts, or
  accounts, labeled `porn`, `sexual`, `nudity`, or `graphic-media`. Reddit's RSS fallback has no flag, so the next layer
  covers it.
-  **The scorer.** The relevance score returns `isUnsafe` in the same call, at no extra cost. Content that is itself
  sexually explicit, hateful, harassing, or violent is marked unsafe on its Resource and gets no new Finding. Reporting
  on a hard subject is not unsafe. A chat link to an unsafe Resource gets no preview image.
-  **Text others read.** A room message, a note and its comments, a username, a team's name and description, and an
  invite or public Topic's name, prompt, and tags are classified by one cheap model call before they post. A violation
  is rejected in Carl's words with the draft kept.
-  **Images others see.** An uploaded avatar and an image shared to a team room go through LiteLLM's
  `image-moderation` route to OpenAI's `omni-moderation-latest`. A flagged image gets the same rejection.

The text and image checks fail open. An unset key, a timeout, or an outage lets the post through, and a timeout or
an outage is reported without the text or the image. An image the endpoint cannot read is rejected like any unreadable
file. The report button and admin delete back up every layer.

## Caching at the edge

Cloudflare sits in front of carlnotes.com and serves what it can cache, so the `app` replicas render only what changes
from person to person.

- A page rendered for a signed-out visitor, a blog or release page, and the signed-out feed look the same to every
  visitor. Cloudflare caches each for a minute, then serves that copy for up to another minute while it fetches a fresh
  one. The browser still asks Cloudflare on every load. A request with a session cookie always goes to the app, since
  the same url shows a signed-in user something else.
- An avatar or a link-preview card names its version in its url. The browser caches it for a year and Cloudflare for a
  day, and a new image gets a new url. A card url with any other query string redirects to the current version, which
  Cloudflare keeps a minute, so a changing query string never reaches storage. Hashed assets are cached for a year.
- Cloudflare compresses every text response on the way out, so the app sends them uncompressed.

What still reaches the origin: every signed-in request, every write, the chat and MCP routes, the SSE streams, the
first request for each shared copy, and a refresh once that copy is a minute old. Behind the edge the origin keeps its
own short copies in Redis, so a miss rarely costs a query: a visitor's page reads and the home for 30 to 60 seconds,
each card's lookup for a minute, and the sitemaps, llms.txt, and each Topic's RSS feed for ten minutes. The deep health
check shares one query's result a second. A bundle file after `/assets/` that a release removed responds with a plain
404 and never renders a page.

Every request reaches the app from a Cloudflare address, so `TRUSTED_PROXIES` lists Cloudflare's published ranges. The
client is the `cf-connecting-ip` address if a Cloudflare hop reported it, which is also how a request from a Cloudflare
Worker counts as the Worker's own address, and otherwise the rightmost `x-forwarded-for` address outside those ranges.
The api writes the address it resolves into a header of its own before it calls Better Auth, so Better Auth's limiter
and the api's limiters name the same client. None of Cloudflare's own settings live in this repo. The cache rules, the
session cookie bypass, SSL, and the rule that lets Northflank renew its certificate are recorded in the deployment
guide's Edge cache section, and `bun run check:edge` reads after a release whether each shared path is stored at the
edge. The bypass lets any session cookie through, so the origin's page render limit and visitor render limit count a
request as signed in only if its cookie names a valid session.

## Deploy safety

A build that cannot render pages never takes the site down quietly. Each layer stops it on its own:

| Layer | What it catches | Where |
|---|---|---|
| Declared dependencies | A third-party import the workspace does not declare, or a dev dependency the image runs | `scripts/check-package-boundaries.ts` in preflight |
| Built dependencies | A package the web server build leaves external that `apps/web` does not declare | `bun run check:built-dependencies` in the Docker build |
| Image smoke | A web image that fails to migrate, boot, or render `/`, `/plans`, and both health routes, or an image whose source reader does not run | the `image-smoke` CI job, `scripts/image-smoke.sh` |
| Release workflow | A rollout whose replicas never run, which fails the release before its next step. CI's `start-release` job starts it after a push to `main`, once the source reader's image is ready, and waits for no other check | [infra/northflank/release-main.json](../../infra/northflank/release-main.json) |
| Fail fast | A production boot whose web server build is missing or cannot import, reported in the `startup` stage | `apps/api/uiServer.ts` |
| Readiness | A replica that cannot render the privacy page, which the platform sends no traffic | `/api/health/ready`, `infra/northflank/app-health-checks.json` |
| Alerts | A site that is up but not rendering, a new error in a release, and an error spike | the [deploy alerts](deployment.md#deploy-alerts) |

`/api/health` is liveness. It responds 200 while the process runs and reads nothing. `/api/health/ready` is readiness.
It renders the privacy page in-process, with no database, Redis, session, or outgoing request, so a database outage
never pulls a replica out of traffic. A render that fails is reported in the `page-render` stage with its path, and
every Sentry report is tagged with the deployed commit.
