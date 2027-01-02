# packages/contracts/

`sourceScoring.ts` owns the custom and Personal sources score bonuses. `PersonalSourceScoreBonus` is the actual
addition, not a multiplier, so queue priority and Finding persistence use the same values.

`topicSuggestions.ts` owns ranked editable/follow groups, best-match metadata, and numbered text fallback. The send
contract accepts one to twenty distinct `topic_ids` or one legacy `topic_id`; confirmations include every destination.


`personalSourcesAccounts.ts` also defines connection-nudge dismissal and verified agent-setup payloads.
`personalSourcesRouteContracts.ts` registers these additive session endpoints. The Topic Personal sources response
includes the total Source count and server receiving availability; it leaves frozen legacy Topic responses unchanged.

`personalSourcesEmail.ts` validates the provider fields receiving uses, excluding raw-message and attachment download
URLs.

`personalSourcesImportText.ts` normalizes selected transcripts and extracts public links separately from private
references. `personalSourcesWork.ts` defines content-free workflow metadata and the 30-second quiet period with a
five-minute ceiling.

`personalSourcesAccounts.ts` defines connection/key metadata and shared-mailbox guidance. `aiAgentIdentity.ts` derives
stable app-domain groups without client-advertised names. Its `toUnknownRedirectHost` returns the host of an MCP
consent's redirect address unless that host is a known AI app's, a loopback address, or an app's own scheme, with the
`McpConsentClient` shape and the query of the route that returns it. `personalSourcesRouteContracts.ts` adds Personal
sources routes to the contract
registry, and `personalSourcesSendText.ts` shares the MCP confirmation wording with the Topic MCP view.

`@carlnotes/contracts`, the universal part of what every workspace may import: the zod response shapes, the request
payloads, and the constants that the api validates with and the web app parses against. Every app and package imports
it, and it imports only `zod`.

