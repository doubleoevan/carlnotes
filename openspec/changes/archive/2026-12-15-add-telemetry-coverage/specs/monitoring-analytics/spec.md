# Spec Delta

## MODIFIED Requirements

### Requirement: Context-doc and source content are redacted before any Sentry send

The sender SHALL remove context-doc text and fetched source content before queueing a Sentry event and again at send time. It SHALL retain the safe remainder of the event. The redaction SHALL run on transactions as well as on errors. A query span SHALL name only its operation kind. No event SHALL include raw SQL, parameter values, arbitrary paths, headers or query strings. A transaction's urls SHALL be reported by its route pattern, so an id or a token in a path never reaches a transaction. An error SHALL use the same route shape, including `:token` for invitation links.

The redaction SHALL run locally and synchronously on the event's own fields with no network calls. Reporting SHALL remain independent of the content scanner.

The redaction SHALL drop unknown fields and unapproved values at every depth. Recognized identifiers SHALL pass both shape and length checks. Oversized values SHALL be discarded.

The SDK SHALL drop console breadcrumbs. Only explicitly permitted breadcrumb kinds with sanitized attributes SHALL survive. A structured log SHALL follow the same field and value checks.

#### Scenario: A log line naming a person never reaches an event

- **WHEN** a failure is logged and then reported, and the log line names something the report deliberately excluded
- **THEN** the console breadcrumb is dropped, so only what the call site attached is sent

#### Scenario: An event carrying content has it removed, not the event dropped

- **WHEN** an event would carry context-doc or source content
- **THEN** the content is removed from the event and the error itself is still reported

#### Scenario: Content hiding under an innocent name is bounded by length

- **WHEN** an event includes a page-sized string in a field whose name does not read like content
- **THEN** the field is discarded and the event ships without the body

#### Scenario: The redaction makes no network call

- **WHEN** an event is redacted on its way out
- **THEN** the redaction completes from the event's own fields, so a scanner or network outage cannot delay or fail error reporting

#### Scenario: A transaction is redacted like an error

- **WHEN** a transaction includes a content-named field or a page-sized string in its contexts or extra data
- **THEN** the same redaction removes the unsafe field before the transaction is sent

#### Scenario: A query's values never reach a span

- **WHEN** a traced request saves a Topic's prompt
- **THEN** the query span names its operation kind, and the prompt's text appears nowhere in the transaction

#### Scenario: A reset token never reaches Sentry

- **WHEN** a traced request to `/reset-password?token=<token>` renders, or an error is reported while it runs
- **THEN** the event's url is `/reset-password` with no query string, and the token appears in no attribute or field

#### Scenario: A referer's query string never reaches Sentry

- **WHEN** the reset password page calls the api, and the request's referer header is `/reset-password?token=<token>`
- **THEN** the referer header and its copies in span attributes are removed

#### Scenario: An invite token in a path never reaches a transaction

- **WHEN** a traced request renders `/invite/<token>`
- **THEN** the transaction's name, its url attributes, and its request's url read `/invite/:token`

#### Scenario: An error keeps its path but not an invite link's token

- **WHEN** an error is reported during a request for `/api/topics/<id>`, and another during a request for `/invite/<token>`
- **THEN** the first event's route reads `/api/topics/:id`, and the second's reads `/invite/:token`, and its span URLs use the same pattern

### Requirement: Visit analytics run in the browser

When the browser analytics key is set, the app SHALL send PostHog one page view per page opened, a page leave when
that page closes, the page's web vitals, and the named visit events below and in the coverage inventory, and nothing else. It SHALL NOT enable
autocapture, and SHALL NOT enable session recording, so no keystroke, form value, scroll, or recording is ever
collected, and no click beyond the named ones. The page leave is what gives a session its exit page and its
duration, and collects nothing the page view did not. A page view SHALL include the page's route shape, optional public referrer hostname and approved platform kinds only. It SHALL exclude raw user agents, arbitrary attributes and anything the user typed.

New named visit events SHALL have a `visit_` prefix, so no name is shared with a server event, and SHALL include
`visit_topic_viewed`, `visit_episode_played`, `visit_episode_completed`, `visit_finding_clicked` with the source's
public host where available, `visit_cta_clicked` with the same `cta` slug signup uses, `visit_share_clicked` with `kind` and `channel`, and
`visit_podcast_subscribe_clicked`. `topicId` and `episodeId` SHALL be sent only on a public Topic's events. A
profile, invite, team, or private Topic id SHALL never be sent on a visit event, nothing typed SHALL ever be sent,
and every visit event SHALL pass through the same rewrite as the page views.

