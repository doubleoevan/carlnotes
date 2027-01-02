# packages/server/

`inspectionProviderProbe.ts` sends a single encrypted invocation to the private LiteLLM adapter.
`invokeInspectionChat` reads the same response envelope for a single result. For streams the associated data is the
request nonce followed by the zero-based frame number as eight big-endian bytes. A missing authenticated end,
a timeout or a failed frame ends the turn. Only the adapter contacts the selected provider.
The adapter exposes a schema enforcement or data retention rejection only with its matching HTTP status.
Keep provider errors and account details inside the credential process.

`resendInbound.ts` verifies raw Svix webhook bytes and retrieves bounded text from Resend's fixed receiving API.
`personalSourcesEmailContent.ts` extracts text and safe links with Bun's HTMLRewriter and trusts only receiver-computed
authentication for manual forwarding. `personalSourcesEmailTestFixtures.ts`
provides synthetic provider payloads and signatures for server, pipeline, and API tests.

`personalSourcesSettings.ts` reads `PERSONAL_SOURCES_RECEIVING_ENABLED` and `PERSONAL_SOURCES_EMAIL_ENABLED`, both disabled by default. Enabled email requires a valid mailbox in `RESEND_FROM_EMAIL`, with or without a display name. Receiving, setup, reply text, and outgoing-email Reply-To share that mailbox. `personalSourcesEmailReplyContent.ts` recognizes replies delivered to Carl and strips quoted history before link extraction. Rich replies derive text from stripped HTML so a flattened plain-text alternative cannot restore quotes; paragraph boundaries preserve first-line Topic hints. Plain-text-only replies use their quote separators. Manual forwards retain their forwarded body.
These switches stop new content only. Reads, deletions, revocation, expiry, and lasting privacy guards stay active.

`suggestedReplySettings.ts` reads `SUGGESTED_REPLY_CHATS`, the suggested reply's rollout: unset or `all` for
every private chat, `new-topic` for the new-topic chat alone, or `off` for none, and anything else throws.
`isSuggestedReplyOn` answers for one chat. `apps/api/index.ts` reads the setting at start.

`githubApp.ts` checks the GitHub App identity and webhook signatures, verifies OAuth access and mints scoped installation tokens. Only the app’s configuration error code may reach the log.

`githubPublicSettings.ts` reads `GITHUB_PUBLIC_TOKEN`, the GitHub token granted no permission that the pipeline's
repository reader sends: `readGitHubPublicToken` returns it trimmed, or null if it is unset or empty.

`@carlnotes/server`, the server-only part of what every server module shares: everything that reads `Bun.env`, a Node
built-in, or a server SDK, and the package every server package imports. `@carlnotes/db`, `emails`, `models`, and
`pipeline`, `apps/api`, and `apps/worker` import it; it imports `@carlnotes/contracts`, `@sentry/bun`, and
`posthog-node`.

`edgePurge.ts` is the Cloudflare purge by cache tag that the api sends after a team deletion, a topic deletion, or a
visibility change, and the worker after an account close or a public topic's image changes. A missing zone id or token
skips it, and a failed purge is reported and never fails the write. `toUserAvatarCacheTag` and `toTeamAvatarCacheTag`
name an avatar's tag. `purgeEdgeCacheTagsWithDeferredRetry` sends a rate-limited purge's retry in the background, and
`waitForPendingPurgeRetries` is how a stopping process waits for it. A purge of more than 30 tags is sent as several
requests.