`noteTestFixtures.ts` supplies inert Notes table rows to both apps' stories and shared-component tests.
`teamTestFixtures.ts` supplies a team page, its topics table rows, the teams table's rows, and a received invite,
`activityTestFixtures.ts` the Activity page's subscriptions, invites, and owner topics, and `profileTestFixtures.ts` a
profile through `toTestProfile`, to both apps' stories and shared-component tests.
`social.ts` holds a social target, a reaction summary, a Comment with its replies and its thread, the shared comment
slots, the write payloads, the edit time, and `toSocialEventTarget` and `toCommentEventTarget`, how a kind reads in an
analytics event's name. `socialText.ts` holds the body limit, the plain-text schema, the mention parsing, and the urls a
shared Comment's body holds. `socialRouteContracts.ts` holds the routes the social client reaches.
`topicWidgets.ts` holds the topic widget's shared names: its themes, its path, its ref, its resize script's path, the
height message a widget posts, the request the script sends for it, the font message the script sends a sized widget,
and `isEmbedPath`, which the web root reads to skip the session on a framed page.
`statusReads.ts` holds the status reads a page's poll sends, a film's, a Topic Post Discussion's, a Topic's latest
Scan's with its counts and its newest podcast episode's status, and an inspection Topic's latest Inspection's with its
stage as a display enum, and `statusReadRouteContracts.ts` their routes after `/api/status/`.
`socialTestFixtures.ts` supplies reactions and comments to stories and shared-component tests. The contract modules sit
at the package root, one per domain, each imported by its own path (`@carlnotes/contracts/chat`): `chat.ts`, with the
notes a stored question ends with in `chatQuestionNotes.ts` and the chat turn contracts in `chatTurns.ts` (the memory
and history limits, the reply stream line, the tool calls a turn leaves, and the sent tool calls), `teams.ts`,
with a team's identity apart in `teamIdentity.ts` so the card contracts in `home.ts` and the team page both load it,
`invites.ts`, `activity.ts`, `profiles.ts`, `profilePage.ts`, `admin.ts`, `search.ts`, `findings.ts`, `podcast.ts`,
`podcastEpisodePage.ts`, `topics.ts`, with a scan's source results and scan note apart in `scanSourceResults.ts`,
`notes.ts`, `pageHead.ts` (`areLinksFollowed` marks a page that a search engine leaves out and whose links it still
follows), `pageReads.ts` (one read per page with its head, and
its routes in `pageReadRouteContracts.ts`),
`pageUserStates.ts` (the user state that a shared page read sends), `pageReadRequests.ts` (each page's one page read
request, which the web's route tests and the api's query budgets read), `signupCta.ts`, `viewerCounts.ts`, a topic's
and a podcast episode's counts, and `attachmentTypes.ts`, the file types the chat and topic attachment pickers offer on
both apps, the type a file name's suffix stands for, the word and workbook types the pipeline reads, the topic
attachment size limit, and its rejection line (`TOPIC_ATTACHMENT_TOO_LARGE_LINE`, `toTopicAttachmentRejectionLine`).
`payloads.ts` is the request payload schemas the api validates with `zValidator` and the types inferred from them, with
the topic ones in `topicPayloads.ts`, `enums.ts` and `plans.ts` hold the values that both sides compare, with the role
and plan readers `isAdminRole`, `isLeaderRole`, and `isPaidPlan` that every role or plan check outside the api's gate
goes through, the four plans with `paidPlans`, which web checkout sells, each plan's `PLAN_NAMES` entry, which every
place that shows a plan reads, the `enterprise` plan's `repositoryLimit`, and `isOverageBillable`, the one rule for
whether a scan past the daily limit bills, `storeBilling.ts` holds the store entitlement ids and their plans,
`storePlans` and `isStorePlan` for the two plans the stores sell, the plan and interval a store product id names, and
each store's subscription management page, `sources.ts` defines the Sources that an ingester reads, `seo.ts` builds
topic slugs and paths, meta descriptions, and the site's structured data, and `podcastEpisodes.ts` holds the podcast
episode minutes and findings limits, a cover's sizes and the `PodcastCover` shape, the show's and the hosts' names, the
theme song's credits, and a turn's transcript text; the speech model setting and the cover key and path are
`@carlnotes/server/podcastEpisodeSettings`. `spokenText.ts` writes markdown as its plain words for the meta description
and as the text Carl speaks, with fenced code and bare urls removed, a reply split into spoken parts on blank lines, and
a streaming reply's spoken parts returned as they finish. `time.ts` holds a minute, an hour, and a day in milliseconds,
`isUtcWeekend`, which says whether a moment falls on a weekend in UTC, `withTimeLimit`, which fails work that outlasts a
time limit with the caller's error, `isDoneWithin`, which says whether work finished within a time limit, for the api's
drain, and `toJitteredBackoffMs`, the doubling retry wait scaled by a random 50 to 100 percent that the scrape, the
model calls, and the stream reconnect share. `profiles.ts` also holds `toSessionProfileIdentity`, the signed-in user's
identity for a profile link, read from the session user. `reportedPath.ts` names a page by its route's shape, for
PostHog's page views and Sentry's page renders alike. `youtube.ts` builds a YouTube video's watch page url and its
player url, names the hosts YouTube's pages are on, and holds `TOPIC_TUTORIAL_VIDEO`, the video on making a topic that
the homepage, the menus, and the docs build all read, with the marker a docs page writes for it. `mobileApp.ts` holds
`MOBILE_APP_BUNDLE_IDENTIFIER`, the iOS bundle identifier and Android package that the mobile app's config and the api's
Apple provider both read, and `MOBILE_APP_SCHEME` with its origin, which the app's config and the api's trusted origins
both read. `signupGate.ts` holds the signup gate as both clients see it: the gate cookie's name, `MIN_PASSWORD_LENGTH`,
the credentials rule a sign-up form parses with, and the app gate's challenge and proof shapes. `text.ts` holds
`toOneLineText`, which puts text on one line for a note, a title, a search query, or a hash, and `toDotSeparatedText`,
which joins a line's parts on middle dots. `mcpViews.ts` names the MCP Apps views, their version, and the data a tool
result gives its MCP view, `mcpViewHtml.ts` writes an MCP view's html, `mcpScanStatus.ts` holds the shapes and lines of
the Scan tools' results, `updates.ts` the updates list, and `mcpViewVersions.ts` reads `mcpViewVersions.json`, the MCP
view versions stored in object storage that `bun run mcp-views:freeze` writes. `mcpViewStoredResults.test.ts` type
checks what a stored bundle reads against the tool results. `pagination.ts` holds the page sizes a paged list offers,
and `topicEdits.ts` turns a saved topic's fields into the editable draft a topic edit starts from. `analyticsEvents.ts`
exports the event types from `serverAnalyticsEvents.ts` for each server population and defines the browser’s
visit events, the entry points, and an event's properties; the clients that send them are `@carlnotes/server/analytics`.
`userAgent.ts` reads a request's device properties and names a known crawler, unfurler, podcast app, or feed reader from
a token list, and `isCountedUserAgent` says whether a request counts as a viewer or a listener: not a crawler or an
unfurler. `scanFailure.ts` is how a stored Scan failure reads to a person, the failure reason a workflow stores, and the
application failure a workflow reads from an activity's failure, by its fields, so the module imports nothing from
Temporal. `avatars.ts` is the default avatar's letters and tint and an avatar url's version, with
`toSessionAvatarVersion` for the signed-in user's own avatar, which is the upload shown to them alone if there is one.
`usernames.ts` is how a username is shaped, validated, and compared, with the reserved names no user takes and the word
lists a random one is generated from in `usernameWords.ts`, `emails.ts` the canonical form of a Gmail address, and
`chatMentions.ts` the chat mention parser for the chat room composer and the room's notifications, with the reserved
usernames. `mcpScanStatusTestFixtures.ts` supplies the Scan statuses the api tests and the scan MCP view's stories and
smoke tests read. `topicFeedTestFixtures.ts` supplies complete Feed, Topic, and Finding payloads for client/core/mobile
tests and native stories. `chatTestFixtures.ts` holds the podcast episode note that the contracts and web chat tests
share, `podcastEpisodeTestFixtures.ts` the podcast episode, summary, and chapter fixtures the contracts, core, web, and
mobile tests and the component stories share, `scanCalendarTestFixtures.ts` the schedule, the calendar Topic, and the
Los Angeles local time that the scan calendar's contracts, core, api, and worker tests and stories build on, and
`textOrderTestFixtures.ts` holds `hasSubstringsInOrder`, the text order check that the api and web tests share.
`adminTestFixtures.ts` holds the users that an admin's search finds in the core and web tests.