Because the app is one page under a router, a page view SHALL be captured on every route change and not only on the
first load, so a visit that reads four pages reports four views.

The web vitals SHALL be largest contentful paint, interaction to next paint, cumulative layout shift, and first
contentful paint, captured by PostHog's own web vitals capture with attribution off, so no element selector and no
resource url is sent. The web vitals code SHALL load from the app's own build after the client starts, and no script
SHALL load from PostHog's asset host.

A path that includes an identifier SHALL be reported as its route's shape instead of its literal value, so
`/topics/<id>` reports as one page instead of one row per Topic, and no Topic, profile, or invite id is attached to
a visitor's page view. That rewrite SHALL run on every event as it is sent, and on every path and every url the
event includes, top-level or inside a web vitals metric, including the previous page's path that the client attaches
to a page view and a page leave, since the url repeats the path and the page leave and the web vitals are captured by
the client, not by the app.

No url an event includes SHALL keep its query string or its fragment. First-party links SHALL use only their registered route pattern and public origin. External links SHALL contribute at most a public hostname. No campaign value or click ID SHALL survive an SDK rewrite. Only fixed entry tags and validated CTA codes SHALL remain.

#### Scenario: A visit to a public page is counted
- **WHEN** a signed-out visitor opens a public Topic page
- **THEN** one page view is sent, with the route's shape and a public referrer hostname when available, and no click or input is collected

#### Scenario: Reading several pages reports several views
- **WHEN** a visitor moves from the home page to a Topic and then to a profile without reloading
- **THEN** three page views are sent, one per route change

#### Scenario: An id in the path is not reported
- **WHEN** a visitor opens `/topics/<id>`
- **THEN** the page view reports the route's shape, and the Topic's id appears in no property of the page view

#### Scenario: The page leave is rewritten too
- **WHEN** the visitor leaves `/topics/<id>` and the client sends its own page leave
- **THEN** that event's path and url both report the route's shape, since the rewrite runs on the way out and not at
  the one call the app makes

#### Scenario: Nothing inside the page is captured
- **WHEN** a visitor types into the composer and scrolls
- **THEN** no event is sent for any of it, no session is recorded, and a click sends an event only if it is one of
  the named visit events

#### Scenario: Web vitals report the route's shape
- **WHEN** a visitor opens `/topics/<id>` and the page's web vitals are sent
- **THEN** the event's url and each metric's url report the route's shape, and the Topic's id appears in no property

#### Scenario: Web vitals load from the app
- **WHEN** the analytics client starts
- **THEN** the web vitals code arrives as a chunk from the app's own origin, and no script loads from PostHog's asset
  host

#### Scenario: The previous page's path is rewritten too
- **WHEN** a visitor moves from `/topics/<id>` to a profile, and the client attaches the previous page's path to the
  view
- **THEN** that path reports `/topics/:id`, and the Topic's id appears in no property

#### Scenario: A reset token never reaches PostHog
- **WHEN** a visitor opens the reset password page with `?token=<token>` in its address
- **THEN** every url the page view and the page leave include ends at the page's path, and the token appears in no
  property

#### Scenario: A referrer's query string is dropped
- **WHEN** a visitor arrives from another site whose address has a query string
- **THEN** the page view's referrer is that site's public hostname only

#### Scenario: Campaign attribution stays
- **WHEN** a visitor arrives from a link with `?utm_source=newsletter&gclid=<id>`
- **THEN** only approved entry codes can attribute a visit, and neither campaign values nor click IDs appear anywhere

#### Scenario: A public topic's visit events name the topic
- **WHEN** a visitor opens a public Topic's page, plays its latest episode to the end, and clicks a Finding
- **THEN** `visit_topic_viewed` with the `topicId`, `visit_episode_played` and `visit_episode_completed` with the
  `episodeId` and `topicId`, and `visit_finding_clicked` with the source's public host are sent, each with its url
  rewritten to the route's shape

#### Scenario: A private topic's visit events have no id
- **WHEN** a signed-in user opens their private Topic's page and clicks a Finding
- **THEN** `visit_topic_viewed` and `visit_finding_clicked` are sent with no `topicId`, and a profile, a team, and an
  invite page send none either