`monitoring.ts` starts Sentry in the api and the worker and sends the error reports and the threshold warnings.
`monitoringTracing.ts` defines what tracing reads and writes: the traces sampler, a request's transaction name and
measurements, and the stage and query spans. The send-time redaction every outgoing event passes is `redactEvent` and
`redactTransaction` in `monitoringRedaction.ts`.
`reportError` sends one stage's one error ten times an hour and skips the rest, and the next hour's first report says
how many were skipped. `monitoringReportLimits.ts` holds that limit, and its `limitReportsBySlot` makes each report and
threshold warning of a process take a slot before it is sent, which the sweep's cron run sets because its hourly counts
start from zero on every run, and `shutdownMonitoring` waits for a report still asking for its slot before it flushes.
`clearReportHistory` forgets what a process has reported, for a test that runs as two processes. `exitOnFatalError` logs
and reports an error that stops a process, waits for the report to send, and exits with code `1`. Every report is tagged
with the release
`toSentryRelease` reads, the deployed commit. `cronMonitoring.ts` sends a
scheduled job's check-ins to its Sentry cron monitor: `startCronCheckIn` when the job starts and `finishCronCheckIn`
with its result and duration. `runtimeGauges.ts` logs a long-running process's connection pool and event loop delay once
a minute under its name, `api`, `web`, or `worker`, reading the delay from the histogram in `eventLoopDelay.ts`. A
stalled event loop warns from the api and the web service alone. Each line's `instance` field names the replica by
its host name, so the replicas' lines can be told apart. `analytics.ts` holds the PostHog clients: `trackEvent` for the
user events keyed to a user, `trackBotEvent` for the bot events keyed to a bot's or an app's name, and `toBotCapture`;
the event types are `@carlnotes/contracts/analyticsEvents`. `webBillingClient.ts` returns the web billing client that the api's
billing and the pipeline's billing projection call. `appUrl.ts` reads the app's base url from `BETTER_AUTH_URL`:
`appUrl()` falls back to the local dev server, and `appBaseUrl()` is undefined if unset, for the emails and
notifications that skip without a link. `envSettings.ts` reads a number that a setting holds: `toPositiveInteger` for a
count or a duration, and `readDollarSetting` for an amount in dollars. Its `readEnumSetting` reads one of a setting's
allowed values, for the api's `PROCESS_NAME` and the worker's `WORKER_QUEUE_GROUP`. `savedEnvSettings.ts` saves the environment
settings a test changes and returns the call that puts them back, for every workspace's tests.
`monitoringTestFixtures.ts` quiets the console and the error report for the api, worker, and database tests. `hmac.ts`
signs a value with HMAC-SHA256 for the signup gate, the release webhook, the unsubscribe links, the podcast cover keys,
and the viewer counts. `viewerElements.ts` turns a counted person into the element their count adds: `u:<userId>` for a
user, and for a visitor a keyed hash of the address and the user agent through `hmac.ts`, never stored. `voiceChat.ts`
reads the transcription model from `CHAT_TRANSCRIPTION_MODEL` and says whether voice chat is on, which needs that model
and the podcast speech model. `PUBLIC_TOPIC_SPEECH_DAILY_DOLLARS` defaults to 5 for new public Topic speech requests in a
24-hour window. Zero permits cached Topic speech only. `podcastEpisodeSettings.ts` checks `PODCAST_RECORDING_QUEUES_ENABLED` and reads `PODCAST_SPEECH_MODEL`, which defaults to
`gemini-3.8-flash-tts`, and Podcast Episodes are off if it is set empty. It also reads the film settings:
`TOPIC_VIDEO_CONCURRENCY` and `TOPIC_VIDEO_BACKFILL_CONCURRENCY`, both 1 by default. The film concurrency is how many
films a replica renders at once, and production's film service sets 2. A film concurrency of 0 turns films
off, and a backfill concurrency of 0 turns the backfill off, which `isTopicVideoBackfillEnabled` returns. The generated
image setting, `TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT`, is the default of the spend control settings' limit: the 40
generated images one film draws at most, where 0 turns them off. `scanSettings.ts` reads `SCAN_DISPATCH_LIMIT`, the 100
Scans one sweep may hand to Temporal, where 0 starts none, and `SCAN_LATE_REPORT_MINUTES`, the 60 minutes past its slot
a scheduled Topic may wait before the sweep reports it, where 0 reads as 60. `topicMemorySettings.ts` reads
`TOPIC_MEMORY_CONCURRENCY`, the 2 topic memory updates one worker replica runs at once, where 0 reads as 2.
`inspectionSettings.ts` checks `INSPECTION_LARGE_PREVIEW_QUEUE_ENABLED` and `INSPECTION_ENRICHMENT_QUEUE_ENABLED` for new workflow starts. It reads `DEFAULT_INSPECTION_MODEL`, the model of every kind but Security if a Topic chose none.
Unset, it selects Claude Opus 5.6. An unknown or trial model throws an error.
`canShareInspectionReads` requires a platform deployment qualified as both reader and analyzer.
Only Opus 5.6 has passed. To disable new shared reads, return `[]` from `qualifiedReaders()`.
The worker reads
`INSPECTION_CONCURRENCY`, the 2 long Inspection steps one inspection replica runs at once, and throws an error on
anything but a whole number above zero. `podcastCoverPaths.ts` signs a cover's key through `hmac.ts` with
`toPodcastCoverKey` and builds its path with `toPodcastCoverPath`, over the sizes and the `PodcastCover` shape in
`@carlnotes/contracts/podcastEpisodes`. `toLatestPodcastCoverPath` signs the kind and id alone, so the summary email's
cover keeps loading after the podcast episode publishes. `docsContent.ts` names the docs markdown folder that the api's
documents and the worker's docs embed read, and `sourceFileTestFixtures.ts` lists the source files under repo folders
for the tests that scan them.