- Universal: the root rule. It imports no `@carlnotes` package.
- A shape both sides need lives here once. A shape only one module reads stays in that module.
- `payloads.ts` exports each request payload's zod schema, and the contract modules each response's; the api validates
  with them through `zValidator` and the web app parses responses with them, so a drifted field fails at the boundary
  instead of silently. `payloads.ts` imports the contracts for their constants, and the contracts import only types
  back, so the two never load each other's values. A contract module loads another's values only one way: `chat.ts`,
  `findings.ts`, and `invites.ts` load `profiles.ts`, `profiles.ts` loads `avatars.ts` and `podcast.ts`,
  `profilePage.ts` loads `chat.ts` and `profiles.ts`, `teams.ts` loads `home.ts`, `profiles.ts`, `teamIdentity.ts`, and
  `topicPosts.ts`, `home.ts` loads `teamIdentity.ts` and `topicPosts.ts`, `activity.ts` loads `chat.ts`, `invites.ts`,
  `plans.ts`, `podcast.ts`, and `profiles.ts`, `topics.ts` loads `podcast.ts`, `findings.ts`, `chat.ts`, `invites.ts`,
  and `profiles.ts`, `podcastEpisodePage.ts` loads `topics.ts`, `podcast.ts`, and `findings.ts`, `routeShapes.ts` loads
  `chat.ts`, `invites.ts`, `payloads.ts`, and `topicPayloads.ts`, `home.ts`, `topicPosts.ts`, `profilePage.ts`,
  `pageReads.ts`, and `teams.ts` load `cardPages.ts`, `chatTurns.ts` loads `chat.ts` and the types of `routeShapes.ts`,
  and the `*RouteContracts.ts` parts that `apiRouteContracts.ts` spreads load them all, so no two modules load each
  other.
- Nothing here touches the database, the network, or the DOM: the modules are values and their shapes.
- Tests: `bun test packages/contracts`.