#### Scenario: A tagged button reports its slug
- **WHEN** a visitor clicks the header's Sign up and later the plans page's Sign up
- **THEN** `visit_cta_clicked` is sent twice with `cta` `header` and `pricing`, and `signup_completed` later has
  the one that converted

### Requirement: PostHog reports a three-population event taxonomy

With `POSTHOG_API_KEY` set, the server SHALL distinguish authenticated product actions, bot or app operations, and anonymous activity. `trackEvent` SHALL use the user ID. `trackBotEvent` SHALL use a known bot or app code, a fixed unknown code for unrecognized tool clients, or a fixed app code for system work. `trackVisitorEvent` SHALL use the shared visitor ID for anonymous server actions. Bot, system and visitor captures SHALL set `$process_person_profile` to false. Anonymous client visits SHALL remain separate from these identities.

Each server event SHALL carry the applicable `entryPoint` code. Use `web`, `mobile`, `api`, `mcp`, `email`, `feed`, `worker` or `webhook`. Scheduled and release operations use `worker`. Unsubscribe keeps the released `page` and `one-click` codes and safe device kinds. A browser request SHALL derive `platform`, `browserPlatform` and `isInAppBrowser` once from the request's user agent. Defaults for a missing agent are `desktop`, `other` and false. No raw agent or client-supplied device value may survive.

Authenticated product actions SHALL include the available plan, Topic or Team ID and known Topic visibility. An anonymous action SHALL omit the plan and private IDs. Email and feed requests SHALL omit plan and device fields except for the unsubscribe rule. Worker and webhook events SHALL omit device fields and use only a plan the handler already loaded for the actor. A request SHALL incur no query for telemetry. The payment webhook retains its existing previous-plan read and the AI app lookup retains its existing cache. No invite or feed token, content or arbitrary app name may leave the process.

The coverage inventory extends these user events by area.

- **Account and billing** include `signup_completed` with a fixed `cta` code when a tagged button led to signup, `login_completed` with `method` set to `email` or a provider code, `account_deleted`, and `checkout_started` with `checkoutPlan` and `interval`. Payment webhooks report `subscription_started`, `plan_changed` with `fromPlan` and `plan`, and `subscription_canceled`.
- **Topics** include `topic_created`, `topic_updated` with `isTopicOwner` and `changedFields` giving only names of changed fields, and `topic_deleted` with `isTopicOwner`. A prompt or field edit by a Topic Tool sends `topic_edited` with `tool` and `origin`.
- **Sources** include `source_added` and `source_removed` with `sourceType` on the form and tools alike, `attachment_added` with `kind`, and `sources_suggested`.
- **Scans** include `scan_requested`, `scan_quota_reached`, `scan_completed` with `trigger`, `findingsKept` and `status` for each Scan, `scan_stopped`, `first_scan_completed` and `podcast_toggled` with `isEnabled`.
- **Findings** include `finding_rated`, `finding_rating_cleared`, `finding_bookmarked`, `finding_unbookmarked`, `finding_read`, `finding_unread`,
  `finding_opened`, and `finding_feedback_sent`
- **Subscriptions** include `topic_subscribed` and `topic_unsubscribed` with `subscriptionSource`, `email_digest_toggled` with
  `isEnabled`, and `email_unsubscribed` with the existing `page` and `one-click` method codes at the email boundary
- **Podcast events** include `episode_played` and `episode_completed` wherever a play or a finish is counted, in the app or through a
  listener's feed, `podcast_feed_added` on a feed's first fetch by a podcast app, and `podcast_feed_reset`
- **Chat events** include `chat_turn_sent` with `chatKind` `topic`, `team`, or `new_topic` and `isSpoken`, `chat_budget_reached`,
  `room_message_sent` with `roomKind` `team` or `topic`, `mentionsCarl`, `hasAttachment`, and `isSpoken`,
  `spoken_question_sent` with `chatKind`, which a chat room's page reports as `room`, `secondsRecorded`,
  `transcriptionMs`, and `firstSpokenWordMs` if the reply played, and `spoken_answer_played` with the same `chatKind`.
  The browser measures the spoken numbers and posts them to the
  spoken events route, where the server adds the plan, the device, and the page's ids, the way a listen is counted
- **Teams and invites** include `invite_created` and `invite_reused` with `source`, `invite_accepted` and `invite_declined` with
  `kind` (`email`, `username`, or `link`) and `pageKind`, `team_created`, `team_deleted`, `team_join_requested`,
  `team_join_approved`, `team_member_removed` with `isSelf`, `team_topic_added`, and `team_topic_removed`
