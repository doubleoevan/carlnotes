# apps/api/

`inspection/inspectionBudget.ts` limits overage reminders to the owner of a platform-paid Inspection.
MCP creation binds the signed estimate to the payer shown at confirmation.

`mcp` serves seventeen MCP Apps views, including `suggest-topics`; twenty-two tools name MCP views.
`personalSources/personalSourcesSendSmoke.ts` checks atomic multi-Topic sends, one charge, concurrency, rollback, and
retries through the existing smoke entrypoint.


`personalSources/aiAgentAccountsRoute.ts` includes the session-only consent nudge.
`personalSources/personalSourcesRoute.ts` adds a verified connected agent through `POST
/api/topics/:id/personal-sources/ai-agents`; it never accepts caller-written Source identity metadata.

`personalSources/emailSetupRoute.ts` provides sender-authorized shared-address guidance and receiving eligibility.
`personalSources/inboundRoute.ts` authenticates `POST /api/webhooks/resend/inbound` and acknowledges only a durable
confirmation. `personalSources/personalSourcesEmailSmoke.ts` checks shared-recipient validation, quota races, replay,
and restart recovery without sending real mail. `personalSources/personalSourcesEmailFilingSmoke.ts` exercises the
shared allowance, a concurrent Scan, and atomic multi-Topic filing against the development database.
`personalSources/personalSourcesSharingSmoke.ts` checks two senders on a shared Topic, sender-only routes and
annotations, and visibility, ownership, deletion, and permission changes against the development database.

`personalSources/personalSourcesLinkSmoke.ts` checks durable link leases, sender score bonuses, duplicate consideration,
and deletion races in `smoke:personal-sources`. `personalSources/personalSourcesScoreSmoke.ts` adds the `bonus` section:
persisted full/half bonuses, custom-source overlap, repeated review, clamping, and Topic isolation.
`personalSources/personalSourcesLiveSmoke.ts` runs one synthetic receive through real summarization and a Temporal Scan,
then deletes its item and verifies Findings remain. It retires its temporary model key even with `--keep`; the separate
manual-review Topics are untouched.

`personalSources/importsRoute.ts` accepts session-authorized selected imports with its own 10 MiB body limit.
`personalSourcesImportSmoke.ts`, `personalSourcesContextSmoke.ts`, `personalSourcesSchemaSmoke.ts`, and
`personalSourcesAiAgentSmoke.ts` extend the Personal sources smoke with atomic imports, stale context, database
constraints, and live grant checks. Optional section names select checks.

`personalSources/` holds the additive sender-only Personal sources routes, session-only agent connection and credential
controls, and the send-only bearer endpoint. Its `personalSources.smoke.ts` entry runs through `bun run
smoke:personal-sources` against development, with disposable accounts and cleanup. `personalSourcesSmokeFixtures.ts`
owns those accounts and `personalSourcesPersistenceSmoke.ts` checks real confirmation locks, shared quotas, retry
tombstones, retained ciphertext, Source cascades, and the publication race. `mcp/personalSourcesTools.ts` registers
`send_to_topic` and read-only `suggest_topics` on both MCP routes through the pipeline's shared send service.

Hono server, the `@carlnotes/api` app. Entry `apps/api/index.ts` mounts the route trees. Two services start it: `app` as
the process `api`, and `web` as the process `web`, which `processName.ts` reads from `PROCESS_NAME` (`bun run web` sets
it, and any other value stops the boot). Both serve every path, and the name tells their gauge lines and warnings apart.
`apps/api/api.ts` aggregates the `/api` routes and bounds every body at a megabyte through `toBodyLimit` in
`bodyLimit.ts`, except on the chat, transcription, upload, and note body save routes, which set their own limits. A chat
post's turn is authorized from the session and the url in `chat/privateChat.ts` before its body limit, so a rejected
turn's body is never read. `toBodyAdmission` in `bodyLimit.ts` makes a chat body past `LARGE_CHAT_BODY_BYTES` (3.25 MB)
wait its turn, oldest first and one at a time for each user, so the large chat bodies in progress stay within
`CHAT_BODY_BYTES_IN_PROGRESS_LIMIT` (104 MB), each until its response ends. A body whose turn does not come in 20
seconds gets its route's busy response, the private chat's 503 with `Retry-After` or the chat room's 400, and a request
dropped while it waits is never read. `chat/chatTurnAuthorizationTestFixtures.ts` holds the stubbed rows and the allowed
chat turn setup that the chat turn tests share. A chat turn's reply stream writes `OPENING_LINE`, a blank line the
client skips, before its retrieval starts, because Bun sends no response headers until the first body chunk. A failed
retrieval then ends the stream with its failed line instead of a 500. After Carl's last text, `chat/chatTurnStream.ts`
uses `chat/chatTurnSave.ts` to save the turn and its proposal, saves its topic draft, and releases the turn's
reservation, then writes the `saved` line,
which frees a current client's composer. A finished, typed private chat turn that created no topic and is not on a
Security Topic then gets one suggested reply call (`@carlnotes/pipeline/chat/suggestedReply`) on a chat
`SUGGESTED_REPLY_CHATS` turns on, under a reservation of its own, which a user who leaves stops. It writes a
`suggestedReply` line for a safe result and adds the call's tokens to the saved row with `addChatTurnSpend` in
`chat/chatSpendRows.ts`, which also writes the rows with no text that a transcription, a spoken part, and a chat room
completion record. `chat/chatTurns.ts` keeps the private chat turn's own row and the conversation's reads and clear.
`index.ts` reads the setting at start, so a typo fails the start. A chat room turn never makes the call.
The conversation load's `isSuggestedReplyOn` tells the client whether the chat shows suggestions. No app imports the
api as a value: `@carlnotes/client` and `apps/web` read `AppType` and
the `auth` type from it as types only, and `evals/` and `scripts/` at the root import it by name.

`authorization.ts`, `topic/permissions.ts`, and `topic/findingPermissions.ts` retain compatibility exports for the
shared gate in `@carlnotes/db`. `authorization.ts` also exports `toAllowedUserId`, the gate every admin route runs: a
401 for a signed-out visitor and a 403 for a user the gate does not grant the capability. `chat/encryption.ts` keeps
chat's plaintext compatibility and SQL length estimate;
authenticated encryption itself lives in `@carlnotes/server/privateText`.