`personalSources.ts` holds Personal sources items, receiving Source identities, confirmation outcomes, paging, and
context limits. `personalSourcesPayloads.ts` validates deliberate sends and selected transcript imports.
`personalSourcesUrls.ts` separates public candidate links from owner references. `canonicalUrl.ts` shares ingestion
normalization, and `networkAddress.ts` shares literal address classification with server fetching. New Source kinds use
dedicated Personal sources responses; `fetchedSourceKinds` preserves the generic Topic response enum for released
clients.

`clientTelemetry.ts` defines bounded native device headers and the browser user-agent fallback used by API events and
request monitoring. These untrusted descriptions are analytics only. `visitAnalytics.ts` shares URL/path redaction and
public Topic attribution between web and native. `monitoringRedaction.ts` contains the universal Sentry content/URL
redaction and replaces Expo push tokens in event messages, exceptions, and attached strings, re-exported by the server
and extended by native. `pushDevices.ts` holds the push registration, unregister, and preference payloads, the data a
push includes for the app to open (`pushNotificationData`), and `EXPO_PUSH_TOKEN_PATTERN`, the one token shape the api
accepts and the redaction replaces. It holds no token and sends nothing. `reportedPath.ts` also shapes Topic and Team
note routes and removes query strings and fragments.

`podcast.ts` also validates the audio-resolution response: an HTTPS `audioUrl` and ISO `expiresAt`. These credentials
are transient. `monitoringRedaction` removes signed URL queries and private podcast-feed path tokens.

The mobile app modules. `appVersions.ts` compares dotted app versions, says whether a build meets its platform's
minimum (a version that does not parse is served), and holds the 426 body `appVersionOutdatedResponse` with Carl's
line for it and the blocking update notice's words, `APP_UPDATE_COPY` and `toAppUpdateBody`. `mobileApp.ts` adds
the store urls: the Play listing from the package name, and the App Store record once `APP_STORE_ID` is set, the docs
"Get the app" page before. `appLinkPaths.ts` is the one list of web paths the app opens as app links, with the builders
for `apple-app-site-association`, `assetlinks.json`, and the Android intent filters.
`site.ts` holds the site's production host and origin and the GitHub repository that release notes, structured data
and the footer share. It imports nothing because the app's config loads it under Node, which resolves no
extensionless relative import.
`tolerantReads.ts` is the app's tolerant parse: `displayEnum(values)` declares a response enum that only drives display
by adding `UNKNOWN_CASE` from `enums.ts` to its values, so the inferred type includes it on both apps, and
`toTolerantResponseSchema` walks a contract and rebuilds it so a malformed list or record entry is dropped and counted
(`takeDroppedEntryCount`), an optional or nullable member that fails takes its default, a display enum's unknown value
takes the unknown case, and everything else stays strict. `routeShapes.ts` holds the small shapes the routes share:
the query and param schemas the api validates with, `okResponse`, the chat reply line, the room events, and a
recording's multipart post.
`apiRouteContracts.ts` is the route contracts the contract freeze serializes: every capability the app reaches, keyed as
the client parity check names it, with its method, path, and schemas, and `API_ROUTE_HELPERS` for a client export that
calls no route or only wraps another export. It holds the `ApiRouteContract` type and spreads 13 part files, one per
area, that import the type back, among them `topicRouteContracts.ts` (topics, topic findings, viewer counts, notes, and
the site search), `chatRouteContracts.ts` (the private chat, the chat rooms, and the four voice routes),
`teamRouteContracts.ts` (teams, blocks, and reports), `accountRouteContracts.ts` (activity, the app sign-up gate,
billing, profiles and the account, and the Terms), `podcastRouteContracts.ts` (podcast episodes),
`socialRouteContracts.ts` (reactions, comment threads, the news, and Topic Posts), `personalSourcesRouteContracts.ts`
(Personal sources), `dashboardRouteContracts.ts` (a Dashboard's snapshot), `scanCalendarRouteContracts.ts` (Carl's
Calendar, its feed, and Schedule Changes), and `topicTransferRouteContracts.ts` (the transfer of an Inspection). The
part files load every other contract, and nothing loads them back.
A stream contract may set `lineKindField: "type"`, which says its reader skips a line kind it does not know. The freeze
check then passes a new line kind against a live snapshot and still compares every frozen kind, and the in-process
compatibility test skips the new kind. The three `sendChatTurn` contracts set it, for the `saved` and
`suggestedReply` lines. The proof is the unknown-kind tests in `packages/client/chatStreaming.test.ts`. Set it on
another stream only beside a test like those.