- **Notes** include `note_created` and `note_comment_added`
- **Trust events** include `content_flagged` with `kind`

The bot population SHALL include the following events.

- `mcp_connected` with `clientName` on an authorization code exchange only. A token refresh never counts as a connection.
- `mcp_tool_called` with `tool`, `clientName`, `callerKind` set to `visitor` or `user`, and `outcome` for every call.
- `crawler_fetched` with `botName`, `routeShape` and `status` for a known crawler's fetch of an HTML page, feed, sitemap or llms file. Exclude images, avatars, favicons and built assets.
- `link_unfurled` with `botName`, `kind` and the `topicId` for a public Topic when a known unfurler requests a page or preview card.
- `feed_fetched` with `client`, `feedKind` set to `podcast` or `rss`, and the `topicId` for a public Topic when a podcast app or feed reader requests a feed.

Classify bots from a named, tested list of user agent tokens. An unknown user agent SHALL produce no user-agent-derived bot event. A product action through a tool stays keyed to its user with `entryPoint` set to `mcp`.

A server event SHALL NOT be a page view, which the browser captures. An event named `first_` SHALL fire only on a
genuine first occurrence established by a count, and an engagement event fires on every occurrence. `topic_updated` and
`topic_deleted` have `isTopicOwner`, so an admin's change to a Topic they do not own stays on the record.

#### Scenario: A change by someone other than the owner is on the record

- **WHEN** an admin edits or deletes a Topic they do not own
- **THEN** the event has their user id and `isTopicOwner` false, so the change is attributable afterwards

#### Scenario: A signup names the button that converted

- **WHEN** a visitor reaches signup from a tagged button and completes signup, on the password or the oauth path
- **THEN** their `signup_completed` event has that button's `cta` tag, while a direct-visit signup has none and a
  garbled cookie value is dropped, not sent

#### Scenario: A signup from inside another app's browser is visible

- **WHEN** a visitor completes signup from a webview such as the LinkedIn, Instagram, or Facebook in-app browser
- **THEN** `signup_completed` has `isInAppBrowser` true and the `browserPlatform` that decides whether they could be
  handed a way out

#### Scenario: A request with no user agent still reports a device

- **WHEN** a request with no user agent header triggers an event
- **THEN** the event reads `desktop`, `other`, and not an in-app browser

#### Scenario: Every event names its entry point and its plan

- **WHEN** a user rates a Finding from the site, from an AI app's tool, or the worker finishes their Scan
- **THEN** the events have `entryPoint` `web`, `mcp`, and `worker` and the user's plan, and the worker's has no device
  property

#### Scenario: A route reads nothing for an event

- **WHEN** a route emits an event
- **THEN** the plan, the device properties, the topic id, the team id, and whether the topic is public come from the
  session, the request, and the rows the route already loaded, and a property the route does not hold is left off

#### Scenario: A login names its method

- **WHEN** a user signs in with a password, and later through Google
- **THEN** `login_completed` fires twice, with `method` `email` and then `google`

#### Scenario: A plan change names both plans

- **WHEN** the payment provider reports a subscription moving from plus to premium
- **THEN** `plan_changed` has `fromPlan` `plus` and `plan` `premium` with `entryPoint` `webhook`, while a new
  subscription emits `subscription_started` and a cancellation `subscription_canceled`

#### Scenario: A source added by a tool and by the form report the same event

- **WHEN** a user adds an rss Source in the topic form, and an AI app adds one with the add-source tool
- **THEN** both emit `source_added` with `sourceType` `rss`, the tool's with `entryPoint` `mcp` and its `origin`, and
  neither emits `topic_edited`

#### Scenario: A topic update names what changed

- **WHEN** an owner saves a Topic with a new name and a new frequency
- **THEN** `topic_updated` has `changedFields` naming those two fields and no value of either

#### Scenario: Every scan reports its completion

- **WHEN** a scheduled Scan finishes with twelve kept Findings
- **THEN** `scan_completed` has `trigger` `scheduled`, `findingsKept` 12, and `status`, and a manual Scan has `trigger`
  `manual`

#### Scenario: A manual scan records the ask, not the outcome

- **WHEN** an owner starts a manual Scan by hand
- **THEN** `scan_requested` is emitted at the request, and `scan_completed` later from the worker

#### Scenario: Running out of manual scans is recorded as a paywall