`childProcessRequest.ts` sends one request to a Bun child process of its own and stops it once it replies, passes its
time limit, or exits: `runChildProcessRequest` runs the attachment extraction, the card element draw, and an
Inspection's readers in the pipeline. A caller can pass `requestParts`, which follow the request as messages of their
own. Each child's script calls `endWithParentOnly`: it exits once its parent is gone, and a SIGTERM that a container's
runtime sends to every process leaves it to reply. The parent stops it with SIGKILL.
`toChildProcessEnvironment` builds a child process's environment from its temporary folder and the settings it names,
for the attachment extraction and a film's offline capture.

`dataUrl.ts` returns bytes as a base64 data url of their content type, which the image moderation, an attachment's
image context, and the cards and covers read.

`memoryCollection.ts` returns a check that collects what a long read or write let go of once resident memory has
grown 32 MiB, which the inspection readers, the snapshot stream, the read evidence column, the secret value search and
redaction, and the session map call inside their loops.

`concurrency.ts` runs tasks a few at a time for the review's scoring, the sweep's reads of each owner's daily Topics,
key budget, and daily scans cutoff, the stored object deletes, and the reset's replacements. Its `createWeightLimiter`
limits the weight taken at once across every caller in a process, as the bytes of the chat bodies in progress, with
a signal that takes a waiting caller out of the wait. `createConcurrencyLimiter` is that limit at a weight of one a
task, as a Topic Post body image's encode, and `createTurnTaker` runs the work of one key one at a time, as a user's
large chat bodies. `timeLimitedSignal.ts` joins a caller's signal with a time limit. `retry.ts`
tries a failed
attempt again after a fixed wait, or after one chosen from the failure, which can also end the retries. Its callers are
the worker's first Temporal connection, a podcast episode's publish, a film's images, the podcast episode smoke's
chapters, and the model call runner in `@carlnotes/models/modelCallRetry`. Every fetch of a user-supplied url goes
through `fetchPublicUrl` (`publicFetch.ts`), which re-checks each redirect hop against the internal-address rule, with
`readLimitedBody` bounding reads. With `redirect: "manual"` it returns the first response, a redirect included, for a
caller that follows redirects itself, as the GitHub repository reader does. A fetch that a server responds to with an error status throws `FetchStatusError`,
`isHostRejection` says whether a failure is the host rejecting the request (a 4xx or an oversized body) instead of a
fault, and `isRetryableFetchFailure` says whether a failure is worth a retry: a timeout, an abort, a 429, or a 5xx.