The read-only Personal sources email response returns the environment-configured mailbox for the empty-state hint.
Finding views show public notes alone. Send and email routing use editable Topics.

`topicImages.ts` holds the topic image sizes' pixels, the original's size, the upload limits, the urls' shape and paths,
and the regenerate, render, upload, and quota contracts, with the size, origin, render kind, and render status enums in
`enums.ts` and `imageRegenerationLimit` per plan in `plans.ts`. `home.ts` holds the home payload: the Home topics, Home
podcasts, and Home posts counts, the topic and podcast episode card shapes, the home's Topic Post cards, and a user's
topics. `podcast.ts` adds `homePodcastEpisode`, a featured podcast episode as the console and the podcast episode page's
rank dialog list it.

`cardPages.ts` holds a card section the server pages: the page size of six, the query of one later page, the
`paged` flag a page read takes, where a page sits in its whole list, `toCardsPage`, which cuts one page from a whole
list, a page past its end being its last page, through `toShownPageIndex`, and `toCardsListPage`, the schema of one
page of a list under its own key.

`topicPosts.ts` holds a Topic Post's card and page, its save payload, the title and word limits, the word count, the
body's plain paragraphs, and how a write ends for its editor. A topic's page and a profile's each include their Topic
Post cards, and a podcast episode card includes its reaction count. A profile's payload holds every Topic Post card of
its person in `profileTopicPosts`, the featured ones first, with how many of the first are featured, each card with
whether its topic is public, and a person's featured Topic Posts have no limit. A team page's holds every published
Topic Post card of its topics in `topicPostCards`, the featured ones first, and their film cards in the optional
`topicPodcastEpisodeVideoCards`. The home's payload holds `homeTopicPosts` and the optional `newestTopicPosts`, the last
`NEW_TOPIC_POST_DAYS` days' posts. `homeTopicPostsResponse` is the featured Topic Posts and the ones an admin may
feature, as an admin's home rank dialog lists them.

`topicPosts.ts` also holds a post's discussion as its page reads it, with its recording's `transcript` in
`podcastEpisodeTranscriptTurn`s from `podcast.ts`, and the reader's discussion regenerations this month. A link Topic
Post's helpers are there too: `isLinkTopicPost`, `toLinkTopicPostUrl`, the note's text, the completeness check, and the
`LinkTopicPostRejection` codes a write is refused with. `topicPostDiscussions.ts` holds the wait before a Topic Post's
first discussion, the regenerate payload with its note's limit, `TOPIC_POST_DISCUSSION_TITLE`, and the shape the podcast
player plays a discussion in: `toTopicPostDiscussionPodcastEpisode`, `toDiscussionTopicPostId` for the player's id, and
`toTopicPostDiscussionAudioPath`. `visitAnalytics.ts` holds `toPlayerVisitEvent`, which reports a discussion's play
as `social_topic_post_discussion_play`. `reports.ts` has the `topicPostImage` and `topicPostBodyImage` subject kinds,
`isImageReportSubjectKind`, and the admin report row's `subjectAvatarVersion` and
`topicVideoPosterUrl`. `topicPostBodyImages.ts` holds a body image's files, its path and its parse, and
the ids a body names, `topicPosts.ts` the reading column's width, and `codeBlockLanguages.ts` the code block
languages. `plans.ts` holds each
plan's `topicPostBodyImageLimit` and `topicPostBodyImageBytes`. `chat.ts` gives a stored chat turn its `topicPost`,
and `payloads.ts` lets a topic chat turn name a `topicPostId`, never beside a podcast episode chapter. `chat.ts` also
holds `EMAIL_UNVERIFIED_ERROR` and `EMAIL_UNVERIFIED_LINE`, the rejection and the line of a chat turn from an
unverified account while the unverified accounts switch is on. `enums.ts` holds `uncheckedImageSubjectKinds`, the kinds
of image that can be unchecked. `uncheckedImages.ts` is the mark on an unchecked image's api path:
`UNCHECKED_IMAGE_QUERY_PARAMETER`, `toUncheckedImagePath`, and `isUncheckedImagePath`, true only for a relative `/api/`
path whose parsed query has `unchecked=1`. `topicImages.ts` has `toUncheckedTopicImageUrls`, and the four image uploads'
responses take an optional `isImageUnchecked`.