- **WHEN** an owner asks for a manual Scan with their daily limit spent and no payment method on file
- **THEN** `scan_quota_reached` is emitted, while an owner whose card on file bills the extra Scan as overage emits
  `scan_requested` instead, and a caller rejected for authority emits neither

#### Scenario: The first scan fires the activation event once

- **WHEN** a user's first Scan completes, and later a second one completes
- **THEN** `first_scan_completed` is emitted for the first only

#### Scenario: A rating is reported as an occurrence, not as a first

- **WHEN** a user rates a Finding up or down
- **THEN** `finding_rated` is emitted for that user, and clearing an existing rating emits only `finding_rating_cleared`
- **AND** clearing an absent rating produces no event

#### Scenario: A bookmark is reported once per bookmark

- **WHEN** a user bookmarks a Finding
- **THEN** `finding_bookmarked` is emitted for that user, while removing a bookmark emits `finding_unbookmarked` once
  and re-bookmarking one they already hold emits nothing

#### Scenario: Reading, unreading, and opening are told apart

- **WHEN** a user marks a Finding read, marks one unread, or opens one
- **THEN** `finding_read`, `finding_unread`, and `finding_opened` are emitted respectively, and an open emits only
  `finding_opened` even though it also marks the Finding read

#### Scenario: A listen is reported where it is counted

- **WHEN** a signed-in listener starts an episode in the app, and a podcast app pulls the same episode's audio through
  their feed
- **THEN** `episode_played` fires twice, with `entryPoint` `web` and then `feed`, and a finish in the app fires
  `episode_completed`

#### Scenario: A feed's first fetch fires once

- **WHEN** a podcast app fetches a listener's feed for the first time, and again an hour later
- **THEN** `podcast_feed_added` fires for the first fetch only, and the feed's token appears in no property

#### Scenario: A room message says what kind of room and whether Carl was asked

- **WHEN** a member posts a message with an attachment that mentions Carl in a Topic's team room
- **THEN** `room_message_sent` has `roomKind` `topic`, `mentionsCarl` true, and `hasAttachment` true

#### Scenario: A team's life is on the record

- **WHEN** a user creates a team, another asks to join, the leader approves, adds a Topic, and the member leaves
- **THEN** `team_created`, `team_join_requested`, `team_join_approved`, `team_topic_added`, and `team_member_removed`
  with `isSelf` true fire in turn, each with the `teamId`

#### Scenario: An MCP tool call is keyed to the app

- **WHEN** a visitor's AI app calls `read_topic_feed` and a user's AI app calls `rate_finding`
- **THEN** `mcp_tool_called` fires twice, keyed to each app's `clientName` with `callerKind` `visitor` and `user` and
  `$process_person_profile` false, and the user's `finding_rated` fires keyed to the user with `entryPoint` `mcp`

#### Scenario: A crawler's fetch creates no person

- **WHEN** Googlebot fetches a public Topic's page, the sitemap, and the page's favicon
- **THEN** `crawler_fetched` fires for the page and the sitemap with `botName`, `routeShape`, and `status`, nothing
  fires for the favicon, and no person profile is created

#### Scenario: An unfurler and a feed reader are told apart from a crawler

- **WHEN** Slackbot fetches a public Topic's preview card and Overcast pulls that Topic's podcast feed
- **THEN** `link_unfurled` fires with `botName` `slack`, `kind` `topic`, and the `topicId`, and `feed_fetched` fires
  with `client` `overcast`, `feedKind` `podcast`, and the `topicId`

#### Scenario: An unknown user agent emits nothing

- **WHEN** a request arrives with a user agent on no list
- **THEN** no bot event fires, and a user's own events are unaffected

#### Scenario: Signup and topic creation are captured

- **WHEN** a user completes signup and then creates a Topic
- **THEN** `signup_completed` and `topic_created` are emitted for that user's id

#### Scenario: A spoken question reports its timings
- **WHEN** a spoken question's reply starts playing
- **THEN** one `spoken_question_sent` names the chat kind with the seconds recorded, the transcription time, and the
  time to the first spoken word, keyed to the user with their plan and device

#### Scenario: A play tap is counted
- **WHEN** a user taps play on a reply
- **THEN** one `spoken_answer_played` is sent, keyed to that user

### Requirement: A page render that fails is reported to Sentry

A web server render that returns a 5xx status, other than the render limit's busy response and the degraded render
the api already reports, SHALL be reported to Sentry in the `page-render` stage with its route shape, under the existing
ten-an-hour limit. A render that throws SHALL keep its existing report.

