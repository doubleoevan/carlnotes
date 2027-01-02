# packages/db/

`inspectionChat.ts` resolves the Topic owner's current tested model, reserves each request and settles its receipt.
`schema/inspectionChat.ts` defines `inspection_chat_attempts`. Its `id`, `logical_call_id`, `owner_id`, `topic_id`,
`inspection_kind`, `role`, `payer`, `provider`, `provider_model_id` and `credential_version` identify the dispatch.
`started_at`, `finished_at`, `status`, `pending_cents`, `rates`, `tokens`, `cost_dollars` and the hashed `receipt` track
the charge. A deleted Topic leaves the charge in place. The `inspection_call_owner` trigger copies the billed owner to each model call. `migrate.ts` fills older calls in 1,000-row pages. Under `lockInspectionProvider`, `customerCommittedCents`
in `inspectionCommitments.ts` counts chat and Inspection costs this UTC month and unresolved holds from any month.

`personalSourcePayloads.ts` reads encrypted items in byte-bounded batches for the private link queue and context
summarization. An oversized import occupies its own batch.

`personalSourcesSend.ts` wraps multiple receiving destinations in one transaction and one accepted-send charge. Sorted
destination IDs enter every retry digest; any refusal rolls back the complete batch.


`personalSourcesAiAgentRecommendations.ts` derives connected-app suggestions from the owner's live accepted sends in
bounded pages. It matches description words locally and persists no index, content copy, or routing counter.

`personalSourcesAiAgentSetup.ts` adds an empty receiving Source from a verified live connection under confirmation's
lock order. It also reads and dismisses the latest consent nudge without importing content or storing assistant history.

`personalSourcesEmailSetup.ts` returns shared-address manual-forwarding guidance and receiving entitlement.
`personalSourcesEmailConfirmations.ts` stores ID-only durable handoffs, bounded retries, terminal refusals, and sweep
recovery. `resendRateLimit.ts` holds the two Resend limits, each a Redis slot: the account emails' own, and the one
that inbound retrieval and every other outbound send share. A call waits for its slot through `waitForRateLimitSlot.ts`.

`personalSourcesImports.ts` revalidates selected transcripts and commits an entire batch with permanent content
fingerprints. `personalSourceScores.ts` keeps encrypted per-sender scores until a page settles or the sender context changes. `personalSourcesContext.ts` reads bounded live excerpts and commits encrypted summaries only for the
current revision. `personalSourcesWork.ts` exposes content-free deadlines and dirty Topic IDs for Temporal and sweep
recovery. `personalSourcesLinkQueue.ts` claims bounded live links, recovers unfinished leases, and records durable
review outcomes. Only canonical URL fingerprints and positions live in queue metadata. Private sender preference is read
per Topic. `recordedSpend.ts` includes `personal_source_distillation_spends` in monthly totals. Unknown attempts keep
a conservative cost estimate.

`personalSourcesReceive.ts` checks authority and retries for each group of up to 200 destinations. `personalSourceWrites.ts` stores encrypted entries, links, counters and receipts in the same transaction.
`personalSourcesLocks.ts` locks the sender before the Topic when filing. Competing sends and access changes wait, while
a Scan can reference both rows. Its `lockTopicWithSameOwner` refuses a write if the Topic has another owner than the one
that the caller checked, and `lockTopics` locks several Topics in one fixed order. `personalSourcesQuota.ts` reads the
sum of accepted AI sends and email per UTC day
against one shared 200-send ceiling, including existing origin rows. `personalSourcesLifecycle.ts` owns deletion,
deadline filters, and context invalidation. `personalSourceEntries.ts` bounds sender-only pages by entry count and
ciphertext size. Numbered five-item pages derive boundaries from confirmation IDs, dates, and byte sizes and decrypt
only the selected page; existing cursor reads stay compatible; `personalSources.ts` reads live counts and concrete
connection state. `aiAgentConnections.ts` derives OAuth connections from existing grants, and `aiAgentApiKeys.ts`
creates, verifies, lists, and revokes digest-only send credentials. The development persistence smoke lives in
`apps/api/personalSources/` and runs through `bun run smoke:personal-sources`.

Personal sources migrations establish the existing Topic/Source composite unique keys before creating the Personal
sources tables. The new context table uses an inline composite unique constraint so its foreign keys can be created in
the same migration. Personal sources migrations are generated with `bun run db:generate`. The receiving schema uses two
final-schema migrations: prerequisites first, then the receiving tables. The additive Finding bonus migration stores a
constrained personal-source score bonus for stable re-scoring. Development adopts that chain after a content-preserving
schema reconciliation; released migrations stay unchanged.

`@carlnotes/db`: Drizzle + Neon Postgres, the Redis store, and object storage, every store the app writes to.
`@carlnotes/emails`, `models`, and `pipeline`, `apps/api`, and `apps/worker` import it; it imports `@carlnotes/server`
and `@carlnotes/contracts`, with `drizzle-orm` and `@neondatabase/serverless`.