`topicUpdates.ts` defines each Topic updates window, its label and duration, and the page size. `topicUpdatesQuery`
selects a numbered page. Its `topicUpdatesResponse` contains News Events and their playable Podcast Episodes. The same
module holds the Brews News title and its empty and error messages. `commentMentions.ts` holds a signed-in user's unseen
Comment Mentions, the payload that marks them seen, and the places a mention badge sits. `topicVideoWork.ts` holds the
task queues, the workflow names, and the workflow ids of a film's render, its rebuild, and the film backfill, with the
backfill's summary, for the worker, its workflows, and the Temporal client. `podcastEpisodeWork.ts` holds the same for a
podcast episode's recording: its task queue, its workflow name, and `toPodcastEpisodeWorkflowId`, which the Scan
workflow and the sweep's reaper both name a recording by. `accountCloseWork.ts` holds the account close's task
queue, its workflow name, its topic group attempts, `toAccountCloseWorkflowId`, and `toAccountCloseFailureMessage`,
the text a failed step reports, which the workflow and its activities share.

`dashboards.ts` holds a Dashboard, which the page copy calls "Specials": the three kinds and their page names and paths,
with `toDashboardPageLinks` for a person's three pages and `toDashboardLinks` for a viewer count line's links, the items
a view counts and the play formats, the trend ranges, the retention days, a place down to its postal code, the summary
and its counts, the snapshot each chart reads, and the path params, the query, and the response of a read.
`countryCenters.ts` holds each country's center, where a country's pin sits, and `countryNames.ts` a country code's
English name. `dashboardWork.ts` holds the signal that asks a running Dashboard rebuild to build again, which the
Temporal client and the workflow share. `placeTestFixtures.ts` holds the places the tests share, and only tests import
it. `arrays.ts` holds `toChunks`, which splits a list into batches of one size. `teams.ts` holds `toAlphabeticalTeams`,
teams in alphabetical order by name, and `mcpViews.ts` holds the dashboard MCP view's data and `DASHBOARD_TOOL_KINDS`,
the `read_dashboard` tool's `dashboardKind` value for each Dashboard kind.

`topicMemories.ts` defines the paginated Journal and feedback contracts. `topicMemoryWork.ts` holds the worker queue
and deterministic similarity, cleanup, pin, and recency policy. `skillExtractionWork.ts` holds the Skill job queue, the
name of a Skill job's workflow, and that workflow's id.

`topicUpdates.ts` defines read-only home, profile and Team updates. `recentUpdatesVideo.ts` defines the recent updates video’s
authorized window, ordered chapters and host bookends.

`platformDashboard.ts` defines the public Week and Day paths, UTC windows, chart choices, counts and page and series
contracts. Both windows follow the existing Dashboard series format.

`inspectionReadmeBadges.ts` selects inspection labels by kind and builds the badge path. `inspectionReportCards.ts`
formats the percentage shared with the report card. `ungradedSubjects` records `noEvidence` or `incomplete` in every kind. A card without graded areas has no numeric score. `inspectionKinds.ts` owns the seven Performance subjects and thirteen finding types.