- `index.ts` opens each request's memo (`@carlnotes/db/requestMemo`) in its first middleware, with a row memo for a GET
  request. `reportRouteError.ts` is its `onError`: it reports an error no route handles to Sentry and keeps Hono's 500,
  and turns an expected conflict, such as a Topic that got a new owner, into a 409 with its text. `requestTracing.ts`
  runs
  next: it counts the request's queries and cache reads, names a traced request's Sentry transaction by its route and
  attaches its query count, the connection pool's counts, and the event loop's lag, and outside production sets a
  `Server-Timing` header with the duration and the counts. In dev it also logs one line per request with the same
  numbers and the cache keys that missed. `queryBudgets.test.ts` holds the cached routes' query budgets, each a route
  requested twice against the connection pool and Redis stubs, and `dailySpendCutoffBudgets.test.ts` the manual scan
  route's daily spend cutoff reads. `queryBudgetsTestFixtures.ts` holds the stubbed connection pool, the counted
  request, the page read fixture, and the concurrent query tracker that the query budget tests share, and
  `topic/createTopicTestFixtures.ts` the stubbed steps around a topic create's writes. `index.ts` also
  serves `/api/health`, which the platform polls and which sends no query and names the process that answered, so a
  request on the public domain shows which service a path route reached, `/api/health/deep`, which runs one query and
  returns the connection pool's counts for a monitor, sharing one query's result with every check in the same second,
  and `/api/health/ready`, the readiness probe, which renders the privacy page through `uiServer.ts` with no cookie and
  responds 503 with a reason if it cannot, reusing one render for five seconds, tested in `readiness.test.ts`. None of
  them looks up a session. `drain.ts` is the drain the entry runs on SIGTERM, as `app` and as `web`: the readiness probe
  answers 503 `draining`, the replica keeps answering for `API_DRAIN_ROUTING_GRACE_MS` (5 seconds in production and none
  elsewhere), each open chat room stream ends through `endStreamOnDrain` so its client reconnects, the server stops
  listening and waits for the requests in progress and the background work they started (`backgroundWork.ts`: a link's
  page screen, a report's email, and the edge purge retries they deferred) up to `API_DRAIN_LIMIT_MS` (120 seconds)
  before it closes them, and telemetry, analytics, and monitoring flush before the pool closes, for up to 10 seconds.
  A repeated SIGTERM changes nothing. `drain.test.ts` starts `drainTestServer.ts` as a process of its own, because a
  drain is once for a process. After
  them, `appVersionGate.ts` runs on every `/api` path ahead of the session lookup: a request whose platform header is
  `ios` or `android` and whose app version is below that platform's minimum is rejected with 426 and the minimum and the
  store url, and every other request passes. The minimums live in `mobileMinimumVersions.ts`: one row per platform in
  `mobile_minimum_versions`, read through a one-minute Redis cache, none on any failure, and written from the admin
  console. `contractFixtures.ts` holds, for each fixtured route contract key, the route, the user, the request, and the
  stubbed rows that `contractCompatibility.test.ts` sends through the registered routes in-process; only tests import
  it. `index.ts` responds with a json 404 to a path with a NUL byte, percent-encoded or decoded, ahead of every route.
  Its tests split between `index.test.ts`, for the routing, the health checks, the api's own validation, and the
  security headers, `pageRender.test.ts`, for the rendered pages, and `pageGuards.test.ts`, for the click id redirect
  and the render limit, over the fake bundle and requests in `indexTestFixtures.ts`. `index.ts` serves the docs site's
  static build from `apps/docs/dist` at `/docs`, stripping the prefix to find a file, and the web app's browser bundle
  from `apps/web/dist/client`. `nightshift.ts` serves the Nightshift component browser's static Storybook from
  `apps/web/dist/nightshift` at `/nightshift/`. It sets its own frame policy, opener isolation, and `noindex`, gives
  every fixed-name file an `ETag`, and caches only its hashed assets immutably, tested in `nightshift.test.ts`.
  `index.ts` renders every other page through `uiServer.ts`, which imports the web app's server build in
  `apps/web/dist/server`, the paths `bundlePaths.ts` names, before the api serves. With `NODE_ENV=production`, a boot
  that cannot import the build reports the error in the `startup` stage and exits before it listens, tested by booting
  the entry in `uiServer.test.ts`. A page render sets the `DEGRADED_RENDER_HEADER` from `@carlnotes/contracts/seo` if a
  required read fails, and that page returns a 503 with a `Retry-After`, is reported, and is never cached at the edge.
  Any other page rendered with a 5xx status is reported in the `page-render` stage too. Ahead of a page render,
  `index.ts` limits a visitor's origin requests by address through `pageRenderRateLimit.ts` and redirects a page url
  with a click id (`fbclid`, `gclid`, the email platforms' `_hsenc` and `mkt_tok`, and the like) permanently to the url
  without it, which is the one the edge caches. A GET after `/assets/` that matches no built file responds with a plain
  404 ahead of the page guards, so a bundle url an old page names never renders a page. `uiServer.ts` holds a visitor's
  render past `RENDER_CONCURRENCY` for up to `RENDER_SLOT_WAIT_MS` (2 seconds) in a line for a free slot, and sheds it
  only if none frees, with a 503 and a small page that asks for the same address again after two to six seconds, while
  the edge serves its stale copy; a render with a valid session never waits and is never shed. It counts the renders a
  minute started, waited, and shed, which `apiGauges.ts` puts in the minute line as `renders` beside Redis and
  `coverChainLength`, the podcast cover draws waiting in the process, and a minute with a shed render crosses the
  `render-shed` threshold. Every response includes the content security policy, `Referrer-Policy`, and
  `X-Content-Type-Options`, and an unhashed public file from the ui bundle is cached an hour in the browser and a day at
  the edge under the `rendered` tag. `contentSecurityPolicy.ts` holds `BASELINE_POLICY_DIRECTIVES`, the directives every
  policy ends with: `object-src 'none'`, and `base-uri` and `form-action` on this origin. Its `toContentSecurityPolicy`
  builds a policy from a route's own directives and the baseline, for the default policy in `index.ts`, `nightshift.ts`,
  and `favicons.ts`. It also holds `FRAME_SOURCE_DIRECTIVE`, the frames a page may load: this origin, YouTube's
  privacy-enhanced player, and Cloudflare's Turnstile challenge. The default policy and the component browser's policy
  both use it, so a story frames what the app frames. `responseHeaders.ts` holds `NOINDEX_HEADER`, the `X-Robots-Tag:
  noindex` header that `documents.ts`, `nightshift.ts`, and the topic widget set.
- `topicWidget/` — the topic widget, the one page another site may frame. `index.ts` sends `/embed/topics/:topicId`
  through the page guards to `renderTopicWidgetPage.ts`, which renders it through `uiServer.ts` without the request's
  cookie or authorization, so every viewer gets the visitor's card, then sets the default policy with
  `frame-ancestors *`, `noindex`, and no `Set-Cookie`. `edgeCache.ts` tags it with its topic's page tag.
  `topicWidgetScript.ts` serves `/topic-widget.js`, the script that sizes each widget frame on another site to the
  height its widget posts, from this app's origin alone, cached for an hour. `renderTopicWidgetPage.test.ts` and
  `topicWidgetScript.test.ts` test them.
- Domain folders: `topic/`, `topicTransfer/`, `team/`, `chat/`, `invite/`, `note/`, `podcast/`, `social/`, `share/`,
  `tool/`, `mcp/`,
  `home/`, `dashboard/`, `inspection/`, `scanCalendar/`. Root files serve more than one domain (auth, billing, admin, avatars, favicons, profiles, SEO,
  `likePattern.ts` for the contains pattern the name and text searches match with, `canonicalJson.ts` for the json a
  keyed digest signs, `content.ts` for the blog under `content/blog/`, and `seed.ts`, the entry behind `bun run db:seed`
  over `@carlnotes/db/seed`). `profileCards.ts` reads the cards of a profile's three Featured sections in one profile
  order: the topics, their podcast episodes, and the published Topic Posts, a person's own and their led teams'. It also
  reads one page of the person's own All Topics table, their topics and those of every team they are on.
  `profilePodcastEpisodeSections.ts` reads the podcast episode and film rows of a profile's sections and where a
  featured row sits, and `team/teamCards.ts` reads a team's three Featured sections from the team's topics. A visitor
  sees a team's topics only through a public team that shows the person's membership, and a private topic another member
  owns stays out until its Personal sources text is converted. `packages/db/memberTeamTopics.ts` holds that membership
  query and the owned-or-shared topic filter, one IN list over a UNION ALL, which `packages/db/topicUpdatesGroups.ts`
  shares, and `topicRowPages.ts` holds `loadClampedPage` and `toEitherTopicFilter` for the paged topic and Topic Post
  reads.
  `team/teamTopicEdits.ts` checks ordered edits, locks Topics and applies changes in batches.
  `team/teamSubscriptions.ts` changes delivery in batches within the membership transaction.
  `team/profileTeams.ts` pages profile Teams by audience and keeps old cached pages readable.
  `packages/db/profileReadAccess.ts` distinguishes the profile owner's access, an admin's access and the public view.
  `GET /api/profile-order` reads one page of the topics or Topic Posts that a rank dialog may add, for the lists that
  the profile page does not hold whole.
  An admin reads all of the person's own Topics except a private Topic whose Personal sources text is not converted.
  `topic/topicOwners.ts` reads each table row's owner and team for the Owner column. On a profile only the person's own
  featured items count. On profiles and teams, each film and podcast section keeps every featured pick, then one card
  per remaining topic. If fewer than twelve cards qualify so far, more cards fill the section to twelve by listener
  count, newest first on ties. A profile lists every Topic Post of its person after the featured items, newest first,
  in `profileTopicPosts`, and an author's featured Topic Posts have no limit. `profileOrder.ts` is the four
  `profile-order` routes: a topic's, a podcast episode's, and `PATCH /api/podcast-episodes/:id/video/profile-order` for
  a ready film's, each for the topic's owner, and `PATCH /api/topic-posts/:id/profile-order` for a published Topic
  Post's author on a public topic. `team/defaultTeam.ts` reads a user's default team, the Team of their oldest leader
  membership, which a public or invite topic goes on when it is created or made public, unless a team already holds it.
  `team/teamPage.ts` reads a team's page, and `packages/db/teamPageAccess.ts` reads who the page opens for, apart from the page
  so the viewer counts load it without the cards. The page's cards are those of the topics the reader may open:
  `loadTeamCards` for one page of the topics, their podcast episodes, and one page of the published Topic Posts of them,
  the featured ones first and then the rest newest first, and the page's own read for their films, by the profile's film
  read, right before the podcast episodes. `apiPageStyle.ts` holds `API_PAGE_BASE_STYLE`, the body and
  link rules in the emails' palette that the api's own pages start with: the pages `content.ts` renders and the
  unsubscribe page in `unsubscribe.ts`. `topic/userTopicSection.ts` reads one page of the feed's own or followed section
  with the first 100 topics that the chat picker names. `topic/topicFeedRoute.ts` holds `GET
  /api/topic-feed` and `GET /api/topic-feed/tags` with their rate limit, and `share/previewCardsRoute.ts` the topic, profile, team, and invite
  `preview.png` cards. `billingRoute.ts` holds the billing routes over `billing.ts` (web billing) and
  `webBillingPrices.ts` (configured price IDs) and `storeBilling.ts` (the App Store and Google Play through RevenueCat);
  its web billing webhook responds 400 to a bad signature and its RevenueCat webhook to a missing or wrong Authorization
  value, and each 500 to a verified event it could not apply, so the provider retries it. `storeBilling.ts` re-reads the
  RevenueCat customer an event or the app's store sync names and projects it, counting a sandbox purchase only in dev
  and for the ids in `REVENUECAT_SANDBOX_USER_IDS`, and deletes the customer when the account closes. It reaches a
  customer by the user's random `revenueCatAppUserId`, never the user id. Both providers write the one billing row
  through `@carlnotes/pipeline/billingProjection`, where a row from another provider stays unless the new plan ranks
  higher, an admin plan change gives way to any provider, and a web subscription that a higher store plan replaces is
  set to cancel at its period end. `@carlnotes/server/webBillingClient` holds the web billing client both call. The
  account page's billing state names no provider for an admin plan change. Web checkout responds 409 to a store
  subscriber. `storeBillingTestFixtures.ts` holds the RevenueCat customers and the stubbed sync the store billing tests
  share. `billing.test.ts` tests the subscription helpers and `billingRoute.test.ts` the requests the billing route
  takes, on the plan prices in `billingTestFixtures.ts`.
- `documents.ts` — the document routes: the sitemaps, the site and topic feeds, the llms files, the IndexNow key,
  security.txt, and the two domain association documents the stores verify app links against,
  `/.well-known/apple-app-site-association` from `APPLE_TEAM_ID` and `/.well-known/assetlinks.json` from
  `ANDROID_SIGNING_FINGERPRINTS`, each 404 while its value is unset. `seo.ts` builds what they read, and `jsonLd.ts`
  the JSON-LD the topic page head includes. The blog and docs Markdown (`apps/docs/src/content/docs`) are read through
  `ttlCache.ts`, which keeps the parsed pages for a minute, so a new file appears within that minute without a restart.
  `sitemap.ts` builds `/sitemap.xml`, an index, and the `/sitemaps/<kind>-<n>.xml` files that it links to: the fixed
  pages and up to 5,000 pages each of one kind of public page.
  The sitemaps, llms.txt, and each Topic's RSS feed are read through `cacheJson` for ten minutes whatever the query
  string, and llms.txt reads its 50 topics and its 50 newest public podcast episodes in two reads of its own. A public
  Topic's podcast feeds keep their rendered feed in Redis and read the Topic's row on each request, so a Topic made
  private stops serving them at once.
- `share/pageHead.ts` — the loaders of a topic, profile, team, podcast episode, Topic Post, and Dashboard page's
  `PageHead`, which the page reads return, and `GET /api/invites/:token/head`, the one head route left.
  `share/pageHeadBuilders.ts` builds each head from a page's preview with no read of its own.
- The page reads, one request per page with its head: `profilePageRead.ts` (`GET /api/profiles/:userId/page`, with the
  first news page through `loadFirstTopicUpdatesPage.ts`, which returns null on its own failure), `topic/topicPageRead.ts` (`GET
  /api/topics/:id/page`), `podcast/podcastEpisodePageRead.ts` (`GET
  /api/topics/:id/episodes/:season/:episodeNumber/page`), `topicPost/topicPostPageRead.ts` (`GET
  /api/topic-posts/:id/page`), `team/teamPageRead.ts` (`GET /api/teams/:id/page`), and `dashboard/dashboardPageRead.ts`
  (`GET /api/dashboards/:dashboardKind/:subjectId/page`); a signed-in `GET /api/home` takes `newsWindow` for its first
  news page. A visitor's read comes from one Redis copy per page through `@carlnotes/db/visitorPageCaches`, stored only
  if it is the page every visitor shares, never a gated or missing one, and never with an unchecked image overlay or a
  person's own news. The subject's owner, an editor, an admin, a reader of a subject that is not public, and every
  signed-in reader of a topic or a podcast episode get the full read built for them and never stored. Any other
  signed-in user gets the visitor copy and their user state, `userState`, which the apps merge into it with
  `@carlnotes/core/lib/pageUserStates`: on a profile from `topic/topicsUserState.ts` with the block and the reader's own
  news, on a team page from the same with the join request and chat mentions for a read that asks with `?userState=1`,
  on a Topic Post from `topicPost/topicPostUserState.ts`, and on a Dashboard page `hasFullAccess`. The page reads have
  no address rate limiter, because the web service's render calls them with no session and no forwarded header.
  `renderedPageReadCacheHeaders` in `edgeCache.ts` shares a visitor's page read at the edge only once
  `PAGE_READS_EDGE_CACHED` is `true`. The copies clear on the writes that change what they show:
  `clearVisitorTopicCaches` in `@carlnotes/db/topicFeedCaches` and `clearVisitorPagesOfTopic` in
  `@carlnotes/db/visitorPageCaches` for a topic's edit, delete, Sources, and team attach, `clearPages` in
  `@carlnotes/db/clearPages`, which deletes the named profiles', team pages', Topic Post pages', and Dashboards' copies
  and purges their tags in one request, with `edgeCache.ts`'s
  `clearProfilePage` for a profile's featured items, `usernames.ts` for a username, `clearTeamMemberPages` in
  `edgeCache.ts`, from `team/members.ts` and `team/teamsRoute.ts`, for a membership, `team/teams.ts` for a team edit or
  a topic detach, and `clearHomeCaches` in `topic/homeOrder.ts`, which `spendControlSettings.ts` calls if the
  featured-only home changes. Each page read's query budget and concurrent query bound are held in
  `pageReadBudgets.test.ts`, on the full rows of `pageReadBudgetTestFixtures.ts` (a scan, a Finding, a Source, a
  chapter, a ready film, a comment, related rows, and a discussion), with the signed-in home's budget beside them.
  `topic/topicTestFixtures.ts` matches the topic's read with its owner, `loadTopicWithOwner` in
  `topic/accessibleFindings.ts`, which also keeps the owner's access in the request memo, and holds the owning team's
  members. `topic/topicsRoute.test.ts` tests the topic page's routes and `topic/removeTopicSourceRoute.test.ts` the
  remove Source route. The topic page builds its head from the rows it loads, and its reaction read includes its films'
  cards. The profile, topic, Topic Post, and podcast episode pages include their saved viewer or listener count, which
  the counts poll shows until its first read a minute later. A visitor's `read_team` reads the team page read's visitor
  copy.
- Card lists and topic tables a page at a time: a profile's, a team's, and a topic's page read and the topic page's
  `GET /api/topics/:id` hold the first page of their Topic Posts, with a profile's and a team's topic cards and topic
  table, and take `topicPostsPage` for another Topic Post page, each with its position, such as `profileTopicPostsPage`,
  `topicCardsPage`, `topicsPage`, `topicPostCardsPage`, or `topicPostsPage`. Each reads in SQL six cards or 50 table
  rows, with the whole list's total and featured count from window counts (`topicRowPages.ts`, which also holds the
  topic kind filter), so an owner's rank dialogs count every featured item. `GET /api/home` takes `paged=1` with the
  zero-based page of each of its three newest lists (`newestFilmsPage`, `newestPodcastEpisodesPage`, and
  `newestTopicPostsPage`) and returns them whole without it. Later pages use `GET /api/profiles/:userId/topic-posts`,
  `/topic-cards`, or `/topics`, `GET /api/teams/:id/topic-posts`, `/topic-cards`, or `/topics`, or
  `GET /api/topics/:id/topic-posts`, with `?page=N`, and the topic cards take the Filters menu's `topicKind`. In
  `team/teamPageRead.ts`, `readTeamTopicPostCards` checks membership and reads the requested cards directly.
  `team/createTeam.ts` attaches the initial Topics in the creation transaction. `home/homeNewestPages.ts` pages the
  three newest lists from the Home copy.
- A topic's scans a page at a time: a topic read and a topic page read hold the newest 50 scans
  (`TOPIC_SCANS_PAGE_SIZE`) with `scansPage`, which counts the history's scans, and a read that names no page holds the
  newest page. A page of the history leaves out a stopped scan in its read (`toHistoryScansFilter`), so the pages and
  the count hold the scans the history lists. A visitor's topic copy holds the newest page, which `readVisitorTopicPage`
  in `topic/topicPageRead.ts` serves. `GET /api/topics/:id/scans?page=N` (`topic/topicScansPage.ts`) returns a later
  page with each scan's podcast episode. `topic/topics.ts` builds the topic page, `topic/topicPageHeadRows.ts` takes the
  rows its head is built from out of the rows the page loaded, and `topic/topicScanRows.ts` holds its scan rows read and
  the scan fields the newest row holds. Every scan read in `topic/topicScanRows.ts` (`toTopicScanRowsQuery`) reads no
  scan's recap: the newest scan's row holds the newest recap, a head read's recap of the newest scan that kept findings,
  and the month's cost, and the scan to podcast episode map covers the listed scans alone.
- `share/preview.ts` — the cards' previews. `share/cardResponse.ts`'s `toCardResponse` serves every `preview.png` route:
  the topic, profile, team, and invite cards in `share/previewCardsRoute.ts`, the Topic Post's in
  `topicPost/topicPostsRoute.ts`, and the
  podcast episode's in `podcast/podcastEpisodes.ts`. It reads the card's lookup through `cacheJson` for a minute,
  redirects a request whose query string is anything but the current `v` to the versioned url before storage is asked,
  with a minute's cache, and serves the png at its current version as immutable. A request at a version the cached
  lookup does not draw reads the lookup again, at most once a second per card, so a card that just changed is never
  redirected to an earlier version.
- `releases.ts` — the `/releases` index (50 per page) and each release's own page, both
  rendered through `content.ts`, plus the signed GitHub webhook that upserts the rows they read.
  `releases.sync.ts` (`bun run sync:releases`) upserts a page of GitHub releases in one write to repair missed deliveries.
  The site feed includes the newest 50 published releases. The preview script `releases.preview.ts` (`bun run releases:preview`) stores a
  local notes file for reading on the dev server. The convention for writing one is
  `apps/docs/release-notes.md`.
- `social/` — reactions and comments on a social target: a Finding, a Podcast Episode, a Topic, a published Topic Post,
  or, for a reaction, a Comment. `socialTargets.ts` resolves a social target to its Topic, its page's path, and its name
  under the rule that lets the user open it, so a target the user cannot open reads as missing, and so does a Topic
  Post's draft. A Comment opens where what it hangs on does. A Comment on a Topic Post is shared with the podcast only
  if its post asks, and its events name `topic_post`. `socialTargetColumns.ts` maps a kind to its column on both tables.
  `socialTargetTestFixtures.ts` holds the resolved social targets and the shared comment slots the social tests read.
  `socialRows.ts` holds what both reads share: the reader, the author joined to a row, a comment's permissions, the
  column that says the reader reported a comment, and the cursor of a paged read in either order. `reactionRows.ts`
  loads the summaries of many social targets in one read. `reactions.ts` saves the user's one reaction through an
  upsert, and a save with no type removes it. `commentRows.ts` loads a thread's page of top-level comments with each
  one's first replies and reactions, a comment's page of replies, and the shared comment slots for a user who may share.
  `comments.ts` posts a comment or a reply, shares an editor's comment or reply if the post asks and a shared comment
  slot is free, a top-level comment by default, edits inside the edit time, deletes, and shares a comment with the
  podcast or takes it back through `@carlnotes/db/sharedComments`. `sharedCommentRows.ts` lists a Topic's shared
  comments for its sources list. `findingReactions.ts` attaches each Finding's reaction summary and comment count to a
  feed's Findings, in one read with the page's own and any other targets the page names. `reactionsRoute.ts` and
  `commentsRoute.ts` are the routes, the first with `GET /api/reactions/summary` for a list whose read came without
  summaries, and the second with `GET /api/comments/:id/replies`, `PUT /api/comments/:id/share`, `GET
  /api/topics/:id/shared-comments`, and `GET /api/usernames` for mention suggestions. `pageCommentThread.ts` loads a
  Topic page's and a Podcast Episode page's first thread page. A write runs the Terms check, the daily count in
  `@carlnotes/db/socialLimits`, and the classification, in that order. `commentMentions.ts` holds a user's unseen
  Comment Mentions, one read cached in Redis, the seen mark, and the mention rows a Comment's post and edit write, and
  `commentMentionsRoute.ts` is `GET /api/comment-mentions/unseen` and `POST /api/comment-mentions/seen`, both for a
  signed-in user. A write that changes the read clears it through `@carlnotes/db/unseenCommentMentions`: a Comment's
  post, edit, and delete (`deleteCommentThread` in `comments.ts`, which the admin's report removal shares), a seen mark,
  a user block, an admin block, and the delete of a Topic or a Topic Post. `socialTargetJoins.ts` joins a read of many
  Comments or reactions to what each hangs on, with the filter that keeps what the reader may open. `bun run
  smoke:social` runs `social.smoke.ts` against the dev database.
- `note/` — the tasting-notes routes: `notes.ts` (a page's note list, the create, the badges, the read that returns the
  body's html and version, the rename and visibility change, the delete, and the save, `PUT /api/notes/:id/body` at
  `NOTE_BODY_PATH`: it rejects a visitor with a 404 before reading the body, bounds the body at `NOTE_HTML_MAX_CHARS * 4
  + 1024` bytes so any UTF-8 encoding of a body at the limit fits, validates `noteBodyPayload`, requires `canEditNote`,
  sanitizes the html, and writes one conditional statement where the id and the version match, raising the version and
  saving `last_editor_user_id` and `body_edited_at`; an unchanged body writes nothing and returns the stored version,
  and a moved version returns a 409 with the version and who saved last), `noteComments.ts` (the comment thread: `GET
  /api/notes/:id/comments` behind view access, oldest first, each with its author, or null for a closed account, and
  whether the caller may delete it; `POST /api/notes/:id/comments` behind `canEditNote`, tracking `note_comment_added`
  with the note id; `DELETE /api/notes/:id/comments/:commentId` for the author alone; every rejection a 404 and a bad
  body a 400 before any query), `notePayloads.ts` (a page's note list, one note as the api shapes it, one opened
  note with its body and version, a note created on a page, and `loadVisibleNote`, a note the user may see by its id,
  with its page), `noteWrites.ts` (the create, the rename and visibility change, the delete, and the version-checked
  body save that the routes and the MCP note tools share, each returning a status the route turns into its
  response), `permissions.ts` (visibility access), and `noteTestFixtures.ts` (the rows the stubbed connection pool
  returns in the route tests).
- `noteHtml.ts` — `sanitizeNoteHtml`, which the note and the Topic Post saves both clean a body with:
  `sanitize-html` over the editor's own tag set: `p`, `br`, `b`, `i`, `u`, `s`, `code`, `a` with an http, https, or
  mailto `href`, `h1` to `h6`, `ul` with `data-type` only when it is exactly `checkbox`, `ol`, `li` with `checked`,
  `blockquote`, and `codeblock`; images, scripts, styles, mentions, and unknown tags are dropped with their text
  kept, and the editor's empty document is stored as `""`.
- `topicPost/` — a Topic's Topic Posts: `topicPostsRoute.ts` (`GET /api/topics/:id/topic-posts`, the caller's own drafts
  first, every post, or with `?page=N` one page of six and the count of every post through `loadTopicPostCardsPage`, and
  `POST` there for a draft behind `topicPost:publish`; `GET /api/topic-posts/:id`, a draft for its author alone; `PUT
  /api/topic-posts/:id` at `TOPIC_POST_PATH`, the save at the version its editor opened at, with the note save's body
  limit, where a stale version is a 409 before anything is classified and a published Topic Post keeps its kind and has
  the save written unchecked as its unpublished edit; `POST /api/topic-posts/:id/publish`, which counts a draft against
  the day and classifies its title, its text, and its alt texts, or publishes a published Topic Post's edit through
  `topicPostEditPublish.ts`; and `DELETE` for the author, the Topic's owner, and an admin. `topicPostSaveChecks.ts`
  cleans a save's body for its kind and counts it within the author's image limit, and checks a published Topic Post's
  edit, where a changed link counts against the day before it is screened. `linkTopicPosts.ts` turns a save's optional
  `kind` and `linkUrl` into the fields it writes: a save with no kind keeps the stored ones, a link the url guard
  refuses is a 422 `unusable-link`, and a kept link is stored canonical. It reads a link Topic Post's stored card, or
  its url alone, for the page's response, with the page's image only while the Topic Post's image is its `linkPreview`
  image. `linkTopicPostScreenWait.ts` runs the screen behind the response for a client that sends `X-Pending-Wait`: a
  publish returns a 202 after three seconds, Redis holds the result for the next poll, and a client's last request reads
  a page still unscreened as unchecked. A publish without the header waits for the screen. `linkTopicPosts.ts` screens a
  link at publish and a published Topic Post's changed link: an unsafe page is a 422 `unsafe-page`, a page the screen
  could not judge a 422 `unchecked-page`, and a spent budget a 429 with `SPENT_BUDGET_LINE`, each with the old link
  kept. Every screened page's card title and description join the texts the publish classifies. `topicPostRejections.ts`
  holds the 429 responses for the day's limit and a spent budget. The API tracks the workflow start through shutdown.
  The worker's pipeline module `topicPosts/linkTopicPostImage.ts` gives a link Topic Post its page's stored
  preview image before the publish workflow writes a summary. The image is a jpeg, png, or webp at least 600 pixels wide that `toStrictImageModeration` finds clean, stored
  as an upload is with origin `linkPreview`. A published Topic Post's changed link takes its new page's image or a drawn
  one only while its image is a `linkPreview` image, before the summary workflow starts. `linkTopicPostsRoute.ts` serves
  `GET /api/topic-posts/:id/link-preview`, the saved link's card for the Topic Post's author alone, behind
  `linkPreviewRateLimiter`. `topicPostSummaryRoute.ts` serves `POST /api/topic-posts/:id/summary/regenerate`, the
  author's regenerate of the summary on the author's key, for a published Topic Post whose author may still publish on
  its Topic, with a spent budget a 429 with `SPENT_BUDGET_LINE`. `topicPostModeration.ts` holds the texts a reader sees
  in a body and their classification. An access rejection is a 404, a newer version a 409 `conflict` with the version, a
  short Topic Post a 400 `incomplete`, the day's limit a 429, and a flagged text a 422. Each write sends its
  `social_topic_post_*` event with the two ids and `isOwner`, and no text), `topicPosts.ts` (the row a page and a write
  read, without the unpublished edit, which `loadTopicPostPendingEdit` reads for the author alone, and
  `canReadTopicPost`), `topicPostCards.ts` (the columns a card and a list read, a Topic's list and its pages, a
  profile's pages, and the cards), `topicPostResponse.ts` (the page's response for one reader, with a link Topic Post's
  card and its Link Clicks for its author alone), and `topicPostWrites.ts` (the conditional save, the publish, the
  draft's create, and the delete, which releases the Topic Post's home order and its profile order first. A published
  Topic Post's save writes its unpublished edit, and `publishTopicPostEdit` applies that edit).
  `topicPostEditPublish.ts` checks and publishes an author's unpublished edit: completeness, the changed link's daily
  limit, the changed link's screen, and moderation, then the edit event, the changed link's image, and the summary. A
  changed link clears the stored summary and word count until Carl rewrites them, and the origin of an image from its
  old page. A published Topic Post's delete clears the home's caches and purges its author's profile page).
  `topicPostsRoute.test.ts`, `topicPostEditsRoute.test.ts`, the published edits, and `linkTopicPostsRoute.test.ts`, a
  link Topic Post's save and card, share the draft and the stubbed reads and writes in `topicPostsRouteTestFixtures.ts`.
- `topic/findingsRoute.ts` serves Finding previews, ratings, bookmarks, views and feedback. `topic/teamBookmarks.ts` returns five members per Finding and pages the rest by user ID. Search and Brews News use the same Finding read and permissions for their popup rows.
- `news/` serves Topic updates for Home, profiles and Teams. `newsRoute.ts` also serves the released `GET /api/news`
  and `GET /api/profiles/:userId/news` routes. A profile accepts `audience=visitor` for a public preview.
  `topicUpdatesCaches.ts` caches the first page of each window for 60 seconds. Visitors share a profile's
  `visitor-news:` entry. A person's own page uses `own-news:` on their profile and `home-topic-updates:` on Home.
  `clearOwnTopicUpdates` clears those entries after a Comment, reaction, Topic Post publish or delete, or subscription change.
  `newsScheduleChanges.ts` reads the Schedule Changes that list in the news of a user who may edit their
  Topic, and `scheduleChangeNewsSmoke.ts` holds the news smoke's Schedule Change check.
  `readTopicUpdates.ts` reads one page. Its first read fixes the window's end and each group's row count in the cursor.
  `packages/db/topicUpdatesGroups.ts` groups accessible Topics by ownership, Team membership, then subscription.
  Each Topic belongs to the first group that contains it. `newsEventRows.ts` reads the group's Podcast Episodes,
  Topic Posts, Comments, reactions and Findings newest first. `newsCandidateIds.ts` finds candidates for the own
  group's Comments, reactions and Topic Posts. `newsEventColumns.ts` supplies the columns for the combined rows.
  `topicUpdatesPodcastEpisodes.ts` reads the Podcast Episodes those rows play. `bun run smoke:news` uses the dev database and
  the records from `newsSmokeFixtures.ts`. It checks the rows in `news.smoke.ts` and Team visibility, playable
  chapters and query plans in `recentUpdatesVideoSmoke.ts`.
- `counts/` — the view counts and the counts a page shows: `countsRoute.ts` (`POST /api/topics/:id/view`,
  `/api/profiles/:userId/view`, `/api/teams/:id/view`, `/api/topicPosts/:id/view` and `/api/topicPosts/:id/link-click`,
  which count a view or an article open from the app's own origin within its rate limit and return 204 in every case,
  and `GET /api/counts/topics/:id`, `/episodes/:id`, `/profiles/:userId`, `/topicPosts/:id` and `/teams/:id`, a page's
  counts, shared at the edge if the page is public and a 404 if the caller cannot open it) over `viewerCounts.ts`, which
  counts a person's view or listen into the day's counts and reads the counts for the pages.
- `status/` — the status reads a page's poll sends in place of its page: `statusReadsRoute.ts`
  (`GET /api/status/episodes/:id/topic-video`, a film's status, `GET /api/status/topic-posts/:id/discussion`, a Topic
  Post's newest discussion status, `GET /api/status/topics/:id/scan`, a Topic's latest Scan with its found and kept
  counts and its newest podcast episode's status, and `GET /api/status/topics/:id/inspection`, an inspection Topic's
  latest Inspection's status and stage, a 404 before its first) over `statusReads.ts`, which loads one subject's row
  through its status copy in `@carlnotes/db/statusReadCaches` (a minute for a film, 30 seconds for a discussion, 6 for
  a Scan, and 20 for an Inspection, cleared by every status write) and returns the status alone. A public subject's
  status goes to anyone, any other passes the page's own access check or reads as a 404, and a status read counts no
  view and no play.
- `inspection/` — the inspection routes: `inspectionsRoute.ts` (`POST /api/inspection-topics/preview` and
  `POST /api/inspection-topics`, the preview and the create of an inspection Topic, and
  `POST /api/topics/:id/inspections`, an editor's manual start behind `inspection:start`, through
  `@carlnotes/pipeline/inspections/startInspection`). `createInspectionTopic.ts` lets signed-in users estimate an authorized
  repository in the dialog, including workspace sizes and cost. Security previews, the MCP tool and creation require
  `inspection:create`.
  Eligible accounts also check topic and repository limits, duplicates and the first run’s estimate. The preview shows a shortfall and the start requires available funds. The preview writes
  nothing. The create writes the invite-only Topic by default, its prompt version, the owner's subscription, its Topic
  Repository, and its first Inspection's running row in one transaction under the user-row lock, then reserves and
  starts the Inspection. A refusal returns its reason: 403 for the plan and the limits, 409 for a duplicate, 422 for the
  repository and its size, 402 for the budget refusals, and 503 as paused for an admin's pause. A manual start on a
  Topic with no Inspection Repository reads as a 404, returns 409 for a paused repository or an unchanged commit, and returns
  an Inspection under way as already under way. `POST /api/topics/:id/inspections/estimate` prices the next read and a
  full one for the person who would pay, whom `loadInspectionBilling` names, and refuses a payer whose plan has no
  inspections before it reads anything. Both routes take the model of that one Inspection from `X-Inspection-Model` and
  use the saved one without it. A start needs the confirmation of a price if it asks for a full read, if it names a
  model, or if anybody but the Topic's owner sends it.
  `inspectionTopicNames.ts` resolves default private titles from authorized repository metadata.
  `inspectionFrequencies.ts` returns how often each inspection Topic runs, for the lists that show a frequency for every
  Topic: `list_topics` and the activity rows. `inspectionTopicPage.ts` adds an inspection Topic's fields to its page:
  the inspection kind, the repository line with the last Inspection's commit and status and the saved module paths, null
  for the whole repository, the pause reason and the failure reason for an editor alone, the Inspection log of
  `inspectionLog.ts` (the newest 20 Inspections with their count, each failed one's reason for an editor alone, and each
  one's published podcast episode that the reader may listen to), the reader's count of Inspection field notes as
  `topicMemoryCount` with `canRateTopicMemories` from `topicMemory:rate`, and for a signed-in user alone whether they
  pass `fixPrompt:read` and `inspectionFinding:update`. `inspectionFieldNotesPage.ts` reads a page of an inspection
  Topic's active field notes, newest first, as the Journal's facts and corrections with the reader's own thumbs, and
  with the real names of the private package servers that the Topic's findings keep. `inspectionFindingsRoute.ts` serves
  `GET /api/topics/:id/inspection-findings` and `GET /api/topics/:id/inspection-findings/:findingId` and `GET
  /api/topics/:id/inspection-findings/by-id`, up to 50 findings by id in one read, to whoever may view the Topic, each
  finding with its title and the reader's own thumbs and kept by no cache, through `inspectionFindingsRead.ts` over the
  row select, filters, and finding shape in `inspectionFindingRows.ts`, which shows a private package server's real name
  in place of its placeholder and keeps each text inside the contract's length, a page with whether a signed-in
  reader may read Fix Prompts and update the findings, which the Topics page's list reads, mark fixed, dismiss, and
  restore through `inspectionFindingUpdates.ts`, and `POST /api/topics/:id/inspection-findings/:findingId/rating`, any
  signed-in viewer's thumbs or null to clear them, through `inspectionFindingRatings.ts`, which stores them and nothing
  reads yet. The read orders by status, Carl's rank, impact, and last seen, returns every finding with how many the
  statuses match, and reads five findings per page in the Topics feed, ten on a Topic, or a cursor page for
  `read_inspection_findings`, with a subject filter that also reads a finding from before subjects by its finding
  type, and for the export the open findings in severity order with the hot path first.
  `packageIssuesRead.ts` reads one numbered page of a Tech Stack Topic's issues in SQL, one issue for each package
  change that a finding links to, and loads the findings of that page alone.
  `inspectionReportCardRoute.ts` serves `GET /api/topics/:id/inspection-report-card` to whoever may view an inspection
  Topic, kept by no cache, as the latest report card with whether the reader passes `fixPrompt:read` for Fix all.
  `inspectionReportCardRead.ts` compares the two latest published cards when coverage matches.
  `inspectionReadmeBadge.ts` checks repository grants for every Topic visibility. `documents.ts` serves only the inspection
  type and grade, an open issue count for ungraded partial reports, or pending status at `/badge/<topicId>.svg`.
  `inspectionPodcastEpisodePage.ts` adds to an inspection podcast episode's page the
  repository line at its own Inspection's commit, the positions of the chapters whose finding is `open` or `reopened` at
  the read, and the same two permissions for a signed-in user alone. An inspection podcast episode's chapter rating
  returns 409, and a Comment on an inspection Topic shares nothing with its podcast. `inspectionTopicShown.smoke.ts`
  (`bun run smoke:inspection-topic-shown`) checks against the dev database that a public inspection Topic is withheld
  from every public list until its first podcast episode publishes, and that a podcast episode never shows a Topic that
  runs Scans. `inspection/githubAppWebhook.ts` disables revoked grants and queues a public check. A signed event
  that says GitHub deleted the repository or made it private blocks access immediately. The owner's list
  keeps a link to the recovery page. The page
  exposes only the Topic name and recovery actions while access is closed. `inspection/repositoryAccess.integration.test.ts`
  checks signed deliveries and recovery against isolated PostgreSQL with `inspection/repositoryAccessFixtures.ts`.
  `githubApp.smoke.ts` checks the development GitHub App, one-use setup, OAuth redirects and signed push delivery against isolated local storage. `repositoryJournal.smoke.ts` checks private access, reconnects and ratings. `inspectionModelCalls.smoke.ts` checks charge reconciliation and owner limits. `storageEncryption.smoke.ts` runs only against isolated Postgres, Redis and the temporary S3 service in
  `storageCanary.ts`. `storageCanaryColumns.ts` tests rejected plaintext writes directly in Postgres.
  The chat room, file and Inspection fixtures check access, rotation and deletion. See the deployment guide
  for the two releases. `topic/topicsRoute.ts` keeps decrypted attachment text out of Redis and marks those pages
  and polls `private, no-store`. `topic/attachments.ts` opens an upload after
  checking its owner. `podcast/topicVideoRoutes.ts` authenticates protected standalone captions after the play check.
  The JSON response keeps protected captions on the API. A rebuild keeps the same access rules. Topic deletion queues
  the saved file keys. `inspectionEncryption.smoke.ts` (`bun run smoke:inspection-encryption`) reads the newest dev inspection
  Topic with a published podcast episode as its owner, through its page, findings, fix prompt, report card, Journal,
  podcast episode, and MCP tools, and fails on any ciphertext. `inspectionRepositoryRoute.ts` holds an editor's Topic
  Repository routes behind `topic:edit`, each counted against the tool callers' limit: `GET
  /api/topics/:id/repository/modules`, the picker's modules at the default branch's commit, `POST
  /api/topics/:id/repository/estimate`, the owner’s draft price, `PUT
  /api/topics/:id/repository/module-paths`, the save, and `POST /api/topics/:id/repository/check`, Check again, through
  `@carlnotes/pipeline/inspections/inspectionRepositoryPause`.  `inspectionRepositoryModules.ts` measures the selection and returns its omitted file count. It refuses
  unknown module paths with 422 and an archived or unavailable repository with 409. A valid selection clears
  a historical size pause. A model-only edit keeps the pause, pins the previous model for a legacy run and keeps
  the last read as the next one's baseline. `inspectionModelEdit.integration.test.ts` exercises owner saves on an
  isolated database. The edit form's update and
  `edit_topic` refuse a visibility change while the Inspection Repository is paused as `unavailable`, through
  `isVisibilityLockedByPause` in `topic/inspectionTopicEdits.ts`. `fixPromptRoute.ts` serves an Inspection Finding's Fix
  Prompt on `GET /api/topics/:id/inspection-findings/:findingId/fix-prompt`, kept by no cache, as `{ commitSha,
  commitSubject, formats, modelLines }`. For Tech Stack, the optional `packageChangeActionId` selects one action under that
  finding. `inspectionPackageChanges.ts` keeps the published package list separate from each action’s encrypted fix.
  `fixPromptRead.ts` holds `readFixPrompt` for the route and `read_fix_prompt`: `loadViewableTopic`, an inspection
  Topic, and `fixPrompt:read` asked on every read, with 404 and 403, then the finding as the page read returns it with
  its `fix_sketch` and `fix_effort` and the model lines of the kind and that fix effort from `loadFixPromptModelLines`
  in `@carlnotes/db/fixPromptModelRecommendations`. `assembleFixPrompt.ts` builds the `agentPrompt` and `githubIssue`
  formats from the finding's stored fields: the untrusted data paragraph first, which makes the fix and test the plan to
  check against the code and takes a fix's first choice, then the title, the code location with its GitHub permalink to
  the same lines at the commit where the finding was last seen, the impact, what goes wrong, the fix, all unquoted on
  one line each with `[`, `]`, `<`, and `>` escaped, the steps of the kind's shape (Performance's `measureFirst`: check
  that the issue still holds, measure a local fixture, make the change and carry any contract change through every
  caller, measure again, and report the difference), and the fix sketch last in a fenced block. The read calls no model,
  reads nothing from GitHub, and writes and charges nothing. Its commit subject comes from the Inspection that last saw
  the finding, and the repository line, the Inspection log, and each finding return their own commit's from the Inspection
  that pinned it. The same route file serves the export on `GET /api/topics/:id/fix-prompt?statuses=`, as `{ issueCount,
  text, modelLines }`: `readFixPromptExport` passes the same gate and reads at most 500 findings of the issues list's
  statuses in its order with their fix sketches and fix efforts, through `readFixPromptFindings` in
  `fixPromptFindingsRead.ts`, and `assembleFixPromptExport` in `assembleFixPromptExport.ts` builds one agent prompt from
  them: the steps and a task list once, the findings that share a fix merged into one fix group under a numbered Issue
  heading, the fix groups in file order, and the status table last. `issueCount` is the count of fix groups from
  `countFixGroups`. No MCP tool returns the combined Fix Prompt export. The report route and
  `read_inspection_report_card` both return `ungradedSubjects` without scores.
  `fixPromptFixEffort.ts` picks the fix effort whose model lines show: a finding's own, `large` if no report judged it,
  and an export's hardest issue's, raised to `medium` at 4 issues and `large` at 10.
- `dashboard/` — the Dashboard pages' reads: `dashboardsRoute.ts` (`GET /api/dashboards/:dashboardKind/:subjectId`, one
  chart selection's snapshot at the user's or visitor's access, shared at the edge under the Dashboard's cache tag for a
  public read and never cached for a full one, `GET /api/dashboards/map-settings`, the Google Maps key and Map ID for
  the site's own referrers, the page head read, and the public share image), `dashboards.ts` (`loadDashboardAccess`, how
  much a user or visitor may read of a Dashboard, where the owner of Topic and Podcast Dashboards and a team's active
  members read the full snapshot, anyone else a team's page opens for reads its summary alone, and everyone else reads
  the public one, and `loadDashboard`, the snapshot at that access), and `dashboardPageHead.ts` (a Dashboard page's head
  from the public snapshot alone, with Carl's AI summary or the summary as its description and the share image as its
  card).
- `scanCalendar/` — the Scan Calendar: `scanCalendarRoute.ts` (`GET /api/scan-calendar`, `GET /api/scan-calendar/history`, `GET /api/scan-calendar/topics`, `POST /api/scan-calendar/status` for up to 100 visible entries, the feed's url and its reset,
  the feed itself at `/api/calendar-feeds/:tokenFile`, `POST /api/topics/:id/schedule-changes`, its `DELETE` for Undo
  and "Put it back", and `PATCH /api/topics/:id/schedule` for the schedule card), `scanCalendarRead.ts` (the entries of
  a range and the month's counts and estimate), `calendarHistory.ts` (100 past entries per page), `upcomingStarts.ts` (each Topic's upcoming starts as its sweep runs
  them, with the slot due now. `upcomingStarts.integration.test.ts` reads each Topic's own Scans on a disposable
  database), `scanCalendarEstimates.ts` (the month's estimate on the Topics the user pays for, and
  one Topic's after each write), `topicScheduledSlotSchedules.ts` (a Topic's schedule with its moves and skips, an
  inspection Topic's from its repository row), `scheduleChangeSaves.ts` (a move, a skip, and a move of them all, each
  behind `topic:edit` and the schedule version), `scheduleChangeUndo.ts` (Undo and "Put it back" behind the same checks,
  and the lookup of a slot's skip), `editableScheduledSlots.ts` (the Topic a user may edit with its schedule, the slot
  of a date that has yet to start, and what a write that did not save returns), `updateTopicSchedule.ts` (the schedule
  card's save through `topic/saveTopicSchedule.ts`, the one schedule writer), `scheduleVersions.ts` (who may edit a
  schedule, the conflict of a write from a stale read, and the version's lock and bump that every schedule write
  shares, with `markInspectionCheckDue` making an inspection Topic's next check due at once),
  `scanCalendarFeedTokens.ts` (the feed's secret token), and `scanCalendarFeed.ts` (the iCal serializer, one
  recurring event for each scheduled Topic the user may edit). `mcp/scanCalendarTools.ts` and
  `mcp/scanCalendarWriteTools.ts` call the same functions.
- `chat/roomMemberPreviews.ts` selects the first active members and the remaining count for each Team in the room menu.
- `chat/roomStream.ts` fans a stored chat message out across replicas over Redis pub/sub through `@carlnotes/db/redis`.
  It delivers to its own instance's subscribers first, publishes a payload that names the instance, and skips the echo
  of its own publish. Nothing missed while a subscriber was down is replayed. Chat catches up from its cursor.
  `chat/roomEvents.ts` serializes catch-up and live SSE deliveries. It checks the original session and current room
  access before each delivery and on heartbeats, closing the connection when access ends.
  `chat/roomPosts.ts` is the one chat room post the room routes and `post_to_team_room` share: the Terms, the room's
  access, moderation, and the post. `chat/roomReads.ts` is the one page of a room's messages both read.
- `mcp/` — the mcp server on `@modelcontextprotocol/server`: `server.ts` (the `/mcp` and `/mcp/t/:topicId` routes and
  the web-standard transport. A request that is not a POST gets 405, so no client holds an idle event stream that a
  drain would wait for), `origins.ts` (exact Origin validation on both transports, before caller resolution and
  limits in `index.ts`, allowing an absent header, production, and the configured app origin), `tools.ts` (the reads,
  the site search, and the per-user writes it registers, with their schemas and annotations), `feedbackTools.ts`
  (`rate_finding`, `read_finding_rating_note`, `bookmark_finding`, `send_finding_feedback`, and `follow_topic`),
  `topicPageTools.ts` (view-only pages of pending invite emails, Topic tags and Team bookmarks),
  `topicEditTools.ts` (`edit_topic`, `suggest_sources`, and `create_topic`), `topicImageTool.ts` (`set_topic_image`, a
  regenerate or a public image url, returning the topic MCP view. If the image set from a url stays unchecked, it
  returns the Topic's current image and says only the caller can see the new one), `topicAttachmentTool.ts`
  (`add_topic_attachment`, a url's page or pasted text, owner only), `noteTools.ts` (`read_notes`, `save_note`, and
  `delete_note` through the note routes' own reads and writes, with body saves on the note body save limit),
  `noteResults.ts` (what `read_notes` returns: a page's notes fenced and paged, or one note with its html cut at a
  top-level block and no version once cut), `teamTools.ts` (`list_teams` and `read_team`, the team page as the caller
  may see it with the chat's latest messages for a member), `teamResults.ts` (what they return: each list limited, the
  room's newest messages in what is left of the result limit, and everything people wrote fenced), `teamWriteTools.ts`
  (`request_to_join_team`, `send_invite`, `respond_to_invite`, and `post_to_team_room` through the team, invite, and
  chat room modules the web's routes call), `profileTool.ts` (`read_profile`, a person's profile page as the caller may
  see it with its week's news, which a visitor reads from the profile page read's visitor copy and a user reads beside
  their news), `profileResults.ts` (what it returns: each section limited and every name fenced), `activityTool.ts`
  (`read_activity`, the caller's topics, the topic and team invites with the ids `respond_to_invite` takes, and the
  offers of an Inspection),
  `accountTool.ts` (`read_account`, the plan, the spend meter, the day's scans, and the regenerations left, with links
  to the plans and account pages), `reportTools.ts` (`list_blocked_users`, `report_content` and `block_user`, through `flagContent` and the
  user block functions the site's routes call), `socialTools.ts` (`save_reaction`, `read_hot_takes`, `post_hot_take`,
  and `delete_hot_take`, over the same writes and limits as the site's routes, with a thread's bodies fenced),
  `toolShapes.ts` (the topic id argument, the registration options, and the result shapes every tool shares),
  `topicEdits.ts` (the `edit_topic` flow: the topic read as its page reads it, the preview, and the save through the
  chat's save path), `topicEditConfirmations.ts` (the keyed confirmation that making a topic public or removing a source
  needs), `searchResults.ts` (what the `search` tool returns, under the search rate limit), `scanTools.ts`
  (`start_scan`, `read_scan_status`, and `stop_scan`), `scanResults.ts` (a Scan's status as those tools return it),
  `dashboardTool.ts` (`read_dashboard`, a person's Topic or Podcast Dashboard or a team's Team Dashboard under the
  page's access rules, defaulting to the caller or the caller's first team, with the summary, Carl's fenced AI summary,
  the day, and the page url, and the read for the dashboard MCP view), `inspectionTools.ts` (registered after every tool
  but the calendar's: `create_inspection` from `createInspectionTool.ts`, `read_inspection_findings`,
  `read_inspection_report_card` from `inspectionReportCardTool.ts`, `read_fix_prompt`, `mark_inspection_finding_fixed`,
  and `dismiss_inspection_finding`, each through the function its inspection route calls, with no MCP view, and a
  findings page of whole findings in its own item shape within the result limit), `scanCalendarTools.ts` (registered
  last: `read_scan_calendar`, the calendar page's read with each start in a time zone and the estimate in dollars, then
  the write tools), `scanCalendarWriteTools.ts` (`move_scan` and `skip_scan`, the page's Schedule Change writes under
  its rules, each reading the schedule version itself), `scanCalendarResults.ts` (what the calendar tools return: the
  read's result, a start's and a slot date's words, and why a write did not save), `inspectionUpgradesTool.ts`
  (`read_inspection_upgrades` for Tech Stack). `inspectionToolTestFixtures.ts` sets up the shared permissions and signed
  confirmations for `inspectionTools.test.ts`, `createInspectionTool.test.ts` and `inspectionUpgradesTool.test.ts`.
  `createInspectionResults.ts` (what `create_inspection` returns: the preview with the estimate in cents and a
  confirmation, the created Topic, and each refusal's words), `fixPromptResults.ts` (what `read_fix_prompt` returns: the
  Fix Prompt in the asked format, `agentPrompt` by default, fenced as untrusted repository text with the variant that
  keeps backticks, with its commit line and the model table, and a refusal for a member of a team the Topic is only
  shared into), `signedConfirmations.ts` (the keyed confirmation over a purpose, a subject, and an expiry that
  `create_topic`, `edit_topic`, and `create_inspection` share), `updatesTool.ts` (`read_updates`, the one reader of the
  updates list), `topic/updatesRoute.ts` (`GET /api/updates/recap` reads the signed-in Home recap without marking
  Findings read. Admins can read today's recap at `GET /api/profiles/:userId/recap`), `topic/updatesRecap.ts`
  (reserves the reader's budget), `topic/recapCache.ts` (keeps successful text and a 60-second marker for misses.
  Only a budget denial can show an older recap. Home rechecks its original Findings first. Lists and admin reads
  never show dated text), `topicContextTool.ts`
  (`read_topic_context`), `topicContextResults.ts` (the Findings and excerpts it returns), `uiResources.ts` (the MCP
  Apps view resources, each html written from the bundle `build:ui` makes in `apps/web/dist/mcp-views`, with the
  dashboard MCP view's own script and the script every other MCP view shares, every stored bundle's version read back
  from object storage, and the `_meta` a tool names its MCP view with), `mcpViewData.ts` (what a tool result gives its
  MCP view in `_meta`: the caller, the podcast episodes with play tokens and, while `MCP_VIEW_FILM_PLAYBACK` is on,
  their films' video and captions urls, the findings MCP view's topic and findings, the updates list's Topics, the Scan
  status, the Dashboard read, the podcast episodes of a profile's and a team's cards, and the caller's private
  annotations), `noteMcpViewData.ts` (the note MCP view's page of notes and its opened note), `topicsMcpViewData.ts`
  (the topics MCP view's section cards or similar topics), `toolCaller.ts` (the tool caller: the visitor or user an
  access token resolves to, verified in-process against the auth server's signing keys), `oauthClientNames.ts` (the
  registered name of each MCP client, which the tool caller, the consent page's route, and the app connection report
  read. That route, `GET /api/mcp/clients/:clientId` in `server.ts`, also returns the host of the authorize request's
  redirect address if `toUnknownRedirectHost` in `@carlnotes/contracts/aiAgentIdentity` does not know it, which the
  consent page shows as its one warning line), `findingResults.ts` (what the finding tools return for a visitor or a
  user), `results.ts` (what the results of every tool share, such as the pages under a client's result limit), and
  `topicResults.ts` (what `list_topics` returns).
  `mcp.smoke.ts` runs the sections in `mcpSmokeSections.ts` and the oauth flow in `mcpOAuthSmokeSections.ts` over the
  fixtures in `mcpSmokeFixtures.ts` (with both routes' paths and a connected client each section shares), and stops the
  first scan of the topic it creates through `topic/firstScanSmoke.ts`. `mcpContractTestFixtures.ts` holds the tool
  title, annotation, and phrase matrix shared by unit and smoke checks. `mcpDirectorySmokeFixtures.ts` seeds isolated
  private access, large feed, and search rows. `mcpDirectorySmokeSections.ts` checks both transports' Origin and
  identity cases, including a former follower losing private Topic access; `mcpResultSmokeSections.ts` checks complete
  cursor traversal and measures text, structured results, and MCP view metadata separately, and
  `mcpTopicToolSmokeSections.ts` checks `send_finding_feedback`, `read_updates`, `read_topic_context`, and the Scan
  tools on both routes. `mcpTopicWriteSmokeSections.ts` checks the owner's `set_topic_image` and `add_topic_attachment`
  on both routes. `mcpNoteSmokeSections.ts` creates, reads, saves, and deletes the owner's note on both routes, with a
  stale version, a visitor's list, and a long note read cut inside the result bounds. `mcpTeamSmokeSections.ts` seeds
  the owner's team, a second team, and a friend, and checks the chat post, the team list and page, the ask to join, a
  username invite, and a missing invite's answer, with the bound route reaching no team. `mcpAccountSmokeSections.ts`
  seeds a stranger with a public and a private topic and checks the owner's own profile, the stranger's with its public
  topic alone, the activity, and the account, with the bound route reading no profile. `mcpReportSmokeSections.ts`
  reports a finding to Resend's test inbox and finds it in the admin console's open reports, blocks and unblocks a
  person, and posts and deletes a hot take, with the bound route reporting and blocking nothing.
  `mcpTopicPostSmokeSections.ts` seeds a published Topic Post and a draft and checks `read_news`, `read_topic_posts`,
  and `read_topic_post` for a visitor and a user on both routes. The OAuth smoke verifies discovery, refresh,
  revocation, and already-issued JWT behavior. All fixture rows are removed in `finally`. Run `bun run smoke:mcp` before
  handing off an MCP change. Its deterministic Origin and tool-contract assertions also run in `bun run check`.
  `toolTestFixtures.ts` holds the registered tools and the callers the tool tests share.
- `home/` — the home page's payload: `homeRoute.ts` (`GET /api/home`, the home topics, films, podcast episodes, and
  Topic Posts and the first page of a user's topics as cards, `GET /api/home/your-topics`, each later page of six, and
  the later pages of the week's new films, podcast episodes, and Topic Posts), `homeCardIds.ts` (the featured topics,
  films, podcast episodes, and Topic Posts first, then the trending topics, the most listened films and podcast
  episodes, and the newest Topic Posts, one film, one podcast episode, and one Topic Post per topic, and the films,
  podcast episodes, and Topic Posts of public shown topics published in the last seven days, newest first and featured
  or not, in one cached read every replica shares for a minute. The route reads the cards of both Topic Post lists at
  once), and `topicCards.ts` (the card shapes, and `loadHomeCards`, which reads every card the home shows with one read
  of each kind's rows, one reactions read, one owners read, and one chapter count and films read). An admin block takes
  its user's topics, their podcast episodes and films, and the Topic Posts on those topics or by that user out of every
  list. `isHomeFeaturedOnly` in the spend control settings leaves every list its featured rows alone. Both are read with
  the cached ids, so the home follows them within a minute. A Topic Post's publish on a public topic and a published
  post's delete call `clearHomeCaches` and purge the author's profile. `topic/serveImageFile.ts` streams one image file
  with the visibility gate and the cache headers. A non-public file goes to a session `topic:view` grants or to a
  request signed for its path. `signedImagePaths.ts` signs a path with an expiry under the auth secret, by purpose, and
  finds the subject each gated image path names. An MCP view's frame sends no cookie, so the MCP server's
  `trackToolCalls` passes each tool result through `mcp/viewableImageSignatures.ts`, which signs only the paths of
  non-public topics the caller may view now. `topic/topicImagesRoute.ts` serves a topic image's files (public
  ones immutable at the edge under `topic-image:<topicId>`, private ones behind `topic:view`), the editor's Regenerate
  within `imageRegenerationLimit`, the render an editor polls, and the upload. `topic/imageEdits.ts` holds what the
  image routes share: the upload's body limit and checks over an image's bytes, the image prompt's moderation, and the
  editor's regeneration quota. `topic/topicImageEdits.ts` holds a topic image's edits that the route and
  `set_topic_image` share: the editor check, the regenerate, the replacement from an image's bytes, and
  `setTopicImageFromUrl`, which fetches a public image url through `fetchLinkPreviewImage` and the upload's checks. An
  upload whose image moderation could not run goes through `publishOrSaveUncheckedImage` in
  `@carlnotes/pipeline/uncheckedImages`, in the topic, podcast episode, film, and Topic Post upload routes alike: shown
  to its uploader alone on an invite or public Topic, published at once on a private one. The upload still responds as a
  success in its released shape, with `isImageUnchecked` if it is shown to its uploader alone. Each file route serves
  its subject's current image, or an unchecked image's hash to its uploader alone, through
  `serveCurrentOrUncheckedImageFile` in `topic/serveImageFile.ts`, with the headers of a file that never reaches the
  edge, and a Regenerate drops the unchecked image. `podcast/podcastEpisodeImagesRoute.ts` serves a podcast episode's
  own image files, gated by its topic's visibility, and its editor's Regenerate and upload.
  `podcast/topicVideoImagesRoute.ts` does the same for a film's own image: the poster at
  `/api/topic-podcast-episode-video-images/:podcastEpisodeId/:hash/poster.jpg`, a chapter's generated image at
  `/api/topic-podcast-episode-video-images/:podcastEpisodeId/chapters/:position/image.jpg`, behind the same gate and not
  found for a chapter with none or a podcast episode with no ready film, and `POST
  /api/episodes/:id/video/image/regenerate` and `POST /api/episodes/:id/video/image` for an editor of a podcast episode
  with a ready film, the regeneration within the same `imageRegenerationLimit` and the upload cropped to 16:9.
  `podcast/podcastEpisodeEditor.ts` loads a podcast episode for a signed-in user with `topic:edit` on its topic, for the
  image routes and `PATCH /api/episodes/:id`, the title and description save. `podcast/podcastEpisodeHomeOrder.ts` is
  `PATCH /api/podcast-episodes/:id/home-order` with the topic rules, the featured podcast episodes a podcast episode
  page's rank dialog lists, and the purge of the home on every change. `topicPost/topicPostHomeOrder.ts` is `PATCH
  /api/topic-posts/:id/home-order` for a published Topic Post of a public shown topic, and `GET /api/home/topic-posts`,
  the featured Topic Posts and the newest ones an admin may feature, which the home page's rank dialog lists, both admin
  only. `podcast/topicVideoHomeOrder.ts` is `PATCH /api/podcast-episodes/:id/video/home-order`, the same as the podcast
  episode's for a ready film, with the `episode_video_home_order_change` event. Every home-order route writes through
  `@carlnotes/db/homeOrder`, each gated by `toAllowedUserId` for `admin:setHomeOrder`, and `topic/homeOrder.ts` owns
  `writeHomeOrder`, the podcast episode, film, and Topic Post write where position 0 always
  clears, and `clearHomeCaches`, the home card ids cache delete and home purge they share. A topic that leaves the
  public set takes its podcast episodes, their films, and its Topic Posts off the home through
  `@carlnotes/db/topicFeaturedOrders`. A topic's write for the position it
  already holds changes nothing, so the Rank dialog's Save of an unchanged order keeps the featured items of each
  topic's podcast episodes and films. `report/removeReportedSubject.ts` draws a reported topic image again through an
  `admin` render instead of deleting it.
- `podcast/` — a Topic's podcast episodes: `podcastEpisodes.ts` (the routes for a season's episodes, an episode page,
  the next unplayed episode, one episode with its files and its preview card, a listener's progress, a chapter's rating,
  the podcast switch, and removing an episode), `podcastEpisodeListens.ts` (saving a listener's progress, with a
  playback start counted among the listeners, and finding their next unplayed podcast episode), `podcastEpisodeRows.ts`
  (the episode row reads, the episode view rules in SQL, and the subscription activation gate that limit each read to
  what the user may listen to), `podcastEpisodePageRow.ts` (page and head fields), `podcastFeedBatches.ts` (audio and film feed pages), `helpers.ts` (the page reads over them: the topic page's podcast and a season's
  episodes), `podcastEpisodePage.ts` (a podcast episode page), `podcastEpisodeShapes.ts` (an episode as the player shows
  it, with its chapters, and as a table row shows it, with its chapter count. `loadTopicVideos` reads the ready and the
  rendering film rows of a list of podcast episodes in one query, so a podcast episode has its `video` for a ready film
  and `isVideoRendering` while its film renders, and a failed film has neither. `loadInspectionModulePaths` reads the
  workspaces that each inspection podcast episode's Inspection read as `inspectionModulePaths`),
  `latestPodcastEpisodes.ts` (each
  topic's latest of either: the home feed reads full episodes, and every table row and its play button read summaries),
  `podcastSeo.ts` (the public episodes that the sitemap and llms.txt list, and the PodcastSeries and PodcastEpisode
  structured data that `seo.ts` and `share/pageHead.ts` read), `podcastEpisodeFiles.ts` (the audio, film, captions,
  chapters, and transcript responses, and the play request that the audio and film routes share), `podcastFeedTokens.ts`
  (a listener's feed token, and building, caching, and responding with a podcast feed or film feed, or a 304 for a
  current copy), `podcastFeeds.ts` (a listener's feed urls and their reset, an episode's audio and film files at paths
  after a feed token, and the covers), `topicVideos.ts` (a ready film's files), `topicVideoRoutes.ts` (the film and
  captions urls, and the rebuild that starts for a film drawn from an image that it no longer shows),
  `relatedPodcastEpisodes.ts` (the rows of an episode page's Other episodes and Similar podcasts tables: the topic's
  other published episodes that the user may listen to, and the most related published episodes of other topics. The
  public shown topics' episodes rank through the index of the episode vectors saved as public and shown, cached in
  Redis. A user's own, the episodes they may listen to through their account, are scored for them without an index on
  every load. Both merge by score, and every read checks each episode again), `podcastEpisodeSearch.ts` (the site
  search's episode reader: title and description matches through trigram indexes, then for a query of three characters
  or more the nearest by meaning over the episode vectors, under the episode view rules. The query's vector is kept in
  Redis for an hour by its lowercased words, as base64 of 32-bit floats, and billed to the user's key or the public key.
  A caller's embeddings, a signed-in user's included, are limited to 20 a minute by the user or the address, and a page
  render's own search is not counted. The embedding has a two-second limit and no retry, and a search that may not embed
  or runs out of time returns its text matches), and `playTokens.ts` (the play token an MCP view's audio url includes,
  which the audio route reads in place of a session). `share/podcastFeed.ts` builds the feed. The cover route serves a
  stored cover, and draws one that is not stored yet through `toCachedPodcastCoverJpeg` in
  `@carlnotes/pipeline/podcastCover`, where the cover modules live, and `share/podcastEpisodeImage.ts` draws a podcast
  episode page's link-preview card: the podcast episode's image, or its topic's, across the top with the title and
  details under it, the way `share/topicImage.ts` draws a topic's. Every card and cover draws through
  `@carlnotes/pipeline/cardElementPng`, which holds the fonts. `documents.ts` serves a public Topic's feed at
  `/topics/:id/podcast.xml` and a listener's own at `/podcast-feeds/:token.xml`, and the film feeds beside them at
  `/topics/:id/podcast-video.xml` and `/podcast-video-feeds/:token.xml`, which share the listener's one feed token.
- `tool/` — the Topic Tools, each with its own gate check: `topicTools.ts` (the prompt and field updates),
  `topicEditSaves.ts` (a topic edit's saves in order through the Topic Tools, which the chat applies an agreed proposal
  with and `edit_topic` its edit),
  `topicSourceEdits.ts` (a single transaction for the Source changes in one edit),
  `topicSourceTools.ts` (adding and removing a source, and what one more costs; removing keeps the topic's web search,
  which only the editor turns off, and its last source), and `topicDraftTools.ts` (creating a topic from a draft and
  suggesting its sources). The chat adapters are `chatTools.ts` (the preview tools a chat binds on a topic, the saves
  the server applies once the user's next message agrees, and the wording every adapter and the topic chat tools eval
  share) and `newTopicChatTools.ts` (the new-topic chat's draft tools). The mcp adapter is in `mcp/tools.ts` and
  `mcp/topicEditTools.ts`.
  `topicTools.smoke.ts` runs `topicUpdateSmokeSections.ts`, `topicSourceSmokeSections.ts`, and
  `topicDraftSmokeSections.ts` over `topicToolsSmokeFixtures.ts`, and stops the first scan of the topic it creates
  through `topic/firstScanSmoke.ts`.
- [Reading and chat routes](reading-and-chat-routes.md) maps Topic saves, Findings, counts, Scan recaps, Feeds, chat
  rooms, private chat and voice, Team access, search, and Topic Drafts to their handlers. A save refreshes what it left
  stale, the Topic vectors and IndexNow among them, through `@carlnotes/pipeline/topicIndexing`'s `refreshChangedTopic`.
  `chat/publicTopicSpeechRoute.ts` serves public Topic speech to visitors through `POST /api/chat/public-topic-speech`.
  `chat/publicTopicSpeech.ts` verifies a published passage against the public Topic on every request.
  Only newly generated speech uses the platform budget. Redis shares successful audio for an hour.

- `botAnalytics.ts` — the middleware that reports what a known crawler, unfurler, podcast app, or feed reader fetched,
  keyed to the bot's name, from the token list in `@carlnotes/contracts/userAgent`. A route that loaded a topic sets
  `analyticsTopic`, and a public topic's id is sent with the event.
- `cursors.ts` — the base64url json cursor a paged read returns and a later page passes back: the news read's window
  cursor and the news tool's page cursor are written and read through it.
- `rateLimit.ts` — the rate limits: the general limit of 1,800 requests a minute, which `api.ts` mounts after the
  session lookup over every api route but the exempt paths (`/api/auth/*`, `/api/webhooks/*`, the podcast feeds and
  covers, and `/api/unsubscribe` on any method, and on a read a Topic's podcast feed, a podcast episode's files, a Topic
  Post Discussion's audio, and the `preview.png` share cards); the topic feed, link preview, and Dashboard read limits,
  120 each, under it; these four set no rate limit header, and their 429 sends `Retry-After` and `Cache-Control:
  private, no-cache`; the tool caller limit, shared by the chat turn routes, the transcription route, and the source
  suggestions, keyed by the user or by the client address; the mcp limits, which `index.ts` mounts after the body
  limit, keyed the same way: 30 a minute for a request that holds a `tools/call` message, in a bucket apart from the
  chat turns, and 600 a minute for the protocol messages (`initialize`, the notifications, `tools/list`,
  `resources/list`, and `resources/read`); the search limit on the search bar's three routes; the speech limit on the
  spoken parts of a reply, in its own rate limit window; the spoken events limit, in its own rate limit window; the
  social read limit on the paged reads of reactions and comments, on the mention suggestions, and on a topic's related
  topics, keyed by the user or by the client address; and the note body save, app signup challenge and gate, push
  device, and store billing limits. The limits over the reads a page render calls, which are the general, topic feed,
  link preview, Dashboard read, search, and social read limits, skip a request with no user and no external address,
  such as a page render's own call to the api over loopback or the private network, which forwards no client header.
  Every other limit keyed by the user or the address counts such a request in one shared bucket. `trustedProxies.ts`
  resolves the client address: `cf-connecting-ip` if a Cloudflare hop reported it, which is also how a request from a
  Cloudflare Worker reads as the Worker's address, and otherwise the rightmost `x-forwarded-for` entry outside the
  Cloudflare ranges that `TRUSTED_PROXIES` lists. It logs the warning once if the setting is unset or misses a hop.
  `toAuthRequest` writes that address into `x-carlnotes-client-address`, dropping any copy the client sent, before
  `api.ts` and `index.ts` call Better Auth, and Better Auth reads that header alone, so its own limiter and the api's
  name the same client. `requestPlace.ts` reads a view's or a play's place from Cloudflare's location headers only if a
  Cloudflare hop reported the client, and no address is stored. Each rate limit window is counted in Redis through
  `@carlnotes/db/redisRateLimits`, so every replica shares the count. While Redis is unreachable the counter counts in
  this replica's memory, so a caller stays bounded per replica. `rateLimit.test.ts` tests the limiter keys, the store,
  and the limiters, `mcpRateLimit.test.ts` the mcp limits, and `trustedProxies.test.ts` the client address behind
  Cloudflare, sharing `rateLimitTestFixtures.ts`.
- `pageRenderRateLimit.ts` — the page render limit on a visitor's page renders, 120 a minute, which `index.ts` mounts
  ahead of the blog, release, and ui page renders, keyed by address and skipped for an untrusted address or a valid
  session. A missing, malformed, expired, or forged session cookie is counted like a visitor's, so the edge bypass on
  any session cookie is safe. The topic widget's route mounts `topicWidgetRateLimiter`, the same count with no session
  skip, because the widget renders as a visitor for every request. `pageRenderRateLimit.test.ts` tests each case.
- `signedInRequest.ts` — `isSignedInRequest`, whether a request's session cookie names a valid session, read once per
  request through Better Auth's session lookup without refreshing the session, within one second. A failed or slow
  lookup is reported by its error's name and counts as a visitor's. The page render limit and the visitor render limit
  in `uiServer.ts` both read it.
- `avatars.ts` — the user and team avatar uploads, the published avatar, `toTeamIdentity` for a topic's team as a
  reader may see it, and `avatarsRoute.ts` their routes, with
  `POST /api/avatars/decode-failures`, which reports a chosen avatar file that could not be decoded, by its content
  type and byte size, the first five a user sends in a day. An upload is checked and stored through
  `toStoredAvatar` in `@carlnotes/pipeline/avatarImages`: past 4,096 pixels a side it is rejected before it is
  decoded, and the stored file is the server's own re-encode within 512 pixels. An upload whose image moderation
  could not run is saved as unchecked through `saveUncheckedAvatar` or `saveUncheckedTeamAvatar` in
  `@carlnotes/db/avatars`: the published avatar stays, the upload responds `{ ok: true, isImageUnchecked: true }`, and
  the route serves the unchecked avatar to its uploader's session alone with `private, no-store`. The session returns
  `uncheckedAvatarKey`, which names the unchecked avatar to its user alone. A provider photo's redirect has the user's
  avatar tag, so a reset purges it from the edge.
  `share/previewImage.ts` resizes every avatar through `toCardAvatarPng` before a card inlines it. A request that
  names `unchecked=1`, which the mobile app's image elements send with the session cookie, gets the file at exactly the
  version it names: the unchecked avatar for its uploader's session, or the published upload once the unchecked avatar
  is published.
  Anything else is a 404 with `private, no-store`, never another version and never a provider photo's redirect.
  `avatarTestFixtures.ts` holds what the avatar tests and the unchecked avatar tests share.
- `uncheckedImageOverlays.ts` — the uploader's view of an unchecked image on a subject's own page read.
  `overlayUncheckedTopicImage`, `overlayUncheckedPodcastEpisodePageImages`, `overlayUncheckedPodcastEpisodeImages`,
  `overlayUncheckedTopicPostImage`, and `overlayUncheckedTeamAvatar` run in the route after its loader, for a signed-in
  user who may edit, with one `unchecked_images` read, and mark each unchecked url with `unchecked=1`. The loaders,
  which the MCP tools call, return the published image. `uncheckedImageOverlayTestFixtures.ts` holds what the overlay
  tests share.
- `edgeCache.ts` — what the edge may cache: a signed-out page, a permanent redirect from a page path, the blog and
  release pages, and the signed-out feed for a minute under the `rendered` tag, a versioned avatar or card for a year in
  the browser and a day at the edge, a public topic's counts for 30 seconds at the edge through `setCountsCacheHeaders`,
  a visitor's topic page poll and a public status read for three seconds through `setPollCacheHeaders` once
  `PAGE_READS_EDGE_CACHED` is on,
  and a public Dashboard's snapshot for a day under `dashboard:<kind>:<subjectId>` through `setDashboardCacheHeaders`,
  which a team update, a team delete, an account close, and the snapshot build purge. `setStaticFileCacheControl` caches
  a file of the docs site or the component browser for a year if its name holds a content hash, and has the browser
  revalidate every other file. A user avatar response is tagged `user-avatar:<userId>`, a team avatar response
  `team-avatar:<teamId>`, and a topic's image files `topic-image:<topicId>`. The purge by tag is
  `packages/server/edgePurge.ts`, which the worker sends too. A purge that Cloudflare rejects with a 429 waits its
  `Retry-After`, at most a minute, and is sent once more. A purge on a request's path goes through
  `purgeEdgeCacheTagsWithDeferredRetry`, which returns after the first attempt and sends that retry in the background,
  and the drain and the worker's shutdown wait for those retries. An account close waits out each rate limit, so its
  groups of tags never arrive together. A failed purge is reported under the one message
  `EDGE_PURGE_FAILED_MESSAGE` with its tags and its reason in the extra, so repeated failures count as one report.
  `edgeCache.purge.ts` (`bun run edge:purge`) is the deploy job that clears the `rendered` tag right after the app
  deploys. `bun run check:edge` (`scripts/check-edge-cache.ts`, its rules in `scripts/edgeCacheCheck.ts`) reads after
  a release whether each shared path is stored at the edge.
- `admin.ts` — the admin writes (a user's role and budget override, an admin plan change through `POST
  /admin/users/:id/plan` over `@carlnotes/pipeline/adminPlanChanges`, with a 409 for a user billed on the web or through
  a store, a platform's minimum app version, the spend control settings through `POST /admin/spend-control-settings`,
  and the Fix Prompt model recommendations through `/admin/fix-prompt-model-recommendations` over
  `fixPromptModelRecommendations.ts`, which lists, adds, saves, and deletes a row, refuses a kind, case, fix effort, and
  position another row holds, and drops the cached lines on each write). `adminConsoleRoute.ts` handles the console and
  inspection reads. `pendingResponse.ts` is the 202 that a polled request returns while its work runs. `adminConsole.ts`
  loads users, teams and totals. `userAndTeamTotals.ts` holds the grouped queries of
  users' and teams' counts and spend. Storage totals and sorting use `user_storage_totals`, refreshed for
  changed owners through `@carlnotes/db/userStorage.ts`. The page's rows use the scoped live count. The cost sort and the cost total read the recorded spend, and a row's cost cell reads the proxy, in one
  request for the page. Each has its own test file, and the access rows the admin gate reads come from `toAdminGateRows`
  and `toAccessRows` in `@carlnotes/db/connectionPoolStub`. `adminTopicSubscribers.ts` pages and sorts the subscriber
  table by offset, counts the emails of the page's subscribers alone unless an email column sorts it, and reads the
  full-list totals in one aggregate with the default order's first page. `adminConsoleRoute.ts` pages an admin's user
  search by id. `toSqliteRows` in `@carlnotes/db/connectionPoolStub` runs stubbed queries on in-memory SQLite for
  tests, and `topic/homeOrderTestDatabase.ts` builds the home order tests' table. Other modules include
  `spendControlSettings.ts` (the console's `dailySpendCutoffs` field read straight from the database: the day's
  free-plan spend, the worst case monthly spend from `loadWorstCaseMonthlySpend`, each cutoff and whether it is passed,
  the first scan dispatch limit with the waiting scan count from `toWaitingScanFilter`, the signup alert, a film's
  generated image limit, and the four switches: the unverified accounts switch, the pauses on new podcast episodes and
  on new films, and the home that shows featured items only. Its save writes the one `spend_control_settings` row and
  deletes both cached reads, and a field the payload leaves out keeps its stored value), `report/adminReports.ts` (one
  page of the open content reports in the table's order, which `report/openReportRows.ts` reads, each with its subject's
  avatar or images as they stand, and resolving one), and `adminInspectionWeeks.ts` (the console's `inspectionWeeks`
  field for the Inspections section: each inspection kind's UTC week of the latest 12, from Monday 00:00 UTC, with the
  Inspections started, their cost, and two shares of the findings first reported that week, which read each finding's
  current status: the share dismissed as a false positive, and the share an Inspection now has as fixed).
  `adminInspections.ts` lists the Inspections behind one row of that section and reads one Inspection's repository
  details. The admin-only `/admin/inspections` read lists each start and cost for a week, 100 to a page. Private
  repository titles require an active grant and the admin’s own or team access. The response omits raw Topic IDs.
  `/admin/inspection-calls` filters the model calls by inspection before pagination. `/admin/inspections/:id/context`
  checks Topic access before reading pinned repository metadata. `emergencySwitches.test.ts` reads every switch with
  nothing set and checks that each pause is named in one module.
- The daily spend cutoffs in topic creation and the manual scan route: `topic/saveHelpers.ts` leaves a new Topic's
  first Scan running and undispatched for the sweep if `isFirstScanWaiting` says it waits, and starts the url Source
  screens without the wait. `runManualScan` in `topic/scans.ts` returns running while the Topic's first Scan waits, and
  past the scheduled scans cutoff opens a free user's manual row without a workflow and returns started. Both read
  `@carlnotes/db/dailySpendCutoffs`, and a paid user's request reads nothing new.
- The settings that code fixes: `topic/fixedTopicSettings.ts` returns the refusal of an edit that changes one. Each
  kind's definition in `@carlnotes/contracts/topicKinds` names those settings and holds the words. An Inspection fixes
  its prompt, frequency, max results, Sources, and podcast switches, and Open Source Releases its visibility, frequency,
  max results, and Source. The edit form's save, the chat's and the Team chat's edits, `edit_topic`, the schedule
  card, and Personal sources ask it after the permission check. A refused edit writes nothing and answers 409 with the
  words. `topic/inspectionTopicEdits.ts` holds what only an Inspection refuses: its visibility while its repository is
  paused, a public Security Topic, and a manual Scan, which `runManualScan` refuses after the gate for the route and
  MCP `start_scan`. `inspection/restrictedInspection.ts` says whether a Topic is an Inspection that isn't public.
- `report/` — content reports: `report/flagContent.ts` (the `POST /api/flag-content` route, and `flagContent`, which
  it and `report_content` call: the daily limit in Redis, the stored report, the email to `SUPPORT_EMAIL` with the admin
  console link, sent after the response, and the report's events), `report/reportSubjects.ts` (what a
  report names, a Topic, profile, Team, chat room message, note, or note comment, each resolved under the same read rule
  that lets the reporter see it), `report/socialReportSubjects.ts` (the same for a Finding, a Podcast Episode, and a
  comment), `report/reports.ts` (writing a report), and `report/removeReportedSubject.ts` (what resolving does to a
  subject: Remove and Block delete the content through its own delete path, and Remove alone resets a reported
  profile's or team's avatar through `replaceAvatar` and `replaceTeamAvatar` with one purge of its `user-avatar:` or
  `team-avatar:` tag, and draws a reported podcast episode's image and its film's uploaded image again through
  `@carlnotes/pipeline/topicImages/removedImageUploads`. An image drawn again also drops an unchecked upload for it).
  The filter that hides a reported subject from its reporter in the room, comment, and note reads is
  `toUnreportedFilter` in `@carlnotes/db/contentFilters`. `report/adminReportTestFixtures.ts` holds the open report
  row and the resolve that the admin report tests and the Remove tests share.
- `moderation.ts` — the check every text and image other users see goes through before it is stored:
  `toObjectionableCategory` classifies a text and `toObjectionableImageCategory` an image through
  `@carlnotes/models/moderation`, and each returns the category it violates or null. The strict image check that fails
  closed, `toStrictImageModeration`, is in `@carlnotes/pipeline/strictImageModeration`. The image check also returns
  unreadable if the endpoint rejects the image itself, and unchecked if its classification failed, with a report that
  names the subject and never the image. An unchecked avatar, and an unchecked image on an invite or public Topic, is
  shown to its uploader alone. On a private Topic it is published and the sweep checks it again, and a chat room image
  posts as before. A failed text classification fails open with the same kind of report, and a skipped check, with no
  key set, passes and is not reported. `toObjectionableContentResponse` is the 422 the clients turn into Carl's
  rejection. The room post, note create, rename, and body save, comment post, username save, team create and update, and
  `topic/createTopic.ts` and `topic/updateTopic.ts` for an invite or public Topic's name, prompt, and tags all check
  text. The room post's shared images and the user and team avatar uploads check images. `updateTopic` in
  `topic/updateTopic.ts` and `updateTopicFields` in `tool/topicTools.ts` call `unpublishTopicUncheckedImages` before
  they write a Topic's visibility, so a change is never blocked by an image, and a Regenerate drops an unpublished
  unchecked image.
- `termsAcceptance.ts` — the Terms acceptance gate and route: `toTermsOutdatedResponse` is the 403 a user-content
  write gets while the session's accepted version is older than `TERMS_VERSION`, `isSessionTermsCurrent` is the same
  check as a boolean for a module the route calls, `hasAcceptedCurrentTerms` reads the
  row for a write with no session, and `POST /api/users/me/terms-acceptance` records the published version and
  refreshes the user's sessions. Better Auth's user-create hook in `auth.ts` records the version on every sign-up path.
- `userBlocks.ts` — one user blocking another: the block, unblock, and list routes' functions. `saveUserBlock` rejects
  blocking oneself and an unknown user itself, so the route, a report's block, and `block_user` share the checks.
  `toNotUserBlockedAuthorFilter` in `@carlnotes/db/contentFilters` keeps a blocked user's rows out of the blocker's
  reads. `chat/roomVisibility.ts` applies the report and block filters to a room's loaded messages for one member, after
  the shared load. `loadAdminTopicSubscribers` lists a topic's subscribers by `isActiveNonOwnerTopicSubscription`, the
  rule `topic/subscriberCounts.ts` counts with.
- `pushDevices.ts` — the push routes, behind `pushDeviceRateLimiter`. `POST /api/push-devices` binds a phone's Expo
  push token, at most 256 characters, to the caller's session, taking the row over from any other account or session,
  removes the session's previous token after a rotation, keeps the account's ten phones seen most recently, and turns
  on each push preference the user never chose (`users.is_topic_push_enabled` and
  `users.is_chat_mention_push_enabled`, null until the first grant), rewriting the sessions that return them.
  `DELETE /api/push-devices` removes a token only for the caller's own session. `POST /api/users/me/push-preferences`
  saves one kind on or off. Ending the session or closing the account deletes the phone's row by cascade, which
  `auth.test.ts` keeps true by pinning `preserveSessionInDatabase` unset. The session middleware in `api.ts` sets the
  session's id beside the user, read through `currentSessionId`. A room post whose `saveChatMentions` wrote rows starts
  the message's push workflow through `startChatMentionPushWorkflow` without awaiting it, and a failed start is
  reported under the `push` stage.
- `activity.ts` — the activity page and its routes, over `activityTopics.ts` (each topic's counts, chat mentions, and
  latest podcast episode), `adminTopicColumns.ts` (the complete owner table totals and sort order), `activityScans.ts` (a topic's month scan totals and pages), `activitySubscriptions.ts` (the
  followed topics), and `activitySentInvites.ts` (the sent topic invites). The page holds the first rows of each list
  with its counts, and `GET /api/activity/subscriptions`, `/api/activity/invites`, and `/api/activity/topics/:id/scans`
  read a later page or another order. `topic/ownerAndTeamColumns.ts` holds the owner and team columns of the topic rows,
  and `tableSorts.ts` the sort order that the server-sorted tables share. `loadActivity` is exported for
  `read_activity`, and `loadProfile` in `profiles.ts` for `read_profile`.
- `invite/emails.ts` — the invitation emails for both targets, each its own `sendAccountEmail`, with a topic
  invitation's send recorded once Resend accepts it.
- `invite/invites.ts` — the invite links, the topic or team a token opens, and the link routes. A topic's link shared
  from a Topic Post names the post in `invites.topic_post_id`, a published post of that topic, apart from the topic's
  own link;
  `invite/inviteAcceptance.ts` — accepting an invite: the token acceptance, the topic and team acceptances, the
  spent use, and the published Topic Post a topic invite names, which the `joined` response returns for the client to
  open, with the invitation match by account or verified address in `@carlnotes/db/inviteFilters`.
  `invites.smoke.ts` runs
  `inviteLinkSmokeSections.ts` and `userInviteSmokeSections.ts` over
  `inviteSmokeFixtures.ts`, and `team/teams.smoke.ts` runs `teamMembershipSmokeSections.ts`,
  `teamTopicSmokeSections.ts`, and `teamPageSmokeSections.ts` over `teamSmokeFixtures.ts`.
  `podcast/podcastEpisodes.smoke.ts` runs `podcastEpisodeSmokeSections.ts`, `podcastFeedSmokeSections.ts`,
  `podcastEpisodePageSmokeSections.ts`, and `relatedSmokeSections.ts` over `podcastEpisodeSmokeFixtures.ts`, and the
  related section seeds its own topics, episodes, vectors, subscriber, and team through `relatedSmokeFixtures.ts`.
- `topicTransfer/` — the transfer of Inspections to another account. `topicTransferRoute.ts` holds the sender's routes,
  which ask `topic:transfer` of an admin who owns the Topic, over `transferOffers.ts`: what they can offer, making an
  offer and withdrawing it. `transferPageRoute.ts` holds the routes of the offer's page at the invite's address.
  `transferPage.ts` loads only what the reader may see, `transferEstimates.ts` prices the next Inspection for the named
  person, and `acceptTransferOffer.ts` changes the owner in one transaction through the pipeline's
  `transferInspections.ts`. `topicReaders.ts` decides who still opens the Topic, and `finishTransfer.ts` sends the event
  and the email and clears the pages after the commit. `offeredRepositoryAccess.ts` asks GitHub who can see the
  repository. `transferPreview.ts` is the fixed head and card of every offer's link, and `transferNotices.ts` the offers
  on a person's Activity, which `/badges` returns. `transferOfferRows.ts` reads and ends an offer's rows by its token.
  No route takes an agent's key. `apiReadTestFixtures.ts` reads every GET route, public document and reading MCP tool as
  one person, and `transferPrivacy.integration.test.ts` and `formerReaderAccess.integration.test.ts` look for a finding
  or a private name in all of it. A new route joins both tests by itself. A new write that changes who can open a Topic
  locks the Topic before its first write with `lockTopicWithSameOwner` or `lockTopics`, and a Team's Topics with
  `lockTeam` from `team/members.ts`. It joins `writesDuringTakeovers.integration.test.ts`.
- `unsubscribe.ts` — the topic-scan email's unsubscribe link, over the signed tokens in
  `@carlnotes/emails/unsubscribe`, with its routes in `unsubscribeRoute.ts`: `GET /api/unsubscribe` opens a page with
  one button and changes nothing, and `POST /api/unsubscribe` performs the unsubscribe for the button and for a
  provider's RFC 8058 one-click, reporting
  which with the request's device properties.
- `auth.ts` creates each new user's LiteLLM key in the user create hook. If the LiteLLM proxy fails or times out, the
  hook reports the failure, and the user is created without a key. The user's first model call creates the key.
  `authEmails.ts` sends the emails Better Auth asks for through `sendAccountEmail`, and each mail hook in `auth.ts`
  starts its send through `sendAuthEmailInBackground`, which logs and reports a send that throws, and responds at
  once, so a slow or down Resend never holds a signup or a reset request. `/oauth2/register` is limited to 600
  registrations an hour per
  address. `auth.ts` composes the MCP OAuth server from the `mcp`, `jwt`, and `cimd` plugins and exports
  `MCP_RESOURCE_URL`, the `/mcp` url every MCP access token is bound to. `authHooks.ts` holds the request hooks
  `auth.ts` passes Better Auth, the breach check and the canonical address before a credential request and the sign-in
  and app connection reports after one, with the Google and GitHub profile mappers. It also counts a change of email
  per user, five a UTC day, and rejects the next with a 429 before any email is sent.
  `appleProvider.ts` holds Sign in with Apple's options. It signs Apple's client secret, an ES256 JWT, from the four
  `APPLE_*` values at runtime and signs a new one every week. Apple stays off if any value is unset or the key will not
  sign. Its profile mapper returns the stored email of the user who holds the Apple account if an ID token has none.
  `auth.ts` trusts Apple's origin for Apple's posted callback alone. `users.ts` starts an account's close: it cancels
  billing and the LiteLLM key, revokes the Apple tokens through `revokeAppleTokens`, reporting a failed revoke without
  stopping the close, marks `closing_at`, deletes the sessions, API keys, OAuth tokens, and podcast feed tokens, starts
  the worker's `closeAccountWorkflow`, and responds 202. Before sign-out it settles solo-led teams 500 at a time,
  promoting successors in stable order and purging each committed page. Large rooms use the same resumable
  attachment drain as a single team delete. One start runs at a time under the account's job lease, and a
  start of an account already closing runs every step again. `auth.ts` rejects a closing account's sign-in and deletes a
  session stored after the close began, and an API key, an MCP bearer token, and the profile and Dashboard reads treat a
  closing account as gone. `users.closeStart.test.ts` tests the start and `users.test.ts` the rest, over the hooks and
  the closing user's rows in `usersTestFixtures.ts`. The topic deletion both a topic's delete and the close run is
  `@carlnotes/pipeline/topicDeletion`.
  `signupGate.ts` holds the single-use token a password signup's gate signs: a five-minute token whose nonce Redis
  records, so one use consumes it and a replay is rejected, and while Redis is down the signature and expiry alone pass.
  The web's gate signs it after the turnstile check, and `setGateCookie` sets it as the cookie the signup route reads.
  `verifyTurnstileToken` gives Cloudflare five seconds, and a check that times out is reported and reads as failed.
  `appSignupGate.ts` holds the mobile app's gate beside it: `POST /api/signup-gate/app-challenge` issues a single-use
  challenge, and `POST /api/signup-gate/app` consumes it, verifies the install's proof for its platform, and sets the
  same cookie. `appAttest.ts` verifies an iOS App Attest attestation by Apple's steps over `cbor2` and `node:crypto`,
  against the app id from `APPLE_TEAM_ID` and the bundle identifier, with the development environment allowed in dev;
  its tests build a certificate chain of their own through `appAttestTestFixtures.ts`.
  `playIntegrity.ts` decodes an Android Play Integrity token through Google's api with the service account in
  `PLAY_INTEGRITY_SERVICE_ACCOUNT_KEY` and checks its verdict. The `development` proof passes in dev alone. Each gate
  route is limited to ten a minute per address, and a rejection is reported as a visitor event with its platform and
  reason. `auth.ts` adds Better Auth's `expo()` plugin first, which reads a request's `expo-origin` header as its
  origin, and `toTrustedOrigins` trusts the app's scheme `carlnotes://` everywhere and `exp://` in dev. `authHooks.ts`
  reports a sign-in and a signup from the app as `mobile`, and a native Apple sign-in by its provider.
  `auth.ts` gives Better Auth the Redis store as its secondary storage and keeps sessions in Postgres too.
  A session is read from Redis first, and from Postgres if Redis has no copy or is down.
  Verification values, such as reset links and OAuth state, are kept in both stores and read the same way.
  The session hooks delete a session's Redis copy if Better Auth deletes the session's row,
  or if the session's daily refresh finds no Postgres row.
  `@carlnotes/db/sessions` writes the keys that Better Auth owns where the app changes a user outside Better Auth's
  routes.
  An account close is rejected while a configured Redis is unreachable.
- Every authority check routes through `authorization.ts` and the role and plan readers in
  `@carlnotes/contracts/enums` (`isAdminRole`, `isLeaderRole`, `isPaidPlan`), with
  `loadMonthlyBudgetCutoffStatus` among the gate's checks, which says whether a cutoff kind is stopped by a spent
  budget, paused, or allowed. A `===` or `!==` on a name ending in role, plan, or tier, or against a role or plan
  literal, is banned across `apps/api` and `apps/web/src` outside the gate (`authorization.test.ts` greps both).
- Request bodies validate with zod payloads from `@carlnotes/contracts/payloads` and
  `@carlnotes/contracts/topicPayloads` via `zValidator`.
- A private or team read the user may not see responds 404, never 403; the invite gate keeps its 403.
- Imports: `@carlnotes/contracts`, `@carlnotes/nightshift`, `@carlnotes/server`, `@carlnotes/db`, `@carlnotes/emails`,
  `@carlnotes/models`, and `@carlnotes/pipeline`, each module by its package path, such as `@carlnotes/models/litellm`,
  `@carlnotes/nightshift/email` for the api's own HTML pages, or `@carlnotes/nightshift/colors` for the share images.
  Never `@carlnotes/worker`, `@carlnotes/web`, or a universal package other than `contracts` and `nightshift`.
- Dev: `bun run dev:api` (doppler, on `PORT`, 3000 by default). Tests: `bun test apps/api`; `*.smoke.ts` run under
  `doppler run`. `testSession.ts` resolves the session lookup as one user or as a visitor, builds a route with one user
  signed in, and builds a json post, and `indexTestFixtures.ts` builds the fake ui bundle and the requests the page
  serving tests send through the composed app; only tests import either. `edgePurgeTestFixtures.ts` turns the edge purge
  on with a fetch spy and reads the tags each purge named, and only tests import it. `analyticsTestFixtures.ts` holds
  the analytics properties that the tests, the topic tools, invite, and podcast feed smoke tests, and the new-topic chat
  eval pass where a request's own would go.

Native request telemetry uses `contracts/clientTelemetry` in `currentUser.ts`, auth event hooks, and
`requestTracing.ts`. Native requests carry descriptive platform/device/app headers; web requests retain user-agent
classification. Sentry request scopes and spans share those dimensions. These headers never participate in
authentication or authorization.

The existing authorized episode audio route additionally serves JSON for `Accept: application/json`: the signed
media URL and its expiry. Both representations and denials are private/no-store and vary by Accept. Legacy GET
redirects and HEAD range metadata remain unchanged, including listen counting only on GET. The JSON path uses
the same access gate; platform players never forward a CarlNotes session header to object storage.

`mcp/topicSuggestions.ts` pages read-only editable Topic suggestions with the shared MCP cursor.
`mcp/topicDraftConfirmations.ts` binds a creation preview to its caller and exact fields.
`topic/topicDraftConfirmationRecords.ts` consumes that confirmation in the Topic creation transaction. Concurrent
retries return the same Topic and first Scan.

`mcp/mcpPersonalSourcesSmokeSections.ts` checks required send targets, read-only routing, cursor traversal, and no
persisted draft or Personal sources work on both MCP routes.

`mcp/mcpInspectionSmokeSections.ts` seeds an inspection Topic of octocat/Hello-World at its one commit and checks the
inspection tools on both MCP routes, `read_fix_prompt` in each format among them.

`personalSources/personalSourcesRoute.ts` serves sender-only current scoring context and Topic-wide newest-first entry
pages, with no-store responses and authority before decryption.

`personalSources/personalSourcesReviewFixture.ts` runs through `seed:personal-sources <existing development account
email>`. It retains synthetic owner-only UI examples without changing the owner’s plan, credentials, or existing Topics;
repeat runs preserve manual edits.

Personal sources exposes sender-scoped entries, context, and Finding annotations through session-only no-store routes.
`emailSetupRoute.ts` returns shared-address guidance; `inboundRoute.ts` accepts only signed shared-address deliveries
from known account senders.

MCP Topic suggestions include every editable destination, with only strong matches checked initially. Name search
filters that list. Current-page search-row metadata uses bounded viewer/podcast reads; podcast play tokens stay in MCP
view-only metadata, including after cursor paging. The MCP picker excludes public discovery; automatic email routing
keeps its minimum filing relevance. `mcp/topicSuggestionsAutocomplete.ts` reads at most five literal editable names plus
one more for the cursor, with the same authority and no model or write.

Accepted MCP sends attach bounded sender-authorized waiting links in MCP view-only metadata. Failure to load display
links preserves the accepted confirmation. Version-twelve UI resources retain unversioned and earlier version aliases
for existing tool registrations.

Personal sources items, private summaries, and annotations have no automatic expiry. Their content remains encrypted
until explicit deletion. Released read contracts retain nullable expiry fields as null. Optional conversation URLs
survive the MCP picker outside matching and open from the shared AI sender label; missing references remain plain
labels.

Topic Posts beyond `topicPost/topicPostsRoute.ts`: `topicPost/topicPostResponse.ts` builds a post's response, which
holds its Topic's image and its newest discussion's time for the post's info popup. `topicPost/topicPostViewerCounts.ts`
counts a view of a Topic Post's page, into its viewer count and the day's daily counts, for a sender who may read the
Topic Post, and reads its viewer count for the page. It also counts a Link Click on a published link Topic Post's
article, through the counts route's same-origin `POST /api/topicPosts/:id/link-click`, which the author alone reads as
Link clicks. `topicPost/linkTopicPostPrivacy.test.ts` checks that no read of a link Topic Post holds a sentence of its
page. `news/newsEventRows.ts` reads a person's own published Topic Posts into the own group of their news, on any Topic
the reader may open, and `news/readTopicUpdates.ts` gives a published Topic Post's row the Topic Post's id and the Topic
Post's own image. `topicPost/topicPostImagesRoute.ts` serves one file of a Topic Post's image at the Topic Post's
current hash to whoever may see its topic, and takes an editor's regenerate and upload, for the Topic Post's author and
whoever holds `topicPost:editImage` on its topic. A regenerate counts against the same monthly quota as a topic image's.
`topicPost/topicPostPageHead.ts` builds a published Topic Post's page head, with the Topic Post's preview card and
`BlogPosting` structured data on a public topic, and `share/pageHead.ts` serves it at `GET /api/topic-posts/:id/head`.
`share/topicPostImage.ts` draws that card, served at `GET /api/topic-posts/:id/preview.png` from
`topicPost/topicPostsRoute.ts`: a public topic's post shows its own image, or its topic's until it is drawn, its title,
its author, and its topic's name, and a private or invite topic's post shows its topic's image and owner with the Topic
Post's title. `share/preview.ts` loads and caches it, and an invite that names a published Topic Post shows the Topic
Post's card and title on the join page. A publish starts `publishTopicPostWorkflow` and an edit of a published Topic
Post starts `summarizeTopicPostWorkflow`, both best effort, each after a link Topic Post's image is set.
`topic/topics.ts` adds a topic's posts to its page, `profiles.ts` a person's published Topic Posts to their profile,
`seo.ts` a public topic's posts to the sitemap, and `home/topicCards.ts` each podcast episode card's reaction count.
`mcp/newsTool.ts` registers `read_news`, and `mcp/topicPostTools.ts` registers `read_topic_posts` and `read_topic_post`.
Each returns fenced json text and structured content, and no tool writes a Topic Post. Each names its MCP view: `news`,
`topic-posts`, and `topic-post`. `mcp/topicPostMcpViewData.ts` builds the two Topic Post views' data, with a play token
for a Topic Post's recording, and `mcpViewData.ts` the news view's. `podcast/playTokens.ts` signs a token for a podcast
episode or a Topic Post, and the recording's audio route accepts it as `?play=`.

`linkTopicPostImage.ts`, `storedLinkPreviews.ts` and `strictImageModeration.ts` are in `@carlnotes/pipeline`, because
the worker's Topic Posts use them too.

The explainer Topic Post, which a Scan publishes on each Skill and on Open Source Releases, shows on
its Topic's page and at its own address alone. The home and its ranks, the news, the site search, profiles, Team pages,
the rank dialogs, and the sitemap leave it out through `isNotExplainerTopicPost`, and its page head is
`noindex, follow`. `topicPost/explainerTopicPost.integration.test.ts` checks each of these lists.

Topic Post body images: `topicPost/topicPostImagesRoute.ts` also takes the author's upload at `POST
/api/topic-posts/:id/body-images` (`TOPIC_POST_BODY_IMAGE_UPLOAD_PATH`, with a body limit of its own at the largest
plan's file size), behind the per-user `topicPostBodyImageRateLimiter`, the plan's file size and count of images, the
decode in `@carlnotes/pipeline/topicPosts/topicPostBodyImageFiles.ts`, and `toStrictImageModeration` in `@carlnotes/pipeline/strictImageModeration.ts`,
which fails closed with a 503 `moderation-unavailable`. It serves one file at `GET
/api/topic-post-body-images/:topicPostId/:imageId/:file`: a saved image to whoever may read the post, an upload the body
does not name to its author, and either to a valid read signature, cached at the edge only for a public Topic's
published post. `topicPost/topicPostBodyImages.ts` signs a non-public post's image urls through `signedImagePaths.ts`
under its own purpose, writes the html each reader
gets with `toTopicPostHtmlForReader` (absolute for an MCP view), counts a post's images over its saved body and its
uploads in grace, settles a save's images (the added ones keep their files and the dropped ones are queued for
deletion), and purges a public post's images from the edge after a save drops one or the post is deleted. A file read
loads `loadTopicPostBodyImageAccessRow`, which finds the image's path in the body in the database and never reads the
body. `topicPost/topicPostBodyImageReports.ts` removes a reported body image for an admin: the body without it, written
only at the version it read, its files queued for deletion, and a public post purged from the edge. The save cleans the
body with `sanitizeTopicPostHtml` in `noteHtml.ts`, which admits an `img` of the post's own and a code block's
`data-language`, and rejects a body past the plan's count with a 422 `image-limit-reached`.

Topic Post Discussions and the Topic Post chat: `topicPost/topicPostDiscussionsRoute.ts` serves the newest recording's
audio at `GET|HEAD /api/topic-posts/:id/discussion/audio.mp3` to whoever may read the post, through the podcast
episode's own audio response, and takes `POST /api/topic-posts/:id/discussion/regenerate` from whoever holds
`topicPost:publish` on the post's topic, with an optional note for the hosts that passes the moderation, the month's
`discussionRegenerationLimit`, a 409 while one records, and `social_topic_post_discussion_regenerate` by ids alone.
`topicPost/topicPostDiscussions.ts` reads what a post's page shows of its discussion, the newest recording's script
as a transcript among it, which reaches only a reader the post's own read admits, and
`@carlnotes/pipeline/topicPosts/topicPostObjectKeys` lists a post's stored objects, its image files, its saved body
images' files, and its recordings' audio, which a
post's delete, a topic's delete, and an account's delete each schedule for deletion. A post's page hides its image from
a reader who reported it until the image changes. `report/reportSubjects.ts` resolves the `topicPostImage` subject,
and `report/adminReports.ts` shows the image on its row. On Regenerate, `report/removeReportedSubject.ts` removes an
upload and starts an `admin` render with no user. `edgeCache.ts` tags a Topic Post's page `topic-post:<id>`, which an
image change purges. A topic
chat turn may name the Topic Post whose page it was asked from: `chat/chatTurnAnswer.ts` loads it with
`loadChatTurnSubject`, rejects a draft, a post that is gone, and another topic's post before any model call, and binds
no topic tool, and `chat/chatTurns.ts` stores the turn with the kind `topic_post`, reports `social_topic_post_chat`,
and replays it in the topic's private chat with the post's title and page.

`topic/topicMemoriesRoute.ts` gates Journal reads and rate-limited feedback. The Inspection checklist tab reads the Topic’s
field notes. The Codebase checklist loads separately from the repository Journal. The feedback route saves a field note's
thumbs through `saveInspectionFieldNoteFeedback`. `mcp/topicMemoriesTool.ts` registers `read_topic_memories` with the
same Topic visibility gate. Its read-only `topic-memories` view receives the authorized page's text, its pagination
metadata, and
`isInspectionTopic`, which titles the view Inspection checklist.

`rate_finding` saves the optional note in the same write as the rating. The view-only
`read_finding_rating_note` tool restores the connected rater's saved note through private view metadata.

Run `bun test ./apps/api/topic/findingRating.smoke.ts` against disposable test Postgres to check private Finding rating
notes.

## Layout reads and film files

`badges.ts` serves `GET /api/badges` from the signed-in session. Its chat, invitation, note and Comment Mention results
match the individual reads used by released apps. Only an authorized admin receives the open report count.
`GET /api/media/storage-origin` returns the origin a browser can preconnect to before a play. The counted episode
route still handles the file request on press.

The film image route checks access before probing for a page, list or thumbnail WebP. A missing size serves the
current JPEG. Public fallbacks have a short cache lifetime. Private and uploader-only responses use
`private, no-store`, including the uploader’s unchecked poster at every size.

The invitation preview counts distinct pending Topics across all pages. The pending invitation route keeps its
array body and sends X-Total-Count and X-Next-Cursor. The MCP read accepts received_invites_cursor for the next
page, including when its character limit cuts a page short.

The combined badges route shares one indexed Postgres version read across its caches. To test a Redis outage, point
`DATABASE_URL` and `BADGE_TEST_DATABASE_URL` at the same migrated, disposable localhost database and run
`bun --no-env-file test apps/api/badgeRecovery.test.ts` with Docker available. It signs in two test accounts and
pauses its own Redis container while revoking membership.

The signed-in home, profile and Team each expose a `topic-updates` route. In `news/`, `recentUpdatesVideoRoute.ts` checks the signed window for a Play press, job status, chapter starts, captions and private media. A pending response carries the job status. Once playback is available, the response includes the chapters and their recording credits up to the ten-minute cut. The API and recording worker share the authorized chapter selection in `packages/db/recentUpdatesVideo.ts`.

The profile and Team note at `GET /api/topic-updates/recap` reads the visible first page of the selected window before reusing a note for its reader and subjects.
Home and each period on a reader's own Café retain their last successful recap for up to 31 days. On budget denial,
the Café rechecks the original page under current permissions. Only unchanged sources qualify for a dated recap.

`dashboard/platformDashboardRoute.ts` serves `/api/platform-dashboard/:window/page` and `/api/platform-dashboard/:window/:selection`. Both read the public snapshot for Week or Day. The page read returns the AI summary, head, and Topics series together. `edgeCache.ts` tags both public paths and their reads by window.
`team/userTeams.ts` creates the default Team for a new account.

`inspection/checkInspectionTopic.ts` checks repository access, size and funding for preview and creation. It prices applicable Skill entries from the authorized archive in the reader child before confirmation. A Budget overage still allows the full read.
`inspection/inspectionRepositoryChecks.ts` holds its repository reads: the reader a request uses, the read with its
refusals, and the refusal of a repository over the limit or already inspected under the kind.
`inspection/createInspectionTopic.ts` saves the Topic and starts its first inspection.

## Telemetry

`operationTelemetry.ts` counts registered successful request patterns. Use the commit site for state transitions. `operationTelemetry.test.ts` checks API writes and MCP registrations against the guide. `topicWidget/renderTopicWidgetPage.ts` counts embed responses and discards Referer before SSR.

`documentVisits.ts` strips tracking parameters before redirection and adds the anonymous client to configured document responses.

## Inspection reports

`inspection/inspectionReportCardRead.ts` compares the two latest published cards only when coverage matches. A partial report's badge shows the score or, without a grade, the open issue count, and never says partial. Require Topic access on each coverage page. Never return private progress, draft reports or filenames from status or log summaries. `adminInspectionWeeks.ts` aggregates bounded recovery measurements.
The Topic page, the Inspection log, the report and MCP take their partial label from `toShownReadReasons` and
`toShownReportCard` in `@carlnotes/pipeline/inspections/missedInspectionChecks`. MCP returns the same coverage as the
route for every report.

## Skill Topics

topic/packageSkill.ts verifies the registry and package for public admin assignments, serializes saves and starts the package's guide once the save is committed. adminConsoleRoute.ts handles retirement. Search and topicRowPages.ts filter Skills before pagination. The search and MCP results retain both identity fields.

`topic/releasesTopic.ts` makes Open Source Releases with its fixed settings at `POST /api/topics/releases`, and
`GET /api/topics/releases` returns its id. A unique index allows one, so a second tap returns the first Topic.

`topic/findingSkills.ts` loads the Skill of each Finding whose package has one in one query for a whole page, and says
whether an admin can make one. The Topic page, the feeds, the search, the news, and the MCP results read it.
`topic/makeSkill.ts` makes a Skill from a Finding at `POST /api/topic-findings/:id/skill` through `createTopic`, so it
refuses what the Skill form refuses. A second tap or a second admin gets the Skill that exists. `topic/skillDraft.ts`
fills in the package, name, prompt, tags, Sources, and Team, or names the missing field, and the form then opens with
it. `topic/skillTeam.ts` keeps the language of a Team's Skills on the Team and finds the Team of a language that an
admin leads. `topic/topicSaveResponses.ts` has the responses to a new Topic and to an edit.
`topic/skillTestFixtures.ts` stubs the work around a Skill's creation for the database tests.

## Topic Memory retrieval

The drain waits for chat attachment storage and room replies, including a rejection and reservation release. A kept attachment starts the durable summary on the attachment queue after the row commits. The worker resolves the account key.

Only an ordinary Chat Turn in private Topic chat for a Scan Topic opts in through `chat/chatTurnAnswer.ts`. Recheck access before saving, suggesting and storing attachments. Stop at disconnect or 15 minutes. Skip answer link previews on private Scan Topic turns, including follow-ups that replay earlier evidence. A local search records a redacted marker, never an edit or web fee. Add embedding usage at its
own rate in `chat/chatSpendRows.ts`. A request to look up evidence cannot approve a pending Topic edit.
A revoked Topic or Team chat read returns HTTP 404 with an empty disabled conversation before decrypting any private material.
The reservation includes agreement only when the editor’s last turn contains a valid standing preview. A hold can block later concurrent calls until the Chat Turn settles.

Inspection reports read encrypted Skill references after Topic access and check the current public assignment before adding a link. Use `mcp/inspectionSkillEvidence.ts` to fence advice in findings and upgrades. `inspection/assembleFixPrompt.ts` formats saved citations in both formats without a model call.