#### Scenario: A 500 page is reported

- **WHEN** the web server build renders a topic page and returns a 500 response without throwing
- **THEN** a Sentry event in the `page-render` stage names the route shape, and the visitor receives the 500 page

### Requirement: Social events name the object and the owner flag and hold no text

A save of a Reaction, a post of a Comment, a delete of either, a share or an unshare, a flag of a social subject, and
the first showing of a thread SHALL each send one PostHog event named `social_<object>_<action>`. Each server action SHALL
include the object's id, its Topic's id, and whether the actor owns that Topic, and SHALL never include a Comment's
body or a username. Anonymous thread views SHALL obey public-only visit attribution. With no PostHog key set, nothing SHALL be sent.

#### Scenario: A type sends a react event

- **WHEN** a follower presses a type on a Finding
- **THEN** one `social_finding_react` event is sent with the Finding's id, the Topic's id, and the owner flag false

#### Scenario: A type on a Comment sends a hot take react event

- **WHEN** a user presses a type on a Comment
- **THEN** one `social_hot_take_react` event is sent with the Comment's id

#### Scenario: A Comment sends a hot take event with no text

- **WHEN** a Topic's owner posts a Comment on their own Topic
- **THEN** one `social_topic_hot_take` event is sent with the owner flag true, `isReply` false, and no text

#### Scenario: A reply says so

- **WHEN** a user posts a reply on a Podcast Episode's thread
- **THEN** one `social_podcast_episode_hot_take` event is sent with `isReply` true

#### Scenario: A delete of each sends an event

- **WHEN** a user removes their Reaction and a Topic's owner deletes a Comment
- **THEN** a `social_reaction_delete` event and a `social_hot_take_delete` event are sent

#### Scenario: A share and an unshare each send an event

- **WHEN** an editor shares a Comment and then unshares it
- **THEN** two `social_hot_take_share` events are sent, the first with `isShared` true and the second false

#### Scenario: A flag sends both events

- **WHEN** a user flags a Comment
- **THEN** a `social_hot_take_flag` event and the existing `content_flagged` event are sent

#### Scenario: A thread's first showing sends a view

- **WHEN** a Topic's thread first shows on a user's page
- **THEN** one `social_topic_hot_takes_view` event is sent for that page load

#### Scenario: A self-hosted install sends nothing

- **WHEN** the PostHog key is unset
- **THEN** none of these events is sent

### Requirement: Topic image and home events hold ids only

A create render, a Regenerate, an upload and a removal SHALL each send one PostHog event, `topic_image_generate`,
`topic_image_regenerate`, `topic_image_upload` and `topic_image_remove`, with the Topic id, the render kind where there
is one, and whether the actor owns the Topic, and never the scene, the image prompt, or a username. Web and mobile SHALL
send `home_view` with the face and `home_card_open` with the card's kind and its public id where permitted. With no PostHog key set, nothing
SHALL be sent.

#### Scenario: A regeneration sends one event

- **WHEN** an owner regenerates with an image prompt
- **THEN** one `topic_image_regenerate` event is sent with the Topic id and the owner flag true, and no image prompt

## ADDED Requirements

### Requirement: The coverage table is a release contract

The engineering docs SHALL maintain one table mapping each customer action, API mutation, MCP tool, web page, production mobile screen, delivery, workflow and scheduled job to its PostHog event, Sentry coverage and measurements. Each feature change SHALL update the table and include tests for its actions on every applicable platform.

#### Scenario: A registration lacks coverage

- **WHEN** a route, tool, workflow, schedule, page, screen or event appears without a mapping
- **THEN** verification identifies the missing registration and fails until its coverage is documented and tested

#### Scenario: A feature exists on web and mobile

- **WHEN** a person uses the same action on both clients
- **THEN** each client emits the same named event with compatible safe properties once per occurrence
- **AND** the shared API or tool mutation reports its committed result once without duplicating a client signal

### Requirement: Inspections distinguish attempts, visible results and outcomes

PostHog SHALL record a completed GitHub App connection, repository check, estimate shown, start, stop, success, failure with bounded reason and inspection podcast recording. It SHALL distinguish the report card view, successful Fix Prompt copy and text export, and accepted Inspection Finding actions. No payload SHALL include repository details, a Fix Prompt or Inspection Finding text.