`inspections.ts` holds Health Code Inspections: `INSPECTION_KINDS`, each inspection kind's constants (its schedule, its
finding types, the finding pass's limits, its default estimate, and its Fix Prompt cases, each with its shape), an
Inspection's statuses, triggers, stages, pause reasons, and failure reasons, the create and start refusals,
`INSPECTION_SIZE_LIMIT_BYTES` with its megabyte text, `toDefaultInspectionEstimateCents`,
`toInspectionReservationCents`, the most a start reserves, a repository's modules, and the shapes of the preview, the
create, the start, and the stop. `inspectionFindings.ts` holds an Inspection Finding's statuses, impacts, severities,
fix efforts, dismissal reasons, and event kinds, its field limits and page sizes, `toShownLines` and `toGitHubPermalink`
for a finding's shown lines, and the shapes of the findings read, the by-id read, the dismissal, and the update refusal.
`inspectionRepositories.ts` holds an Inspection Repository's read fields and repository line, the module picker's
shapes, Check again, and the repository picker. Each response enum a later kind extends is a `displayEnum`.
`inspectionRouteContracts.ts` holds the inspection routes the app reaches, the Fix Prompt read among them.
`fixPrompts.ts` holds a Fix Prompt's two formats, `agentPrompt` and `githubIssue`, its case names, the model lines with
the model table's text, an admin's save of one, the read's response, and `toFixPromptCommitLine`. `inspectionWork.ts`
holds the task queues, the workflow names, and the workflow ids of an Inspection and its podcast episode, for the
worker, its workflows, the api, and the Temporal client. `scanSchedule.ts` is the one home of a Topic's schedule rules,
read in the Topic's time zone: `toScheduledSlots` names the Scheduled Slots in a range with their moves and skips,
`toScheduledSlotPeriod` the day, week, or month a slot belongs to, and `toCurrentScheduledSlot` the slot the sweep owes.
The sweep, the inspection schedule, the calendar, the feed, and the estimates all read it. `scheduleChangeRules.ts`
holds a Schedule Change's rules: `toScheduleChangeRefusal` why a move is refused, `canMoveAllScheduledSlots` whether a
move may move them all, and `toMovedSchedule` the rule an "All brews" move saves. `scheduleDates.ts` holds the dates a
schedule counts in: a date as a count of days since 1970, a biweekly schedule's week start, `toTimeZoneDateString`,
`toWeekOfMonth`, and `toScheduledDayOfMonth` the Nth weekday of a month, with the 29th to the 31st as the last.
`scheduleSaves.ts` holds the schedule a save stores: `toDeviceTimeZoneSchedule`, a schedule still in UTC read in the
device's time zone, and `toSavedWeekStart`, a biweekly schedule's week start. `inspectionSchedule.ts` holds an
inspection Topic's schedule, when its next scheduled Inspection is due from the same slot rules, how many are left in
the UTC month, and its upcoming starts with the retry. `upcomingScans.ts` holds a scan Topic's upcoming starts as the
sweep runs them, with the daily Scans cutoff's seven day spacing, for the calendar's entries and its counts.
`scanCalendar.ts` holds the calendar's read and writes: its query and response, the bounded running entries read, a Schedule Change's request and what
Undo restores, and the refusal reasons. `scanCalendarRefusals.ts` holds the refusals' words, the noun an entry's kind
reads as, and the failed and forbidden lines, which both apps' toasts and the calendar's MCP tools say.
`scanEstimates.ts` holds `DEFAULT_SCAN_ESTIMATE_CENTS` and `toScanEstimateCents`, one Scan's estimate from the Topic's
or its owner's latest costs. `scheduleLabels.ts` holds a schedule's words: `toTwelveHourTimeLabel`,
`toScheduledTimeWithTimeZoneLabel` with the time zone's short name, `toScheduleSentence`, the sentence such as "Monthly
on the second Wednesday at 9:00 AM PT" that the apps, the emails, and the tools' results read,
`toScanCalendarScheduleSentence`, a calendar Topic's sentence or "On push", and `capitalize`.

`inspectionPackageChanges.ts` defines Tech Stack package changes, their filters and sorting, and compatibility with
stored evidence. `inspectionPathExclusion` names the rule that excludes a path from selection and from stored findings
and package evidence. It reads the path through `toSourceRootPath`: below `src/<set>/java/` or `src/<set>/kotlin/` a
folder is a package, so only the folders through the source root, a `generated` or `__generated__` package and the file
name reach the folder rules. For a Ruby file `lib/` and `app/<folder>/` are source roots, and below them the names of
tests, fixtures and snapshots reach the folder rules too. Below `lib/` the name `vendor` does as well. In the path of a
PHP or .NET file a folder that starts with a capital letter is part of a namespace, so it reaches no folder rule unless
`NAMESPACE_FOLDER_RULES` finds a category in its name, such as PHP's `Tests` or the last word of `Clinic.Samples`. A
path with no source root and no namespace folder keeps every folder rule. `inspectionKinds.ts` defines the inspection
kinds, finding types, subjects, and each kind's limits and default estimate cents, and `inspectionEstimates.ts` the size
limits, the reservation and start cents, each model's short- and long-context cost ratios from recorded cache and output
usage, the default estimate on Claude Opus 5.6, and `toInspectionEstimateCents`, the estimate from comparable complete
reads or the kind's cost per eligible megabyte. `inspections.ts` exports them alongside the request and response
schemas.