`expoPush.ts` wraps `expo-server-sdk` for the pipeline's push delivery: `chunkPushMessages` splits messages at the
service's 100 per send request, `sendPushMessageChunk` returns a ticket per message in order, `readPushReceipts` reads
receipts in chunks of 300 and merges them by ticket id, and `isRetryablePushServiceError` says whether a failed request
is worth sending again (a 429, a 5xx, or no response). The SDK retries a 429 itself. The client authenticates with
`EXPO_PUSH_ACCESS_TOKEN`, not `EXPO_ACCESS_TOKEN`, which the EAS CLI reads as its own login.

- Imports: `@carlnotes/contracts` only among the packages, never `db` or anything after it. Only the monitoring and analytics clients and `publicFetch` reach the network, and nothing here touches
  the database.
- Tests: `bun test packages/server`.

Every new table, column or object that stores customer content must encrypt it from the first release. This includes
Integration records, messages, Personal sources, code and everything derived from them. Use the encrypted Drizzle
column types or the authenticated bytes in `privateBytes.ts`. Register the store in key rotation, deletion and account
close. Keep no plaintext copy in a summary, cache, search field, trace or failure message. IDs, enums, counts, hashes
and times stay clear. Check the key ring on a cold start and test a mapped read, a denied read and a rotation before
shipping. Use `PRIVATE_MODEL_OPTIONS` whenever a model reads protected content.

`encryptionKeys.ts` reads the key ring from `ENCRYPTION_KEYS`: comma-separated `<keyId>:<base64>` entries of 32 bytes
each, the first one encrypting and every one decrypting. `privateText.ts` encrypts and authenticates private text with
AES-256-GCM as `enc2:<keyId>:` and then the base64 nonce, tag, and ciphertext, with the marker as additional data, and
reads an `enc1:` value from before key ids under key `1`. Its `decryptChatText` reads a stored chat text or link preview
field, returning a value without a marker as it is and null, reported, for a value that fails to decrypt.
`privateBytes.ts` writes the same framing as raw bytes for stored objects and Temporal payloads, and returns bytes
without a marker as they are for older snapshots and checkpoints. Topic attachments and protected standalone WebVTT
must use `openProtectedFile` in `packages/db/protectedFiles.ts`. It requires a frame and authenticates the entire
object before serving or processing its bytes. Every private write fails without a ring. A process with `CHAT_TEXT_KEY` but no
`ENCRYPTION_KEYS` fails and says to move that key in as key `1`. Keep every key that encrypted a stored row, object, or
backup in the ring. Chat's compatibility wrapper retains its keyless-development behavior. `scripts/testPreload.ts`
gives every `bun test` run a test ring and a `BETTER_AUTH_SECRET`. A test file that changes the secret restores it with
`saveEnvSettings`, or `scripts/checkTestSecret.ts` fails the run. Literal network address classification lives in
`@carlnotes/contracts/networkAddress`; `publicFetch.ts` still pins DNS and redirects.

`monitoringRedaction.ts` re-exports the universal redaction from contracts. `withRequestTelemetry` puts device descriptions on a request-specific Sentry isolation scope when monitoring is enabled, including unsampled errors. Concurrent requests retain separate tags.

`edgePurge.ts` names each public platform Dashboard window’s cache tag. A rebuild purges the affected window at both the origin and the edge.

## Telemetry

`monitoringOperations.ts` owns structured summaries and metrics, `monitoringTracing.ts` links worker attempts and timelines. `childProcessRequest.ts` offers opt-in progress and pre-stop observation. Keep analytics and errors behind the shared privacy filters.

## Inspection reports

`inspectionRetry.ts` scopes deadlines, cancellation, retry counters and development faults to one activity.
`inspectionSettings.ts` rejects configured fault rates outside test and development. Storage and database calls use a
60-second ceiling with jitter. A read that waits for its turn under a shared request rate passes `waitForTurn`, and that
wait takes no time from the retries. Never log object keys, prompts or provider response bodies.

## Skill Topics

skillGithub.ts verifies the dedicated publisher App and scopes credentials to carlnotes/skills. The customer App stays separate.