#### Scenario: A customer checks an Inspection before starting

- **WHEN** grants are saved, a repository check completes and an estimate appears twice through a redraw
- **THEN** the connection, check and one visible estimate are counted separately and no start is reported yet

#### Scenario: Dispatch and termination have separate results

- **WHEN** creation, manual or scheduled execution starts and subsequently succeeds, stops or fails
- **THEN** one start and one applicable terminal event are emitted with the trigger, inspection kind and approved reason where relevant
- **AND** a rejected reservation or failed dispatch with a failed Inspection row reports the failure without fabricating a start

#### Scenario: A person acts on an Inspection Finding

- **WHEN** a report appears, a Fix Prompt copy succeeds, a text export is handed off or an Inspection Finding is marked fixed, dismissed, restored or rated
- **THEN** the corresponding view, copy, export or changed status event is counted once on each supported path
- **AND** an MCP read, clipboard rejection, cancelled share or refused status write cannot produce a successful client event

### Requirement: Embeds and README badges distinguish copies, requests and visits

A successful snippet copy SHALL identify only its kind, permitted public attribution and format. PostHog SHALL distinguish an origin badge response, a tagged badge arrival, a successful server GET of the Topic Widget embed and its Follow activation. Only the validated public hostname of the request Referer SHALL describe the embedding site. The embed SHALL never initialize browser Sentry. Cache, eligibility, authorization and anonymous framing rules SHALL remain unchanged.

#### Scenario: An image proxy requests a badge

- **WHEN** the origin serves a valid pending or graded SVG and no reader follows the link
- **THEN** the origin service event fires without a click event or a private identifier
- **AND** an unavailable image, HEAD or cached response produces no new origin service event

#### Scenario: A tagged link opens the Topic

- **WHEN** a copied README link opens its intended Topic on web or mobile
- **THEN** one attributed arrival is counted and an ordinary Topic navigation cannot generate it

#### Scenario: A host suppresses its referrer

- **WHEN** an eligible widget renders in an external frame without a trustworthy public host and a person selects Follow
- **THEN** render and activation events still fire without a host and neither reports a completed subscription

### Requirement: Reading, sharing and searching expose use without content

PostHog SHALL record link Topic Post creation, written and link publishing, eligible Topic Post views and Link Clicks, searches and result counts, selected result kind and rank, Journal openings, Topic Memory extraction counts and ratings, News reel engagement, platform Dashboard visits and share row choices. It SHALL never include search or article text, a clicked URL or feedback text.

#### Scenario: A visitor opens an article

- **WHEN** the existing counters accept a visitor reading a published link Topic Post and clicking its article
- **THEN** a visitor event is recorded beside each accepted operation
- **AND** rate-limited, hidden, draft link clicks and excluded automated traffic produce no false engagement

#### Scenario: An empty search and an opened result

- **WHEN** one search returns zero rows and another returns five with the second result opened
- **THEN** counts of zero and five and one open at rank two are recorded without text or a query fingerprint

#### Scenario: A Scan contributes no new Topic Memories

- **WHEN** the completed extraction writes zero new Topic Memories and a later retry skips that work
- **THEN** the extraction reports zero once
- **AND** opening the Journal and rating an existing Topic Memory up or down report distinct actions

#### Scenario: A reel and a platform Dashboard

- **WHEN** a person opens a reel, plays through multiple clips, finishes it and opens the daily and weekly platform Dashboards
- **THEN** there is one open, one play and one completion and a platform view for each window
- **AND** no chapter callback or subject Dashboard view duplicates those events

#### Scenario: Someone chooses an enabled share option

- **WHEN** a share menu row is selected on either platform
- **THEN** its fixed row kind is reported once even if a later external share is cancelled
- **AND** a disabled row emits no selection

### Requirement: Account and delivery signals follow actual changes

Terms acceptance, blocking and unblocking, notifications email changes, push permission transitions, device changes, preference changes, accepted sends, failed deliveries and opens SHALL have distinct PostHog signals. Email and feed actions SHALL use the existing anonymous or authorized sender rules. No event SHALL include an address, message, token or destination URL.

#### Scenario: Notification delivery is retried

- **WHEN** a device refreshes its registration, an accepted push has a receipt and a cold start delivers its response twice
- **THEN** a refresh does not count as enabling push and the accepted send and open count once each
- **AND** a failed ticket never counts as sent

#### Scenario: Account writes repeat