## Telemetry

`telemetryPrivacy.ts` shapes reports and event properties. `publicHostname.ts` validates public hostnames. Update the visit and event contracts together.

`sourceReader.ts` defines the request, the result and the exit codes of the source reader, the Rust binary in
`crates/source-reader/`, and `SOURCE_READER_RULES_VERSION`, which both sides must share. `sourceReaderManifests.ts`
defines the rows that the result holds for each package manifest and build file.

`inspectionMeasurements.ts` names the reader observations and timed Inspection steps used by storage, the benchmark and the admin console.

## Inspection reports

`inspections.ts` owns typed coverage reasons and safe summary text. `inspectionReportCards.ts` adds optional pages of omissions. `topics.ts` exposes only log summaries. `inspectionRepositories.ts` separates report completion from media polling.

Use `fileReadEstimate` in `inspectionEstimates.ts` to price missing files and due leads before the minimum. The price of
a lead includes the second check of the findings that leads become. `toUncheckedFindingsCents` prices the checks that an
earlier Inspection left undone. Keep the quote and receipt counters in `inspectionFindings.ts` free of file contents.

Swift and CocoaPods have separate Tech Stack ecosystems. Only Swift has a Skill registry. `swiftPackage.ts`
normalizes GitHub identities and stable versions for both uses. The source reader returns Swift and Xcode
manifests through `sourceReaderManifests.ts`. The syntax list changes independently of the stored map version.

## Skill Topics

packageSkills.ts defines registry and package identity, eligibility and folder names, native examples and removed names, fixed compiler options, stored value and module format checks and the published projection. Editor assignments belong to the manual save payload only.

`inspectionsExplainer.ts` names the docs page that every Inspection, every Skill and Open Source Releases link under
their name. `EXPLAINER_ARTICLE` is the Topic Post about Inspections. Once it has a path, each Skill and Open Source
Releases get it as a link Topic Post of their own, and `inspectionsExplainer.test.ts` fails until the docs page links
it.
`topicPostWork.ts` holds the task queue of the Topic Post workflows and the name of the workflow that publishes it.

## Kinds of Topic

`topicKinds.ts` holds one definition for each kind of Topic: an ordinary Topic, an Inspection, a Skill, and Open Source
Releases. It holds the kind's name, icon, badge, title prefix, headings, button and status texts, the settings that code
fixes, and what the kind can do. Web, mobile, the api, the worker, and MCP read a kind through `toTopicKindDefinition`,
`isInspectionTopic`, and `isFixedTopicSetting`, so a fifth kind is one new definition. A response that names a Topic's
package names its `topicKind` too, through the fields of `topicKindFields.ts`. `inspectionKind` and `packageSkill` stay
in the responses for installed apps, and they say which Inspection and which package. `scripts/topicKindChecks.test.ts`
fails on code that guesses a kind from them. `journalCopy.ts` holds the words of a Topic's Journal, of an Inspection's
Binder, and of a Notebook.

## Transfer of an Inspection

`topicTransfers.ts` holds the contracts of a Transfer Offer: what its owner sends and reads, the page that each reader
of its link gets, the estimates of the next Inspections, every refusal, and the notice in Activity. It also holds the
limits: an offer stays open for 30 days at most, and one person sends at most 20 offers a day.

In `sourceReader.ts`, `scriptUses` carries script helpers and top-level receivers outside the discovery map. `swiftImports` carries Swift module names for the same live review. Use `inspectionSkills.ts` for the historical Skill references on a report, issue or migration. Keep the recovery data private. `inspectionEstimates.ts` computes optional display bounds. Confirmation, holds and Budget use the single amount.