- `schema/` — the schema, one file per domain: `users.ts` (users and Better Auth's tables), `topics.ts` (topics, each
  with its schedule: the frequency, the time, the day, `scheduled_week_of_month` for a monthly scan Topic,
  `scheduled_week_start` (the Sunday of a week a biweekly Topic runs in), the IANA `scheduled_time_zone` they are all
  read in, `schedule_set_at`, the last save, before which no Scheduled Slot starts a Scan, and `schedule_version`, which
  a calendar write names to refuse a stale save), `scanCalendar.ts` (`schedule_changes`, the moves and skips of a
  Topic's Scheduled Slots, one move or skip for a slot date by a partial unique index, and the record of each move of
  them all with what Undo restores, and `scan_calendar_feed_tokens`, each user's private Scan Calendar Feed token),
  `scans.ts` (scans, each scheduled Scan's `scheduled_slot_at`, the slot it spent, with its partial index by Topic,
  resources, findings, the finding markers, `filtered_findings`, the row that a Topic's max-results filter leaves for a
  Finding it removes, keyed by Topic and Resource with the two hashes the page was scored against, its score, and its
  bonus, and no text, and `resource_images`, the images of a Resource's own page that its films show, with
  `resources.images_fetched_at` and `images_filter_version` recording that their fetch ran and under which version of
  the image filter), `topicEmailSends.ts` (the emails a Topic sent), `teams.ts`, `teamTopics.ts` (the topics shared into
  a team beyond its owning team), `invites.ts`, `chat.ts` (including the `room_clears` cutoff for interrupted room and Team deletes), `notes.ts`, `podcast.ts`, `billing.ts` (each user's one
  billing subscription and the provider that bills it, or `admin` for an admin plan change, and `admin_plan_changes`,
  the log of each admin plan change's admin and plan), `releases.ts`, `jobLeases.ts` (each job's lease row),
  `storage.ts` (favicons, user storage totals and pending object deletions), `mobileMinimumVersions.ts` (the minimum app version of each
  platform), `spendControlSettings.ts` (the one row of admin overrides on the daily spend cutoffs, the first scan
  dispatch limit, the hourly signup alert, and a film's generated image limit, with the switches: the unverified
  accounts switch, the pauses on new podcast episodes and on new films, and the home that shows featured items only),
  `uncheckedImages.ts` (the unchecked images: one row for each upload whose image moderation could not run, by subject
  kind and subject id, with the avatar key or the image hash, the uploader, whether the image is already published, and
  when it was uploaded and reported), `reports.ts` (content reports), `userBlocks.ts` (the users a user blocked),
  `social.ts` (reactions, comments, the users a comment mentions, and the links of a comment shared with the podcast,
  each row on exactly one social target), `notificationsEmailSends.ts` (one row per user per UTC day that a
  notifications email went out, or that had nothing to send them, marked `is_quiet`), `pushDevices.ts` (each phone's
  Expo push token, bound to the session that registered it so ending the session or closing the account deletes it, and
  the push sends the push service accepted, one per event, recipient, and phone, with each receipt, indexed by phone and
  recipient for the cascades), `viewerCounts.ts` (the saved HyperLogLog counter of each topic's viewers and each podcast
  episode's listeners), `topicPosts.ts` (a topic's Topic Posts and the recorded discussions of them), `inspectionRepositories.ts`
  (repository access, connections and each inspection Topic's `topic_repositories` row), `inspections.ts`
  (each Topic's `inspections`, its `inspection_findings` unique on the Topic
  and the fingerprint with a nullable title of at most 80 characters and a nullable `severity_rank`, Carl's place for
  it among the Topic's 30 most severe, and in `private_server_placeholders` the real name of each private package server
  that its text names by a placeholder, their `inspection_finding_events`, each reader's
  thumbs in `inspection_finding_ratings`, one per user and finding, and a partial unique index for one running Inspection per Topic),
  `inspectionFieldNotes.ts` (the Topic's field notes, the Inspections that first and last saw each, repository takeaways and feedback), `fixPrompts.ts` (`fix_prompt_model_recommendations`, the admin-edited tested model lines of a
  Fix Prompt, one ordered list for each inspection kind and case), `dailyCounts.ts` (the daily view and play daily
  counts per item, UTC day, and place, with each row's sketch of distinct people and no address or individual event),
  `dashboards.ts` (the nightly dashboard snapshots, one per Dashboard, selection, and access level), `vectors.ts` (pending Topic vector updates and the
  topic and podcast episode vectors that rank related topics, related podcast episodes, and the podcast episode search,
  each table kept apart from the row it ranks so a read of a whole row never includes a vector, and each table's public
  and shown flag with its partial HNSW index), and `columns.ts` (the pgEnums, the column helpers they share, and the
  `encryptedText` and `encryptedJson` types, which encrypt on write, decrypt on a mapped read, and throw on a value that
  does not decrypt, with the checks that keep plaintext out of them, and `encryptedReadEvidence`, which also packs an
  Inspection's read evidence as gzipped pages of 500 files so that neither a write nor a read holds its whole json
  text, and still reads a value stored unpacked). The
  five kinds of row that the sweep's reaper starts again each hold a nullable `restarted_at`: a podcast episode in
  `episodes`, a film in `topic_videos`, a Topic Post Discussion in `topic_post_discussions`, a topic image render in
  `topic_image_renders`, and an attachment in `attachments`. A table references another file's table through a lazy
  `references`, so the files import each other freely. `index.ts` spreads every file into the one `schema` object the
  client is bound to.
- `index.ts` — the pooled client, the connection pool's counts, `sizeConnectionPool`, `isUniqueViolation`, and the
  `DbTransaction` and `DbHandle` types that a function sharing its caller's transaction takes. Each long-running
  process, the api, the Temporal worker, the sweep, and the budget reset, awaits `sizeConnectionPool` at startup. It
  reads `SHOW max_connections` and takes 0.9 times that value, the share Neon's connection pooler holds on its server
  side for one user and database. That number divided by the pool count is one pool share, and the pool holds the
  process's own pool shares of it, which the caller passes: one for the api, the web service, a film replica, the sweep,
  and the budget reset, and two for a Temporal worker that runs Scans. The pool count is the pool shares that can be
  held at once: 14 by default, or `DATABASE_POOL_COUNT`. `DATABASE_POOL_MAX` sets the size itself instead. Until the
  read completes, and if it fails, the pool holds 15 connections, and a failed read is reported. A process with no
  `DATABASE_URL`, such as a test, keeps the default and reads nothing. The size is logged at startup. A request waiting
  for a connection fails after `DATABASE_CONNECT_TIMEOUT_MS`, 10 seconds by default. A short-lived job keeps the
  default. If `DATABASE_WS_PROXY` is set, `configureWebSocketProxy` sends every connection through that Neon WebSocket
  proxy with TLS off for the isolated Smoke and image smoke databases. `isUniqueViolation` is true if an error is Postgres
  rejecting a duplicate key. `runWithIterativeIndexScan` runs a ranked read in a transaction that sets pgvector's
  `hnsw.iterative_scan` to `strict_order`, so an HNSW scan continues past its first candidates until the filters after
  it fill the read's limit. `isFindingShown` keeps a finding no user rated down, `hasEnoughFindingsToList` a topic with
  enough of those findings to be listed, `isPublicAndShown` a public topic that has them, or a public inspection Topic
  with a published podcast episode in their place, and `isCurrentModelEmbedding` a resource the current embedding
  model embedded. The api and the worker both apply them. `isScanRunning` and
  `isSourcePending` write their status into the SQL, so the sweep's and the reaper's reads keep the partial indexes
  `scans_running_started_idx` and `sources_pending_topic_idx` under a prepared statement's generic plan too.
- `attachmentKeys.ts` names files attached to Topics, private chats, and chat rooms. `storedObjectKeys.ts` names media, Resource and Dashboard objects. `store.ts` exports both sets of keys.
- `inspectionMetadata.ts` stores encrypted repository names, replaces the owner’s authorized repository selection for one installation in a transaction and reconnects Inspections by the Topic owner and GitHub repository ID. `saveRepositoryConnections.ts` writes 500 verified rows at a time, then restores Topic sharing. `accessChange` separates a public lookup, a move and deliberate removal from a loss of private access. `visibilityBeforePause` and `scheduleResumedAt` protect sharing and skip missed starts. `topicViewAccess.ts` permits a recovery link in the owner's list independently of report access.
  Its `authorizedRepositoryColumns` leave out the read baseline and add `hasReadBaseline`, and its
  `inspectionColumnsWithoutReadEvidence` are every Inspection column but the read evidence.
- `inspectionReports.ts` — `publishedReportFilter`, a Topic's Inspections with a published report,
  `reportCardWithoutMergedFindings`, the report card for a page that reads many or only its labels, and
  `toUnmergedFindingFilter`, which leaves out the findings that the last report merged into another one. Every count and
  list of Inspection Findings uses it.
- `inspectionObjectKeys.ts` names a repository's snapshot, which every Topic that inspects a public repository shares
  and which belongs to one Topic for any other repository, and a finding pass's checkpoint, which belongs to one Topic.
  The Topic delete lists the Topic's checkpoint prefix and its own snapshots' prefix.
- `storedObjectRequests.ts` signs requests, retries transient errors and resumes an interrupted read at the first undelivered byte.
- `store.ts` is object storage, through Bun's built-in S3 client that the `S3_*` settings select: the uploads, the
  reads, the object keys, `deleteStoredObject`, and `deleteStoredObjectBatch`, which deletes many keys at once and
  writes both outcomes in one statement each. `listStoredObjects` lists a prefix's keys with their last modified
  times, and `deleteListedStoredObjects` deletes listed keys with no pending row and returns the keys that failed. It deletes through the bucket and clears the key's row in
  `pending_object_deletions`. Its optional `deletionBatchId` groups chat files across a cascade. A failed delete writes its failure to that row with the next try pushed back. A write
  that deletes or fails the row naming an object records the key with `recordPendingObjectDeletions` in the same
  transaction, and an upload records its key first with `recordPendingObjectDeletionBeforeUpload`, with a grace period,
  and clears it with `clearPendingObjectDeletion` in the row insert's transaction. `clearPendingObjectDeletions` returns
  how many keys were pending. `deletePendingStoredObjects` deletes only the keys still pending, the first key before the
  others, and records each deleted key again for the upload grace period, so a save that clears one of those rows can
  tell that its objects may be gone. `apps/worker/retryPendingObjectDeletions.ts` retries the pending keys after the
  sweep. Resource content deletes through `deleteStoredObject` with no pending row. Its key is fixed per Resource, and
  the next fetch rewrites it. A Resource Image sits beside it at `toResourceImageKey`,
  `resources/<id>/images/<position>.jpg`. `topicVideoKeys.ts` holds a film's object keys. A film's part, chapters, and
  captions keys include the film's render version from version 2 (`render_version` on `topic_videos`, with
  `failed_render_version` for a re-render that failed for good), so a re-render never writes over the film that plays.
  `toTopicVideoImageLargeOriginalKey` is the larger original of a film's own image, and `toTopicVideoChapterImageKeys`
  lists the `GENERATED_CHAPTER_IMAGE_LIMIT_PER_CHAPTER` generated image keys a chapter may have in a style version, the
  first at the key that the api serves. `toTopicVideoChapterImageCheckKeys` names the two keys beside an image's key
  that hold its check, neither of them served: the image as it was drawn, until the image moderation has checked it, and
  the marker of a rejection. `toTopicVideoKeys` lists both for every image of the current style. A new
  `GENERATED_CHAPTER_IMAGE_STYLE_VERSION` gives the images new keys, so a re-render draws them again.
  `toTopicVideoShotKeyPrefix` and `toTopicVideoShotKey` name the shots that a render keeps until it ends,
  `episodes/<id>/video/shots/v<render version>/<hash>.mp4`. No row names a shot: each has a pending deletion two days
  out from its upload, and the render deletes its shots by listing the prefix. `store.smoke.ts` (`bun run smoke:store`)
  uploads a fake resource's content, reads it back, and checks the key, size, and body round-trip against the live
  bucket.
- `visitorPageCaches.ts` — the Redis copies of the page reads every visitor shares, under `visitor-page:`: the profile,
  the team page, the home, and a Dashboard page for 60 seconds, and the topic, podcast episode, and Topic Post pages for
  30. `readVisitorPage` stores a read only if it is shared. A podcast episode's and a Topic Post's copy is stored with
  its topic's page version, `topic-pages-version:<topicId>`, and a copy with an earlier version is a miss.
  `clearVisitorPagesOfTopic` reads a topic's owner, teams, and published Topic Posts' authors in one statement, deletes
  the topic's, profiles', and team pages' copies in one delete, and gives the topic a new page version, however many
  podcast episodes and posts it has. A delete reads the keys first through `loadVisitorPagesOfTopic`, which also returns
  the people and teams whose pages show the topic, so the api purges their edge tags. The api, the pipeline, and
  `avatars.ts` call it and the profile, team, team member, Topic Post, and Dashboard clears beside it.
- `clearPages.ts` — `clearPages` deletes the named profiles', team pages', Topic Post pages', and Dashboards' visitor
  copies and purges their edge tags in one request, for the api and the account close's worker.
- `accountClosing.ts` — an account's close mark: `markAccountClosing`, `clearAccountClosing`, and `isAccountClosing`
  on `users.closing_at`, `toOpenAccountFilter`, the filter of the users whose account is not closing,
  `deleteAccountCredentials`, which deletes the account's sessions, API keys, OAuth tokens, and
  podcast feed tokens, `keepReportsOnOtherOwnersTopics`, which keeps the Inspections that the account paid for on other
  owners' Topics, and `clearAccountPages`, which clears its profile and Dashboard copies.
- `sourceLastRead.ts` — `loadSourceLastReadAt`, the start of the newest succeeded Scan in which a Source read without
  failing, which the X ingester's search window starts from.
- `topicFeedCaches.ts` — the Redis keys that the Topic feeds are cached under: the home and popular Topic id lists, the
  home's card ids, the visitors' feeds, a Topic page's poll reload, and a public Topic's RSS feed.
  `clearVisitorTopicCaches` deletes the copies of every page that shows a Topic and its RSS feed, the shared feeds and
  the home if the Topic was or is public, and purges at the edge what a visibility change, a delete, or a release
  changed. The api's Topic writes and the pipeline's `refreshChangedTopic` call it.
- `redis.ts` — the Redis store, on Bun's built-in client from `REDIS_URL`. `runWithRedis` runs one operation and returns
  null on any failure, including a command with no reply in two seconds, and three such commands in a row replace the
  client, so a wedged connection never holds every request. `cacheJson` returns a cached value, or loads the value and
  caches it, and concurrent callers of one key in a process share one load. `cacheJsonBatch` reads many ids in one call
  and loads the missing ones together. `statusReadCaches.ts` holds the status copies the api's status reads load through
  `cacheJson`, `status:<kind>:<subjectId>` for twice its poll's first interval, a minute for a film, 30 seconds for a
  Topic Post Discussion, 6 for a Scan, and 20 for an Inspection, and `clearStatusReads`, which every status or stage
  write calls, the reaper's failed writes included. `redisGauges.ts` holds the extra gauges the minute line reads: the
  store's counts with the server's used and maximum memory, warning if the command connection is down, at eight tenths
  of the memory limit, and at ten errors in a minute. `redisRateLimits.ts` holds the rate limits over the store:
  `incrementRateLimitWindow` is the fixed window counter behind the api's shared limiters, `countRateLimitHit` counts a
  hit and returns whether it is within a limit, and `takeRateLimitSlot` is the slot that one call holds at a time,
  behind the Resend limits that the api and the worker share, the crates.io limit that the worker's replicas share and
  the one-hour slot that each report of the sweep takes. `waitForRateLimitSlot.ts` waits until a call has its slot, up
  to the caller's wait limit if there is one. It returns false for a call that goes out without the slot.
  `publishToChannel` and `subscribeToChannel` are the fan-out, and each process subscribes on one subscriber connection.
  `addSubscriberReconnectListener` runs a listener each time that connection has come back after a drop.
  `readAndResetRedisGauges` returns the minute line's counts. `redisConnection.ts` is one connection and its reconnects:
  the client options, the connect with its backoff, the reconnect on a drop, and the failed operation count. The store
  holds a command connection and a subscriber connection over it. The store reconnects with no limit on attempts, and
  the reconnect delay doubles from one second up to 30 seconds. If an operation returns null, the caller goes on without
  Redis. Sessions read Postgres, a cache calls its loader, and a Resend call goes out without a slot. A crates.io
  request takes its turn from a timer in its own process. A limiter counts the hit in this process's memory instead, so
  a caller stays bounded at the limit per replica. `incrementSharedRateLimitWindow` returns null on failure so public
  speech cannot spend a separate allowance on each replica.
- `viewerCounts.ts` — a topic's viewers and a podcast episode's listeners, one Redis HyperLogLog each, named by a
  `ViewerCountRef`. `addViewer` adds one person and lists the ref as changed if the counter grew, `readViewerEstimate`
  reads the estimate, `takeChangedViewerCountRefs` takes the changed set for the worker's sync, and
  `restoreViewerCounters` rebuilds Redis from Postgres, merging the saved counters back and adding the seeded signed-in
  people, marked by `viewer-counts:restored`. Each goes through `runWithRedis`, so a Redis failure loses a count and
  never fails a request.
- `memoryRateLimitWindows.ts` — the rate limit windows a process counts in memory while Redis cannot count them,
  bounded by expiry and by a limit of 10,000 keys, the oldest evicted first. A memory count is never written to Redis.
- `jobLease.ts` — `runWithJobLease` runs the sweep and the budget reset under a job lease.
  The lease is a row in `job_leases`, keyed by the job's name, taken in one statement that inserts the row or
  takes over an expired one. The run renews the two-minute lease every 30 seconds by the database clock, and deletes
  its own row when the task ends, however it ends. No transaction stays open between statements.
  A renewal that finds the lease expired or taken aborts the signal the task receives, and the run rejects with a
  `JobLeaseLostError`. A process that dies leaves a lease that expires on its own.
  A sweep or reset that starts while another run's lease is live does nothing and returns null.
- `topicImages.ts` — a topic's image row and its urls, one read per topic or for a list of them. `schema/topicImages.ts`
  holds `topic_images` and `topic_image_renders`, and `topics.image_hash` copies the current hash.
- `homeOrder.ts` — a row's home order on the home page, generic over topics, podcast episodes, films, and Topic Posts:
  `setHomeOrder` puts a row at a position inside the caller's transaction, `releaseHomeOrder` clears one and closes its
  gap, and `releaseTopicHomeOrders` clears every podcast episode's or every Topic Post's of a topic.
  `podcastEpisodeHomeOrder.ts` wraps it for one podcast episode, for the films of some podcast episodes, and for every
  podcast episode and film of a topic that leaves the public set. `topicFeaturedOrders.ts` releases all of a topic's
  home orders and the featured profile items that name it in one call, for a topic that leaves the public set or is
  deleted. `profileOrder.ts` holds the same for a profile's featured items: a topic's, a podcast episode's, and a film's
  among their topic's owner's, each limited to twelve, and a Topic Post's among its author's, with no limit, with
  `releaseTopicProfileOrders`, which returns the users whose featured items a topic's change released,
  `releaseTopicVideoProfileOrders` for the films of removed podcast episodes, and `releaseTopicPostProfileOrder` for a
  deleted post. `featuredOrder.ts` is the write and the release both share, and it writes the positions that changed in
  one statement. `topic_posts.home_order` and `topic_posts.profile_order` hold a Topic Post's two orders.
- `dailyTopicLimits.ts` — the daily Topics within each owner's plan limit, `isWithinDailyTopicLimit`, which the sweep
  and the calendar ask of each Topic, and the scans each owner has left today.
- `redisSubscriptions.ts` — the channels this process listens to, on one subscriber connection that subscribes them
  again after a drop. `redis.ts` publishes.
- `quotas.ts` — the derived per-user limits, and `loadUserAccess`, the one read of a user's role, plan, budget override,
  and admin block, which the api and the worker share. `memoizeUserAccessInRequest` memoizes an access row that another
  read joined in the request memo, so `loadUserAccess` sends no read of its own. `startOfUtcDay` and `startOfUtcMonth`
  are when a quota day and the month's spend roll over. `hasFullPodcastEpisodes` is true on a paid plan or for an admin,
  and the free plan gets short podcast episodes.
- `recordedSpend.ts` — the recorded spend. `toSpendByUserQuery` groups it by the user it bills, for the admin console
  and for many users' cutoffs. `monthlySpendDollars` reads a user's spend for the month on scans, chat
  turns, and podcast episodes, once per request through the request memo. `loadSpendSince` sums eight tables for one
  user, for one plan's users who are not admins (`toPlanUserIdQuery`), or for every user, and `toSpendCents` adds a
  recorded spend's kinds in cents. Owner-billed film rows in `spends` count as `podcastEpisodeDollars` by the UTC
  time incurred. The pre-release film cost, `topic_videos.cost - topic_videos.cost_in_spend_rows`, counts by film creation
  time. Other user-billed rows count as `otherDollars`. Rows with no user count as `platformDollars` in the all-user sum.
- `spends.ts` — `recordSpend` writes a dated charge. `saveTopicVideoWithSpend` records the user who pays, the podcast
  episode, kind, amount and date in the transaction that adds that amount to both film cost columns. The full
  `topic_videos.cost` serves display and the Reaper's zero-cost check.
- `scheduledScanReads.ts` — the reads of a scan Topic's schedule that the scan sweep and the calendar share:
  `isCompletedScan`, `loadRecordedScheduledSlotAts` (the slots each Topic's completed scheduled Scans recorded in the
  past month and a day), and `loadDailyScansCutoffOwnerIds` (the owners past the daily Scans cutoff, each result
  cached in Redis for an hour under the owner and the UTC month, and the owners Redis does not hold read together
  through `loadDailyScansCutoffPassedByUserId`).
- `scheduleChanges.ts` — `loadScheduleChanges`, each Topic's moves and skips of single Scheduled Slots dated a month
  and a day back or later, which the scan sweep, the Inspection sweep, and `inspectionEstimates.ts` read for the rule
  in `@carlnotes/contracts/scanSchedule`.
- `inviteLimits.ts` — the daily invite limit. `toAccountSignalWeight` is the age and reputation factor that the invite
  limit and a Finding's reaction signal share.
- `socialLimits.ts` — `countSocialWriteToday`, the flat daily count of an account's reaction saves and comment posts and
  edits in Redis, and `loadAccountSignalWeights`, each account's signal weight in two reads.
- `sharedComments.ts` — the comments a Topic's editors share with the podcast: the shared comment slots a Topic has for
  its next Podcast Episode, the share under a per-Topic advisory lock and its taking back, the links a shared comment
  queues in `comment_links`, what a Scan's scoring context and a Podcast Episode's script read, and the mark that frees
  a shared comment slot once a script read the comment.
- `monthlyBudgetCutoffs.ts` — the monthly budget cutoffs. `isMonthlyBudgetCutoffPassed` is true once the month's spend
  reaches the share of the budget where the plan stops a kind of spend: spoken questions, full podcast episodes, podcast
  episodes, daily scans, manual Inspections, or manual scans. The daily scans cutoff moves with the daily scans left
  this month, at the mean cost of `loadRecentScanCostDollars` over the scans not started by hand, with a weekdays topic
  charged only for the weekdays left, and `loadMonthlyBudgetCutoffs` returns every cutoff for the spend meter. The
  manual Inspections cutoff moves down by the scheduled Inspections left this month.
  `loadDailyScansCutoffPassedByUserId` checks the daily scans cutoff of many users in one set of reads.
- `inspectionChecks.ts` — `requestInspectionChecks`, which makes the next sweep check every Inspection Repository of an
  owner after a change to their plan or role. `topic_repositories.next_inspection_check_at` holds when the sweep checks
  a repository next, and null means the next sweep.
- `inspectionEstimates.ts` — an inspection Topic's estimate, its pick's default scaled by what its last three succeeded
  Inspections with their podcast episodes and topic videos cost against the sizes they read, and
  `loadScheduledInspectionCentsLeft`, the
  estimates of the scheduled Inspections left this UTC month of a user's inspection Topics that are not paused.
  `loadSucceededInspectionCosts` reads the totals and sizes that scale the estimate, which the workspaces read returns
  too. `countUncheckedInspectionFindings` counts the findings that an earlier Inspection left without a second check.
- `inspectionHistories.ts` — `loadInspectionHistories`, each inspection Topic's latest Inspections as the schedule and
  the calendar read them.
- `scanEstimates.ts` — `loadScanEstimateCents`, each scan Topic's estimate for one Scan: the average of its ten latest
  succeeded Scans that were not stopped, each with what it led to, else its owner's, else the default.
- `topicMonthCosts.ts` — the one read of a Topic's cost this month that the Topic page, the inspection Topic page, the
  feed, the activity page, and the calendar share: `toTopicCostSince`, its Scans with the Podcast Episodes and films
  they led to and its Inspections the platform did not sponsor, and `toScanCostWithPodcastEpisode`, one Scan's cost with
  what it led to, which the activity drill-down, the Topic page's history, and a Team's spend read.
- `fixPromptModelRecommendations.ts` — `loadFixPromptModelLines`, the model lines of an inspection kind and case in
  order of position, from one copy of the whole table cached a minute in Redis across replicas, which the Fix Prompt
  dialog and `read_fix_prompt` show, and `clearFixPromptModelLines`, which an admin's save and delete call.
- `dailySpendCutoffs.ts` — the daily spend cutoffs. `loadDailySpendCutoffState` reads the UTC day's free-plan spend
  (`loadSpendSince` with `billedPlan: "free"`, which leaves admins out) and the spend control settings, each through a
  one-minute Redis cache, and returns the unavailable state after a failed read, which passes no cutoff.
  `isDailySpendCutoffPassed` compares the spend with the podcast episodes, scheduled scans, or chat cutoff.
  `toFirstScanFilter` and `toWaitingScanFilter` derive a Topic's first scan and the waiting scans from the rows, and
  `isFirstScanWaiting`, `isManualScanWaiting`, and `isTopicFirstScanWaiting` return whether one owner's or Topic's Scan
  waits, and `isUserPastDailySpendCutoff` returns whether a free user is past a cutoff. While the unverified accounts
  switch is on, a free account that signed up with a password and has not verified its email waits for its first and
  manual scans, and `isUnverifiedAccountLimited` returns whether chat and voice reject it. Each setting defaults from
  Doppler (`PODCAST_EPISODES_DAILY_SPEND_CUTOFF_USD`, `SCHEDULED_SCANS_DAILY_SPEND_CUTOFF_USD`,
  `CHAT_DAILY_SPEND_CUTOFF_USD`, `FIRST_SCAN_DISPATCH_LIMIT`, `HOURLY_SIGNUP_ALERT_COUNT`, and
  `TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT` for a film's generated image limit).
  `loadSpendControlSettings` returns the settings with the switches, which an activity or a route reads: the pause on
  new podcast episodes, the pause on new films, and the home that shows featured items only. A failed read is reported
  and reads every switch as off, and a cached value from before a switch existed reads that switch as off.
  `countHourlySignups` counts the accounts the past hour created, for the worker's signup alert and the admin
  console's signups meter.
- `uncheckedImages.ts` — the unchecked images' rows. `saveUncheckedImage` writes a subject's unchecked image in the
  caller's transaction under a lock on the subject, and returns the unchecked image it replaces.
  `loadUncheckedImageForUploader` returns an unchecked image to its uploader alone, and never a published one, and
  `loadUncheckedImageHashesForUploader` returns the hashes of several kinds under one subject id the same way.
  `lockUncheckedImageSubject` and `withUncheckedImageSubjectLock` take a subject's lock and `lockTopicImageVisibility` a
  Topic's image visibility lock. `runUncheckedImageSubjectTransaction` runs the transactions that take a subject's lock
  one at a time in a process, because a publish inside one writes on a second connection.
  `loadTopicPublishedUncheckedImages` returns the published unchecked images under a Topic, and
  `saveUncheckedImagesUnpublished` unpublishes matching uploads in a batch. `loadUncheckedImagesToCheck` returns the sweep's next page,
  `isUncheckedImageStillStored` and `deleteUncheckedImageById` match an unchecked image by its id and upload time,
  `countFailedUncheckedImageCheck` raises an image's attempt count, `saveUncheckedImageReported` records that an image
  unchecked for over a day was reported, and `deleteUncheckedImage` drops an unchecked image. `publishUncheckedAvatar`
  in `avatars.ts` publishes an unchecked avatar only if it is still the one that was read.
- `avatars.ts` — the avatar writes the api and the worker share. `replaceAvatar` publishes a user's avatar, clears
  the unchecked one, deletes the objects it replaces, and refreshes the user's sessions. `saveUncheckedAvatar` names an
  upload on `users.unchecked_avatar_key`, which the session returns to its user alone, and leaves the published avatar.
  `replaceTeamAvatar` and `saveUncheckedTeamAvatar` do the same for a team, whose unchecked avatar is its
  `unchecked_images` row. `deleteUncheckedAvatar` deletes an unchecked avatar that will never be published. A save of an
  unchecked avatar clears the upload's pending deletion in its own transaction, so the upload's grace period never
  deletes an unchecked avatar.
- `sessions.ts` — the keys that Better Auth owns, written where the app changes a user outside Better Auth's routes:
  `refreshSessionUser` after a direct write to the plan, role, username, avatar, or invite access,
  `revokeUserSessions` from the Postgres tokens before an account's row is deleted, and `cacheSession` from the
  session update hook, so a session missing from Redis is stored at its next daily refresh. A revocation marks the
  user's sessions as revoked for an hour first, and `cacheSession` deletes what it stored for a marked user, so no
  session is cached again while an account closes. The worker reaches `refreshSessionUser` through `avatars.ts` if
  the sweep publishes or deletes an unchecked avatar. `deleteExpiredSessions` deletes up to 1,000 expired sessions a
  sweep.
- `worstCaseMonthlySpend.ts` — `loadWorstCaseMonthlySpend`, the parts of the admin console's worst case free-plan spend:
  the sum of the monthly budgets of the free users who are not admins, each override in place of the plan's, and the
  signups of each of the past 30 days from one grouped query.
- `podcastFeedCache.ts` — the Redis keys of a Topic's rendered podcast feeds and film feeds, and
  `deletePodcastFeedCache`, which clears both and which a publish, a removal, a rename, or a finished film runs.
- `requestMemo.ts` — the reads one request repeats, its user's access, each topic role, and its monthly spend, kept
  in the request's async context. The api opens a memo for every request, the worker one for each podcast episode plan
  and each sweep's limit reads, and outside a memo every read goes to the database. A GET request also opens a row
  memo (`runWithRowMemo`), where `memoizeRowsById` reads each row of a table once a request and reads only the ids it
  has not read yet.
- `queryTracing.ts` — counts each statement a request sends and traces it under the request's span, and counts the
  request's cache hits and misses with the keys that missed, which `redis.ts` reports to it. A write statement clears
  the memo of the request that sent it. `countRequestStatement` is the one count, which the connection pool stub
  calls too, so a test's queries count the way real ones do.
- `dailyCountBuffer.ts` — the Redis day buffer of the view and play daily-counts: a view once per person, item, and UTC
  day, and a play once per person, podcast episode, and format in five minutes, each row's count in one hash and its
  people in one HyperLogLog sketch until the worker's minute sweep takes them into Postgres. A person is counted under a
  keyed hash of their viewer element, so no user id reaches Redis or a saved sketch, and nothing is counted without
  `BETTER_AUTH_SECRET`. `returnDailyCountEntries` returns whether Redis put a failed batch back, and
  `countFailedDailyCountSweep` and `clearFailedDailyCountSweeps` keep the count of sweeps in a row that failed one.
  `redisFakeDailyCounts.ts` holds its scripts for the Redis test fake. `viewerSketches.ts` merges and counts groups of at most 100 sketch keys per Redis command.
- `dailyCountPlaces.ts` — the place of a daily count row: `toPlaceKey` names a place by a hash of its values, or
  `unknown` for no place, and `toPlaceColumns` and `toDailyCountPlace` turn a place into a row's place columns and back.
- `dashboardAiSummaryBudget.ts` reserves and settles the UTC day’s shared Dashboard spending in Redis. `claimDailyJob` in
  `jobLease.ts` lets one worker initialize a UTC day. Losing the hash blocks paid notes for the rest of that day.
  The public build finishes before subject requests may spend. `redisFakeSpendReservations.ts` mirrors those operations in tests.
- `dashboardSnapshotRows.ts` — deletes whole Dashboards' snapshots, which a rebuild, a closed account, and a deleted
  team share, since a snapshot's subject has no foreign key. Each delete first starts a new snapshot generation in
  Postgres, and a build that read the old generation before it loaded the daily counts writes nothing. A publication's
  rebuild starts a generation through `startDashboardSnapshotGeneration` with no delete.
- `teamMembers.ts` — counts a team's active members, which the api and the worker share.
- `redisFakeServer.ts` — the fake Redis server behind `redis.test.ts`, `redisRateLimits.test.ts`, and
  `redisGauges.test.ts`: in-memory clients that connect, drop, subscribe, and deliver published messages, with the
  reconnect delays shortened to nothing. `startFakeRedisStore` builds the store's clients on a fresh one, and
  `toEveryTimerInstantSetTimeout`, which the billing tests share for the key reissue's retries, runs every timer at
  once.
- `redisFakeViewerCounts.ts` — the viewer count commands that the fake server and the client stub both handle: the add
  and take scripts, `PFADD`, `SADD`, `PFCOUNT`, `PFMERGE`, `EXISTS`, and the counter read, each counter held as an exact
  set.
- `redisFakeSpendReservations.ts` — the spend reservation commands that the fake server and the client stub both
  handle: the reserve script and `ZREM`, each sorted set held as its members and their scores.
- `redisClientStub.ts` — the Redis client stub that the tests share. `stubRedisClient` swaps the store's clients for
  in-memory fakes over one map and returns the map, and `stubUnreachableRedisClient` swaps them for clients that never
  connect. `restoreRedisClient` puts back what a test run starts with: Bun's own clients if the run sets `REDIS_URL`,
  and clients that never connect if it does not. `scripts/testPreload.ts` calls it before the first test, so a run
  without `REDIS_URL` never reaches this machine's Redis. Only tests and that preload import it.
- `quotaTestFixtures.ts` — `withSpendQueryRows`, the stubbed rows that the quota and monthly budget cutoff
  tests share: an access row and each table's spend sum. Only tests import it.
- `dailySpendCutoffTestFixtures.ts` — `DEFAULT_SPEND_CONTROL_SETTINGS` and `toDailySpendCutoffState`, the built-in spend
  control settings and a loaded cutoff state that the daily spend cutoff, scan queue, and scheduled Topic limit tests
  share. `EMPTY_OVERRIDES_ROW`, `UNVERIFIED_SWITCH_ON_ROW`, `SPEND_CONTROL_ENV_NAMES`, and `stubCutoffQueries`, which
  returns each cutoff read's rows from the stubbed database, are what `dailySpendCutoffs.test.ts` and
  `dailySpendCutoffWaitingScans.test.ts` share. Only tests import it.
- `schemaTestFixtures.ts` — `migrationsDirectory`, `initialSql`, and `allMigrationsSql`, the migration SQL that
  `schema.test.ts`, `chatSchema.test.ts`, `podcastSchema.test.ts`, `socialSchema.test.ts`, and `migrationRules.test.ts`
  read. Only tests import it.
- `connectionPoolStub.ts` — the connection pool stub that the tests share. `stubConnectionPool` returns the rows that
  a test picks for each query, records each query sent, counts each one toward the running request, and runs a
  transaction's callback on the stubbed client. `restoreConnectionPool` puts the pool's own query and the client's own
  transaction back, `toTableRow` builds a row in a table's column order, `toNamedRow` builds one in the order of the
  columns that a query selects, from values under their database names, and `toTableUpdates` picks one table's updates
  among the queries sent. The free, plus, and admin access rows
  and `toSpendSumRows`, a spend sum's row from the dollars given for each table, are what the spend tests return.
  `toAdminGateRows` returns the access row for the admin gate's users read, `toAccessRows` returns admin-1's row as an
  admin's and anyone else's as a free user's, and `toSqliteRows` runs a stubbed query on an in-memory SQLite database.
  Only tests import it.
- `contentFilters.ts` — the read filters that decide what one user sees: `toNotUserBlockedAuthorFilter` for rows by a
  user they blocked, `toUnreportedFilter` with `OPEN_OR_CLEARED_REPORT_FILTER` for subjects they reported, and
  `toTopicRoleFilter` for the topics they own or a team of theirs holds, and `toTeamHoldsTopicFilter` for whether a
  team owns a topic or holds a share of it. Reactions and comments use `toNoUserBlockBetweenFilter`, which hides an
  author in a user block with the user in either direction, `toNotAdminBlockedAuthorFilter`, and `hasUserBlockBetween`.
  `toVisibleAuthorFilter` joins the two filters for `commentRows`, `reactionRows`, `sharedComments`, and
  `reactionSignals`. Each takes its ids or columns, so the api's reads and the pipeline's topic scan email and push
  recipients import the one copy.
  `isNotExplainerTopicPost` leaves the explainer Topic Post out of a list that spans Topics, in a query that joins the
  Topic.
- `topicKindFilters.ts` — the kinds of Topic as SQL filters, built from the definitions in
  `@carlnotes/contracts/topicKinds`: `scanTopicFilter`, `inspectionTopicFilter`, and `editableSourcesFilter`, the kinds
  whose Sources a person edits. A trigger fills `topics.topic_kind` for a row that the previous release writes, and two
  check constraints tie the kind to `inspection_kind` and `package_skill`. `topicKinds.integration.test.ts` checks both,
  and that a second Open Source Releases can't be inserted.
- `inviteFilters.ts` — `loadUserEmail`, `toRecipientFilter` (the rows that name a user by account or verified address,
  in two columns of any table), `toInviteAddressedToUserFilter` (the invitations among them), and
  `toPendingTopicInviteFilter` (the topic invitations still waiting for an answer). Each takes one loaded user, or
  `JOINED_USER_INVITE_ADDRESS`, the joined `users` row's own columns, for a read of
  many users at once.
- `topicTransfers.ts` — the filters of `topic_transfer_offers`, which has one row for each offered Topic:
  `isOpenTransferOffer`, `toTransferNoticeFilter` (the offers on a person's Activity), and `toNewTransferNoticeFilter`
  (the ones that count). A trigger renews the badge versions of both people with every write to the table.
  `toInspectionStartedAfterTakeoverFilter` leaves out the Inspections from before the last takeover of their Topic, and
  `toTopicVideoBilledUserId` is the user who pays for a film: whoever its podcast episode bills, or the Topic's owner
  after a takeover. Both read `topic_repositories.taken_over_at`, because an accepted offer is deleted with either
  account.
- `noteBadges.ts` — `loadNoteBadges`, the unread edit and comment counts on each note a user may see, `loadNoteCounts`,
  the same counts summed for many users in one grouped read, and `saveNoteRead`, the read time that clears them.
- `unseenCommentMentions.ts` — the cached read of a user's unseen Comment Mentions: `toUnseenCommentMentionsKey`, its
  Redis key, `clearUnseenCommentMentions`, which deletes the cached reads of the users given, and the reads of the
  users that a Comment's thread, an author's Comments, a Topic's Comments, a Topic Post's Comments, or some Podcast
  Episodes' Comments mention, each for the write that clears them. The api and the pipeline's Podcast Episode removal
  both clear through it.
- `updateCounts.ts` — `loadUpdateCounts`, the update count of each of many users in four grouped reads: their unseen
  chat mentions, unread note edits and comments, pending topic invitations, and news about offers of an Inspection,
  which each push sets as the app icon
  badge, and `toUnseenChatMentionFilter`, which the api's chat mention reads share for one user.
- `updateCounts.smoke.ts` (`bun run smoke:update-counts`) — seeds a member of two teams, a member who blocked an
  author, a person on no team, a person with an unverified address, and a waiting request to join, and proves that
  the grouped count of all five equals each one counted alone and that the note part equals `loadNoteBadges`. It
  deletes its rows at the end.
- `pushDevices.smoke.ts` (`bun run smoke:push-devices`) — inside one rolled-back transaction, proves that ending a
  session or closing the account deletes its push devices, that a repeated send for one event, recipient, and phone
  breaks the unique index, that a send whose event does not match its kind fails the check, and that retiring a phone
  keeps its sends with no phone.
- `chatTurnShapes.smoke.ts` (`bun run smoke:chat-turns`) — inserts a row of every chat turn kind, each chat proposal
  shape, and every mismatched shape inside one rolled-back transaction, proving each check constraint rejects a row
  whose columns do not match its kind.
- `CHAT_ROOM_SUMMARY_AND_ATTACHMENT_TEXT_COLUMNS` lists the Team chat room summary, Topic attachment context, kept chat context and
  raw text, and chat room attachment context. These columns use `encryptedText` with ciphertext checks. Supply every
  context explicitly, including empty text. Raw text can be null. Migration and rotation authenticate every non-null
  value and stop on plaintext, a missing key or a damaged frame. Use release one for any outstanding conversion.
- `protectedFiles.ts` authenticates a bounded Topic file or protected WebVTT before a read. `isCaptionEncryptionRequiredSql`
  checks the episode's Inspection. `encryptedObjects.ts` pages through saved file keys and replaces a file only if
  its ETag still matches the version read.
  `inspectionRetention.ts` clears Inspection content under the Topic delete lock. Migration and rotation use the same
  field policy for orphaned rows. Add a retention decision and a test for each new Inspection column.
- `encryptedColumns.ts` lists every column of the encrypted types in `ENCRYPTED_TYPE_COLUMNS`, and every column that
  holds ciphertext, those and the chat and Personal sources columns that their code encrypts, in `ENCRYPTED_COLUMNS`.
  `encryptPlaintextColumns` converts older Inspection and podcast columns, with
  the length checks that a ciphertext outgrows dropped while it runs and added back `not valid` for the migration that
  drops them. `rotateEncryptedColumns` encrypts again under the ring's first key every value of any encrypted column
  that another key or the `enc1:` format encrypted. Both write one statement per batch, to each row that still holds
  the value that was read. `encryptedObjects.ts` has `rotateInspectionObjects`, which does the same for the inspection
  snapshots and checkpoints, those stored before they were encrypted included, and uses the original ETag to prevent overwrites during rotation. It skips a running Inspection's
  checkpoints. `scripts/rotate-encryption-keys.ts` runs these steps behind `bun run encryption:rotate`.
- `databaseTarget.ts` checks the live database, Neon branch and checkout before `migrate.ts` writes.
  `setupWorktreeDatabase.ts` creates a branch and configures Doppler outside Git with `bun run db:worktree`.
  `checkSchemaDrift.ts` uses `migrationHistory.ts`, `replayDatabase.ts` and `schemaReport.ts` for local replay and the
  live read-only report. `copyDevelopmentDatabase.ts` and `developmentTables.ts` copy and verify the allowlisted archive
  and clean development databases using `ARCHIVE_DATABASE_URL` and `DATABASE_URL`.
- Migration 0262 copies the parent Comment's author onto replies and the reacted-to Comment's author onto reactions. Insert triggers cover both releases. `migrate.ts` backfills both after the schema changes commit. Deleting a Comment deletes its replies and reactions.
- `inspectionTestCredits.ts` fills the test credit flag from encrypted proofs. A null flag still requires a check.
- `journalPaths.ts` signs evidence paths within each repository pool and backfills them 100 at a time. A read checks legacy rows and verifies each decrypted path.
- `inspectionPackagePaths.ts` fills the package exclusion flag from encrypted finding paths. Refresh this flag when the file policy changes.
- `inspectionServerNames.ts` indexes each finding’s opaque placeholders with separately encrypted names. The comparison writes both inside one transaction. Migration fills missing entries in batches.
- `migrate.ts` verifies converted text, encrypts older columns, applies pending migrations, then sets the role's
  `statement_timeout` to 30 seconds, which the connection pooler's server connections take as the role's default, so a
  runaway query is cancelled instead of holding a pooled connection. A migration that needs longer puts
  `SET LOCAL statement_timeout = 0` first in its own SQL. `seed.ts` has the dev stub data, which `apps/api/seed.ts`
  runs behind `bun run db:seed`. The Smoke workflow runs
  `bun run db:prepare:smoke` against its own empty pgvector database.
- Schema changes edit the domain's file in `schema/`, then `bun run db:generate` writes the migration (offline, no
  doppler) and `bun run db:migrate` applies it (its script already runs under doppler). Never
  hand-edit an applied migration. `migrations/` is generated; never read it for the schema.
- A new index on a table that already has rows is built by hand in production first, with
  `CREATE INDEX CONCURRENTLY`, because every pending migration runs in one transaction and a plain build blocks the
  table's writes. Its migration opens with `SET LOCAL lock_timeout = '3s'` and declares the index with
  `IF NOT EXISTS`, as `0187_launch_hardening.sql` and `0188_episodes_published_at.sql` do. The steps and each such
  statement are in the deployment guide's
  [An index on a table that already has rows](../../apps/docs/deployment.md#an-index-on-a-table-that-already-has-rows).
- All Postgres access goes through Drizzle here; no `Bun.sql`, `pg`, or raw clients anywhere.
- Imports: `@carlnotes/server` and `@carlnotes/contracts` only; never `emails`, `models`, `pipeline`, or an app, which
  all come after it.
- Tests: `bun test packages/db`; `*.smoke.ts` run under `doppler run`.

`authorization.ts` owns the shared capability gate. `topicViewAccess.ts` shares Topic visibility rules between single
and paged reads. `topicScanAuthorization.ts` checks monthly spend, Topic limits and manual scan eligibility.
`topicPermissions.ts`, `topicSubscriptions.ts`, and `findingPermissions.ts` supply its existing visibility,
subscription, and collection grant rules; the API keeps compatibility exports. `notificationAccess.ts` pairs each recipient with the Topics and Findings checked by `loadNotificationTopics` and `loadVisibleNotificationFindings`. `toPersonalSourcesTopicFilter` in `topicPermissions.ts` is the
editable Topics less every inspection Topic, which every Personal sources read files into. `toOwnedDailyTopicFilter` in
`dailyTopicLimits.ts` is the one count of a user's daily Topics for the gate and the sweep, and it leaves out every
inspection Topic. `isOverRepositoryLimit` in `inspectionPlan.ts` counts the distinct repositories of a user's inspection
Topics. `personalSourcesAuthority.ts` adds the sender isolation within normal Topic edit authority and preserves cleanup
after downgrade. `schema/podcast.ts` stores encrypted segment drafts while a script is unfinished. `schema/personalSources.ts` stores encrypted Personal sources items, derived context and lasting
activation, queue claims, retry identities, daily confirmation counters, API-key digests, encrypted private annotations
and pending replies, durable mail confirmations, and summarization spend. Composite references keep each entry's Source,
Topic, and sender consistent.

`store.ts` exports the podcast audio URL lifetime beside its signer so the API reports the same expiry it signs.
`toDashboardShareImageKey` names a Dashboard page's share image by the public snapshot ID and summary hash.

`topicSourceCapacity.ts` enforces the ten fetched Sources under the Topic lock. Personal sources do not count toward
that limit.

`personalSourcesMigration.ts` assigns legacy Sources to their original sender and encrypts legacy generated
explanations/reports before clearing shared text. `db:migrate` runs it after generated schema migrations.
`findingPersonalAnnotations.ts` reads annotations by authenticated sender and current Finding visibility. Context and
receiving Source identity are per (Topic, sender); edit authority permits contributions but never widens private reads.

Email confirmations retain replay identity and temporary encrypted reply snapshots. `personalSourcesEmailChoices` stores
provider/thread references and encrypted Topic choices only, without email bodies. Sender-owned choices support
same-thread number/name replies, disappear after successful selection, and cascade on account deletion.

`personalSourceEntries.ts` also reads bounded waiting links for a send confirmation after Topic authority, exact
entry/Topic/sender matching, send-origin, and retained-entry checks. It reuses durable link outcomes and stored page
titles.

Personal sources items, private summaries, and annotations have no automatic expiry. Their content remains encrypted
until explicit deletion. Released read contracts retain nullable expiry fields as null. Optional conversation URLs
survive the MCP picker outside matching and open from the shared AI sender label; missing references remain plain
labels.

Topic Posts beyond their tables: `quotas.ts` holds `loadDiscussionRegenerationQuota`, and `recordedSpend.ts` sums a
discussion's cost into the month's podcast spend. `topicImages.ts` holds `isImageReportedByUser`, which a Topic's and a Topic Post's image both
read, and `loadTopicPostImageUrlsByPost` for the admin's reports. `topic_posts.image_updated_at` is when a post's image
last changed, which a reporter's hidden image compares against. `sharedComments.ts` reads a post's shared Comments for
its discussion and, for one reader, its chat. `store.ts` holds a discussion's audio key, the key of its recorded speech,
`toTopicPostDiscussionSpeechKey`, which exists only while the discussion records, and `loadUploadKeysInGrace` and
`clearPendingObjectDeletions` for a post's body images. `quotas.ts` holds `loadTopicPostBodyImageLimits`.

`schema/topicMemories.ts` stores Topic Memories, year or month or day event dates, each rater's feedback, and exact
decision records. `topicMemoryGroups.ts` computes reversible groups within the same subject, claim type and value.
`toUngroupedTopicMemoryCount` in `topicMemories.ts` counts singletons in the Scan read. In the same snapshot,
`loadTopicMemoryGroupCount` adds the matching groups in batches of 50 complete keys. Journal pages fetch full
rows for their leaders and members alone. `topicMemories.ts`
applies access filtering before grouping, and `loadRankedTopicMemories` in
`rankedTopicMemories.ts` selects a bounded set of ranked claims for prompts.
`topicMemorySelection.ts` binds Topic chat to a live grant and Scan review to the billed Scan and current owner.
It checks both observations and each linked Finding against activation before grouping. It returns eligible rating
flags, up to five public citations and one similarity score per input embedding. The pipeline supplies the public Finding predicate.
The Topic's owner may rate every active topic memory, and so may a leader of the team that owns the Topic while the
owner is an active member of it. A team that only holds a share of the Topic never rates. `canRateTopicMemories` in
`findingPermissions.ts` is that rule, behind the `topicMemory:rate` capability, and `topicMemoryRaterCanRate` in
`topicMemories.ts` is its SQL form: the correction, the prompt notes, and the saved mark count a rating only while its
rater may still rate. The Topic lock protects concurrent feedback writes. A page request past the grouped count returns
the current last page in the same read. Each rater reads their own saved note.
`inspectionFieldNoteFeedback.ts` rates an inspection Topic's field notes by the same rule. `toRaterCanRate` in
`topicMemories.ts` is the shared SQL, and a thumbs-down with no note sets a field note's status to rejected.

Topic memory subject aliases are private to a Topic. `schema/topicMemories.ts` stores canonical names and aliases with a linked public Finding.

`topicVideoAnimationQuota.ts` locks the owner when reserving an eligible picture for the UTC month across their films. Reservations mark whether they use the plan allowance so a released slot can fund another picture even when an admin has paid for extras. Removing a film keeps its monthly slot. Deleting the episode row clears the reservation’s episode reference. Removing the account clears its reservations.

`topicMemoryFeedback.ts` checks the rater under the Topic lock and saves the vote and optional note together, the note
on one line. A thumbs-down with no note rejects every statement of the fact that the Journal groups with the rated one.
A Journal page item carries the caller's own rating and note from the statement they rated, with that statement's id, so
a newer statement of the fact never hides them, and a correction on any statement marks the item and reaches the prompt.

## User storage

`userStorage.ts` counts a Resource once per owner and adds both kinds of uploads. Migration 0265 marks owners
for refresh on Finding, Resource, upload and ownership changes. The migration job backfills legacy byte lengths
in batches. Both the sweep and the admin table refresh changed owners under row locks before reading totals.

## Layout badge caches and film keys

`badgeCache.ts` reads the account and shared versions, active Team versions and the reports version for an admin in one query. Migration 0268 updates each affected account once per mention, membership or subscription statement. Migration 0269 keeps previous readers current until `TEAM_NOTE_BADGES_ENABLED` enables owner and Team scopes after reader rollout.
Postgres changes the versions in the same transaction as access or content changes. Redis stores the results.

The film cleanup keys include each poster's page, list and thumbnail WebPs at both densities.

Published episodes keep their opening music end and closing music start in `episodes.music_bounds`. The podcast schema’s `recent_updates_video_recordings` rows hold each claimed intro or outro, its transient paid speech and its expiry. The two recording kinds in `recordedSpend.ts` charge the listener’s podcast budget or the platform for a visitor.

The API and recording worker read the same audience through `topicUpdatesScope.ts`, `topicUpdatesGroups.ts`, `profileReadAccess.ts`, `memberTeamTopics.ts` and `teamPageAccess.ts`. The same `podcastEpisodeFilters.ts` governs episode reads and playable chapters. `recentUpdatesVideoChapters.ts` reads eligibility and music-free ranges. Film, caption and chapter-start requests look up the requested chapter's Finding and check its newest eligible narration. `recentUpdatesVideoWindow.ts` signs the reader’s selected window. `recentUpdatesVideo.ts` selects the newest narration per Finding and up to 600 chapters in playback order. The spoken names still cover the full window. Both clients of the recording key use that same selection for a Play press or a spoken bookend.

`schema/dashboards.ts` also declares `platform_dashboard_snapshots`. `platformDashboardSnapshots.ts` locks its two window rows in order, advances their generation on changes, and retains their date when withdrawing their public bodies. Platform Dashboard reads select just the requested series.

Dashboard snapshot generations live in Postgres. The source-table withdrawal triggers clear both platform windows in the transaction that changes public eligibility.

`encryptedColumnTypes.test.ts` checks the encrypted types in `schema/columns.ts`. Keep tests outside `schema/` because Drizzle loads every TypeScript file in that directory when generating migrations.

## Telemetry

The two nullable numeric documents in `schema/inspections.ts` hold stage milliseconds and source read observations. Keep internal offsets out of aggregates. Generate changes through Drizzle.

## Inspection reports

`inspectionMedia.ts` checks repository access, the payer and that nobody took the Topic over since the Inspection's
start, for recordings. A queued script also rechecks the plans of the Topic's owner and of the payer before each
dispatch. `inspectionDispatchLimits.ts` allows sibling chapters from one edition and blocks unresolved attempts for the
same position across model routes. It also lets the finder, file read and analysis requests of one batch hold
reservations beside each other. In `inspectionModelCalls.ts`, `closeInterruptedInspectionAttempts` closes the platform's
requests that an earlier attempt, or an Inspection that this one continues, left open, for the roles in
`repeatableInspectionCallRoles`: the finding pass, the architecture read, the checks and the titles. It keeps the holds
of the finding pass in the committed amount. Each row remembers its hold in `unbilledHoldCents`, so a bill that arrives
late replaces it. `saveInspectionAttempt` closes a request marked `isResponseLost` the same way if the platform pays for
it. The owner is never charged for such a request, nor for a closed one outside the finding pass whose answer arrives
late. The `MAX_LOST_RESPONSES`th one of an Inspection stays open and ends its pass, and so does each one on a customer's
key. `hasBlockingInspectionAttempt` finds such a request, because no other Inspection can continue one that has it.

For an Opus retry, `inspectionDispatchLimits.ts` checks the earlier receipts under the Inspection lock.
Only a confirmed, settled 5.6 rejection can admit the next request. A successful or unresolved receipt blocks
another charge. `inspectionModelCalls.ts` records a customer retention rejection in `recoveryMetrics`.
`inspectionExecution.ts` keeps the original billing pin and restricts later dispatches to an eligible 5.5
deployment on that connection. No account setting changes.

`inspections.findingBudgetCents` pins the finder ceiling before dispatch. Null keeps legacy execution compatible. `stopRequestedAt` and `findingEndedAt` fence new finder calls without canceling finishing work. `inspectionDispatchLimits.ts` checks pending and settled finder commitments under the same lock. `inspectionModelCalls.ts` replaces each pending hold with the settled receipt once. `finderCommittedCents` keeps the exact sum and starts null so older rows can rebuild it. A new row starts at −1 until admission. Zero means the finder has no allowance left and the report can still finish. `inspectionEstimates.ts` separates the finder from report and media costs and filters comparable complete reads. Keep subject counters in finding usage and source locations in encrypted steps.

`schema/inspections.ts` owns the private `inspection_steps` and `inspection_reported_findings` tables. The cursor, result pages, reported issues and omission details rotate through `encryptedColumns.ts`. Deleting a Topic cascades through temporary data. `inspectionRetention.ts` strips report and delivery details from retained accounting. The worker expires temporary data after 90 days. `index.ts` retries scoped standalone queries or whole Drizzle transactions. `store.ts` retries remote I/O within the same 60-second window and resumes streams only against the same object version.

Migration 0245 sets Claude Opus 5.6 as the default for new Topics and leaves saved choices and baselines intact.
New Inspections keep their platform reader in
`inspections.pinnedInspectionModel`. `inspectionExecution.ts` uses that pin before the Topic’s current choice.
`inspectionBillingPin.ts` reads who pays for an Inspection and the grant that a customer's key gives.
`loadInspectionPayer` reads the choice of the Topic's owner between the platform's models and an own key.
`loadInspectionBilling` adds the billed user, who is whoever starts the Inspection on the platform's models and else the
Topic's owner. `isInspectionCoveredByPlans` in `inspectionPlan.ts` checks the plans of both.
Customer grants retain their provider and credential pins.

`schema/inspectionFileNotes.ts` defines the encrypted notes and their snapshot links.
`inspectionFileNotes.ts` claims inputs. `publishFileNotes.ts` stores encrypted notes in groups of 100 with the step receipt. The source links
hold the expiry of each authorizing snapshot. Keep owner and numeric repository checks on hits and publication.
`retireFileNotes` checks removed links in the same transaction. `sweepUnlinkedFileNotes` advances one page for links removed by repository cascades.
`releaseFileClaims` ends the claims on files that an Inspection has given up. A claim and a publication lock their rows
in digest order, so two Inspections of one repository never block each other.
Replay the shared Inspection reads migration only against an isolated database before release.
`copyFileNotes.ts` copies the notes that a handed-over Inspection's baseline needs to its new owner, in batches outside
the takeover's transaction, and `hasEveryNoteCopy` checks inside it that none is missing. A copy keeps its expiry, so a
takeover never extends the 90 days. It has one link for each Topic, the one that ends last. In the day after an offer's
end, the sweep's `deleteLeftoverNoteLinks` deletes the former owner's links and those of the copies for a takeover that
never happened, 10,000 in each statement, and keeps those of an open offer.

`schema/packageSkills.ts` keeps package assignments, immutable Skill entry revisions, extraction holds, coverage lines with separate disproved, refused and untestable outcomes and one scheduled publication per package. Use skillPackageKey for the name columns and keep the pair in JSON. Existing npm keys remain unchanged. The guarded release job calls `prepareSkillIndex.ts` before its transaction to build and verify the assignment index concurrently for existing installations. The assignment index on `skill_extractions` keeps each coverage read scoped to the package, Topic and generation. The newest outcome for a guide URL, version and change line replaces earlier attempts. A coverage line records the two repair attempts independently. Keep the verified public excerpt and mark incomplete calls separately. The guide job key includes the registry, package and writer revision. Removing a Topic detaches its receipts so reassignment preserves the budget and completed work. The Topic stores a read projection and version for optimistic edits. During a branch move the publication head records the old and proposed SHAs separated by a colon. After reconciliation it holds only the observed head.

`findingSkills.ts` ties a Finding to a Skill through `findings.package_key`: `loadSkillTopicsOfFindings` returns the
Skill Topic of each Finding whose package has one, and `hasPublicSkill` is the same rule as an SQL filter. Two keys name
one package across Go's major suffixes. On Open Source Releases `findingPermissions.ts` lets only an admin rate.
`adminSkills.ts` loads the admin console's rows: the changes that each Skill still lacks, the waiting publications and
the entries that an admin can retire.

No code reads `resources.engagement`, `findings.viewer_count`, or `package_skills.next_release_check` with its index
`skill_release_due` any more. The release after the one that adds `topics.topic_kind` drops them, together with the
trigger and its function `fill_topic_kind`.

## Inspection Skills

Migration 0273 changes the entry page revision on insert, delete and payload rewrites. The numbered page cache holds counts, byte lengths and offsets for 15 minutes. Encryption key rotation leaves the summary revision alone.

Migration 0272 keeps the public Skill catalog version on a single row. Each relevant writer locks it before recomputing the digest. Quote reads fall back to the same SQL function when the row is missing.

Migration 0271 stores current coverage counts on each package assignment. Statement triggers lock the affected packages in name order and count the latest outcome per guide, version and line. The Admin table reads only matching generations and Topics. Migration 0284 counts the latest completed guide and later Scans for both Admin and the public count. Completing a replacement guide refreshes the stored total even with no new lines.

`packageSkills.ts` shares the confirmed proof and published revision query with the Skill Topic. Read assignments again before linking a Topic. Store the version, commit, references and recoverable partial pairs in encrypted `inspections.skills_used`. Store accepted citations in encrypted `inspection_findings.skill_entries` and migration entries in encrypted upgrade rows. Keep ciphertext checks, rotation and retention in step with both fields.