- **WHEN** a person accepts terms, changes notifications email and push preferences, then blocks and unblocks a user
- **THEN** each actual change produces its corresponding event, including a block from a report or MCP
- **AND** a rejected or idempotent write adds no change event

### Requirement: Work outcomes include both success and failure

Each workflow in the coverage inventory SHALL emit a terminal outcome with a bounded reason where relevant. Successful and failed recording, rendering, extraction, sending, screening, publishing and processing SHALL be distinguishable. No retry or replay SHALL produce duplicate business outcomes. A handled failure, skip, partial result or stop SHALL never appear as a successful delivery.

#### Scenario: Handled failures return normally

- **WHEN** a recording falls back to clips, an email batch fails or a Topic Post step exhausts retries while the workflow completes
- **THEN** the affected result records the fallback, failure or partial outcome separately from Temporal completion

#### Scenario: A background action reaches its final result

- **WHEN** a Podcast Episode, Topic Video, News reel, Topic Image, Topic Post Discussion, topic scan email, attachment or Source screen succeeds or fails for good
- **THEN** the corresponding named success or failure signal appears once with only permitted counts, kinds, IDs and reasons

### Requirement: Every telemetry output uses a closed vocabulary

Analytics, errors, spans, structured logs and metrics SHALL accept only approved identifiers, kinds, counts, durations, reason codes and public hostnames. They SHALL exclude code, paths, symbol names, Inspection Finding text, private repository names, emails, tokens, search text, prompts and all customer content, including nested SDK-generated fields. Telemetry failure SHALL leave the original result unchanged.

#### Scenario: A short secret appears in an unexpected field

- **WHEN** a client, worker or API event contains a short email, a path, SQL, private name, token, prompt or nested content under any key
- **THEN** the final outgoing payload has none of those values, even in stack frames, breadcrumbs, messages, log attributes, URLs, metrics or SDK context

#### Scenario: A client cannot initialize or flush

- **WHEN** telemetry configuration is missing, a serializer throws or a vendor times out
- **THEN** no unsafe fallback payload is sent and the original action, error handling, job exit and persisted numeric observations remain intact

### Requirement: Production web failures map to the deployed release

With production monitoring enabled, web errors SHALL reach Sentry under the deployed SHA. Only a deployment build with an upload token SHALL privately upload matching sanitized browser source maps and demonstrate a readable mapped stack. Clients SHALL receive neither maps nor upload credentials. Browser monitoring SHALL add no cookies, persistent tracking, replay, autocapture or duplicate web vitals.

#### Scenario: A production render fails in the browser

- **WHEN** a known error passes through a render boundary or uncaught rejection
- **THEN** one sanitized event resolves to the original module identifier, line and column for that release
- **AND** the browser has no monitoring cookie or persistent analytics identity and only PostHog receives web vitals

#### Scenario: Local builds and disabled uploads

- **WHEN** a sandbox builds an instrumented release or the build has no upload secret
- **THEN** the build runs no uploader and a local check can resolve a generated position to an opaque identifier, line and column without public maps

#### Scenario: Release artifacts are missing

- **WHEN** source map verification fails or a configured deployment upload fails
- **THEN** promotion fails before serving mismatched assets
- **AND** development, preview and unconfigured self-host builds neither send browser reports nor require upload credentials

### Requirement: Server and worker logs are deliberately structured

Configured production API, web server and worker processes SHALL send sanitized structured Sentry Logs linked to their active trace where available. They SHALL suppress arbitrary console output, redact before sending, retain error throttles and bound shutdown flushes. Nonproduction and unconfigured processes SHALL send no logs.

#### Scenario: A worker reports a failed stage

- **WHEN** an activity logs a structured outcome and also prints a diagnostic containing customer text
- **THEN** only the safe structured outcome reaches Logs, with the permitted stage and reason

### Requirement: Every scheduled job has a cron monitor

Each executable schedule in the coverage inventory SHALL have a unique Sentry cron monitor matching its UTC schedule, margin and maximum duration. A job SHALL check in on start and finish under one check-in ID. Each missed or failed execution SHALL count toward that monitor's alert threshold. Unscheduled invocations SHALL never satisfy a scheduled check-in.

#### Scenario: Scheduled jobs overlap other invocations

- **WHEN** a manual CI execution succeeds while a scheduled one fails or never starts
- **THEN** only the scheduled result or missing check-in affects that schedule's monitor
- **AND** sweep stage exceptions leave later work running and retain the existing failure threshold
