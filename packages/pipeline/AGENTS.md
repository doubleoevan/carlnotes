# packages/pipeline/

Follow [the Inspection reporting rules](inspections/AGENTS.md) for every Inspection kind.

`personalSources/emailMessage.ts` verifies the received message, recipient, sender, and authentication, and reads the
headers for same-thread replies. `emailReplies.ts` rechecks live permissions and delivers each reply using its stable
provider key.

`billingProjection.ts` writes a billing provider's subscription or an admin plan change into the one billing row per
user, syncs `users.plan`, refreshes the sessions, reports the subscription event, and reissues the LiteLLM key at the
new budget. An admin plan change never replaces a provider's row, and any provider's projection replaces an admin plan
change. A web event reads the billing revision, provider and subscription ID before contacting the provider. Under the user lock it checks the three values and retries one changed read. Each provider projection advances the revision, including an ignored cancellation. A rejected admin edit writes nothing. `adminPlanChanges.ts` writes an admin plan change through it with an `admin_plan_changes` log row.

`updatesRecap.ts` builds the recap prompt and writes Carl's recap above an updates list.
`personalSources/topicRelevance.ts` holds the attachment score weight and the minimum relevances, and raises a Topic's
name and prompt score by its attachment score, and `personalSources/matchTopics.ts` filters all editable names before
ranked MCP cursor paging, leaves weak editable Topics unchecked, uses the minimum filing relevance for email, and marks
up to three strong best matches. `send.ts` sends all explicit IDs through one atomic receiver and notifies each accepted
Topic.


`personalSources/email.ts` processes durable email confirmations, rechecks the shared destination, sender authentication
and entitlement, routes among editable Topics, and passes accepted mail to encrypted confirmation storage with a filing
reply. Provider failures return content-free retry delays. `personalSources/work.ts` dispatches pending confirmations
and context work after missed notifications. `personalSources/emailChoices.test.ts` checks clarification replies and
access changes. It shares isolated deliveries and sender fixtures with the confirmation tests in
`personalSources/emailTestFixtures.ts`.

`podcast/podcastPersonalSourcesMigration.ts` stops legacy output from entering audio until privacy conversion completes.
Podcast publication takes the same Topic lock as first confirmation and verifies that historical explanations have been
converted before publishing or indexing.

`personalSources/contextPrompt.ts` builds the nonce-fenced `summarize-personal-sources-context` prompt.
`personalSources/summarize.ts` processes one revision under a renewable job lease, with the Topic owner's model key and
spend reservation. `personalSources/work.ts` notifies Temporal after commit and recovers dirty revisions through the
sweep. Private text stays inside activities and encrypted DB fields. Workflow messages contain identifiers and
deadlines. `ingest/aiAgent.ts` and `ingest/email.ts` use `personalSources/linkQueue.ts` to produce public URL-only
candidates, and `ingest/index.ts` adds the links of the Topic's shared comments through the same module, which review
treats as it treats a Personal sources link. Review rechecks live claims and records filtered or kept outcomes. Failed,
stopped, and deferred links remain queued. Queued Personal sources links lead paid scoring and bypass the embedding
relevance gate. `packages/contracts/sourceScoring.ts` defines the 0.10 personal bonus beside the custom bonus.
`review/saveFinding.ts` persists the strongest actual score bonus on each Finding: deliberate sends/imports/forwards
receive 0.10, newsletter or automatic contributions 0.05, and personal/custom bonuses never stack. Safety, explanations,
deduplication, ratings, budgets, and final trimming remain active. `review/saveFinding.test.ts` checks the fields
written by a re-score and the preservation of reader feedback.

`personalSources/send.ts` is the shared explicit-send service for MCP and the send-only API. It resolves current
identity, checks allowance, and delegates transactional acceptance to DB. `personalSources/matchTopics.ts` ranks
eligible editable Topics against their names, prompts, and ready attachment context in bounded batches. Stable
embeddings remain in memory. Email uses the shared matcher to save clear editable matches only when a nonempty `topic:`
hint appears in the subject. Without that subject hint, even strong matches require a same-thread reply before filing. A
first-body-line hint only affects ranking. Clarification offers numbered choices, accepting numbers or existing Topic
names, including a clear fuzzy match. `personalSources/email.ts` retrieves originals from Resend only after
authenticating the sender and their choice reference. Routing stores only provider/thread references and encrypted Topic
choices. `personalSources/emailReplies.ts` delivers stable same-thread confirmation or clarification without restoring
deleted content. Selection files atomically once and removes its choice metadata.

`inspections/repositoryReader.ts` is the `RepositoryReader` type, the one boundary to a repository's bytes, with
`RepositoryReadError` and its failures. `inspections/githubRepositoryReader.ts` implements it over GitHub's REST api
through `fetchPublicUrl` with `GITHUB_PUBLIC_TOKEN`, a token granted no permission, so a private repository reads as
not found, as a deleted one does. `createGitHubRepositoryReader()` returns the reader, and `parseGitHubRepositoryUrl`
in `inspections/githubRepositoryUrl.ts` checks that a url names one owner and name on `github.com`.
`inspections/githubRepositoryTree.ts` lists a commit's tree. It walks the folders of a listing that GitHub cuts short
and stores the finished walk in Redis for a few minutes. `inspections/storedReadQuotes.ts` stores a person's estimate
for 15 minutes, so the start that confirms it does not read the repository again.
`inspections/githubRequests.ts` sends each request with its retries. Every api url is built from a checked owner and
name, a redirect is followed only to `api.github.com` or `codeload.github.com`, and the token goes to `api.github.com`
alone. With no token the reader sends no request.

`@carlnotes/pipeline`, the scan pipeline, Carl's chat replies, the topic attachments, and the podcast episode a Scan
ends in: what the api starts, the worker's activities run, and the evals measure. `apps/api` and `apps/worker` import
it; it imports `@carlnotes/models`, `@carlnotes/emails`, `@carlnotes/db`, `@carlnotes/server`, and
`@carlnotes/contracts`, with `@temporalio/client`, `rss-parser`, `ai`, `unpdf`, `mammoth`, `exceljs`, and `zod`.

- `manualScanOverage.ts` reports the authorized unit after a manual Scan finishes. The event ID comes from the Scan ID.
- `scan.ts` starts a Scan: `startTopicScan` opens the row and the workflow, `stopTopicScan` cancels one or saves a
  Waiting Scan with no workflow as stopped, and `scanTopic` and `failUnstartedScan` are what the sweep calls for a row
  it dispatches or fails. `temporalClient.ts` is the Temporal client: the task queue names and the workflow starts, each
  giving up after ten seconds, with `startChatMentionPushWorkflow`, which the api calls after a room post saved mention
  rows and which ignores a second start for the same message. `temporalDataConverter.ts` is the data converter of that
  client and of every Worker: a payload codec that encrypts each whole payload under the encryption key ring and reads a
  payload from before it as it is, and `temporalFailureConverter.ts`, named by path and bundled into each workflow,
  which moves a failure's message and stack trace into a payload the codec encrypts. `temporalTaskQueues.ts` reads a
  task queue's pollers and activity backlog on that client (`describeTaskQueue`) and returns a backlog that waited past
  its alert time as a threshold crossing (`toBacklogCrossing`). `scanWorkflowClient.ts` holds a Scan's calls on that
  client: the `ScanTrigger` type (`manual`, `scheduled`, or `creation`), the two scan queues' names, `toScanTaskQueue`,
  which starts a scheduled Scan on `topic-scans-scheduled` and any other on `topic-scans`, the Scan's start and cancel,
  and `describeScanQueue`, which the worker's minute line and the sweep's backlog report read.
  `stageTimeouts.ts` is how long each Scan stage may run and how many attempts it gets, the review's 20-minute model
  call wait deadline, and the timeouts and retry policies of a podcast episode's recording, a film's render, a Topic
  Post Discussion's recording, a topic image render, and an attachment's processing. It is the one copy of these
  numbers: the workflows import their activity options from it, and the reaper derives each limit from the same values,
  as `MAX_PODCAST_EPISODE_RECORDING_MS`, `MAX_TOPIC_VIDEO_RENDER_MS`, `MAX_TOPIC_POST_DISCUSSION_RECORDING_MS`,
  `MAX_TOPIC_IMAGE_RENDER_MS`, or `MAX_ATTACHMENT_PROCESSING_MS` plus `REAPER_MARGIN_MS`. `toLongestActivityRunMs` is
  the longest an activity runs across its attempts. `staleScans.ts` is the reaper of a scan that outran its stages or
  never started, `reapStaleScans`, which the sweep and the manual scan route run. `temporalClient.ts` also reads whether
  a workflow still runs (`isWorkflowRunning`), terminates one, and starts a recording again under its Scan's id
  (`startPodcastEpisodeRecordingWorkflow`). `topicVideo/topicVideoWorkflowClient.ts` starts a film's render again under
  its podcast episode's id (`startTopicVideoRenderWorkflow`). The reaper's kinds in `apps/worker/reapedKinds.ts` call
  both beside the starts of a discussion, a topic image render, and an attachment. Each of those names its workflow
  through its own id function, such as `toTopicImageWorkflowId`. A topic image render whose workflow does not start
  takes its row back, as a discussion's does, and `failTopicPostDiscussion` reports the discussion it closes. A failed
  connect throws a `TemporalConnectError`, and `isTemporalTransportFailure` says whether a call failed because the
  server could not be reached in time, which the sweep's starts stop at. `screen.ts` starts the url Source screen
  workflow, which fetches the page and marks the Source ready or failed, for every Source still waiting on one, eight at
  once, skips one whose workflow started in the last six minutes, and stops at a start that cannot reach Temporal.
- `attach.ts` validates the original size and type for file and URL uploads, records the pending key and encrypts the
  bytes before storage. Processing authenticates the file before extraction. Use mapped reads for the extracted
  context. `personalSources/matchTopics.ts` reads each page of eligible Topics and their ready attachments in one
  repeatable-read transaction. The final recheck reads each page in a fresh transaction. Keep model traces private.
- `attach.ts` ingests a topic attachment and builds a topic's scan context, over `attachContentType.ts` (the canonical
  content type and what each type is), `attachText.ts` (the text extracted from an attachment's bytes, a PDF read one
  page at a time, and `extractTextUpTo`, which stops once its text passes the caller's `maxChars`), and `attachTable.ts`
  (a table file's rows serialized, clipped, and laid out for the model, written one line at a time). `htmlToMarkdown.ts`
  turns an uploaded HTML file, a page of release notes or a package's guide into text. It reads each character once,
  because one hostile page must not hold up a worker. `attachZip.ts`
  reads a zip's directory without unpacking it, from the end of the file, so a zip with other bytes before it is
  read too. It rejects a directory that does not hold every entry it declares and a Word file or a workbook that
  declares more than 1 GB unpacked, and reads the records a streaming unzip needs. `attachWorkbook.ts` reads a
  workbook's rows as lines: whole if it declares 4 MB or less unpacked, else as a stream that holds only the rows the
  table text keeps, with each part written to the stream reader under its name with no leading slash.
  `attachRecords.ts` groups repeated rows by description, keeps the original identifiers and checks ranges in the notes.
  `attachExtraction.ts` runs an extraction in a child process of its own, at the lowest priority, under a 512 MB
  memory limit, two at a time, one per sender, with the waiting files taken in turn by sender. Of the parent's
  environment a child gets `MAX_CHUNKS` and `CHUNK_CHARS` alone, and its temporary files go to a folder of its own,
  removed with it. Its child runs through `runChildProcessRequest` in `@carlnotes/server/childProcessRequest`, as the
  card element draw's does. `childProcessScripts.test.ts` starts each child's script and checks how it ends: at no
  SIGTERM, and with its parent. `attachExtractionChild.ts` is the child's entry, and
  `childProcessMemory.ts` starts `childProcessMemoryWatchdog.ts`, the thread that ends a child past the limit, so one
  file's read ends alone. The api's
  chat attachments and the worker's Topic attachments both extract through it. `attachTestFixtures.ts` builds the
  files that the pipeline, api, and worker tests share. `chunk.ts` splits a long document's text into bounded chunks
  for parallel summarization. Prefer nearby line breaks so identifiers and their records stay together.
- `ingest/` — one ingester per Source kind: `rss.ts`, `youtube.ts`, `reddit.ts`, `x.ts`, `bluesky.ts`, `podcast.ts`,
  `url.ts`, and `search.ts`, over `feed.ts` for the feeds that need no key and `normalize.ts` for the url, title, and
  kind a Resource gets before it is stored, and `toLimitedSnippet`, which cuts a snippet to `MAX_SNIPPET_CHARS`, 8,000.
  `youtubeSourceIds.ts` resolves the handle, url, or id a YouTube Source is written as to the YouTube channel or
  playlist id `youtube.ts` reads, and every save path resolves a new YouTube Source through it.
  `xRequest.ts` handles X requests and the one first-page retry, returning long waits to the Scan workflow.
  `index.ts` reads a topic's Sources oldest first, runs and times five at once, and stores what they find
  through `storeResources.ts`, which inserts Resources by canonical url and keeps the bodies the ingesters fetched.
  Its optional insert tracking scopes the links smoke cleanup to that run, including on failure.
  `url.ts`'s `loadStoredPage` reads a page's stored Resource: whether it is unsafe and its stored text, fresh or at any
  age.
  `reportIngestFailure.ts` reports a failure that stops one Source or a part of it.
  Its `toScanSummary` dedupes the Resources by canonical url, credits each to
  the first Source that returned it as the Resource's `sourceId`, and returns one source result per Source in that
  order, labeled by `toSourceResultLabel` from the Source's row as it stands after the ingesters ran. The insert strips
  `sourceId`, which the worker's closing write reads for each Source's kept count. `toScannedSource` narrows an outcome
  to the four fields the scan report reads, for the payload the worker passes between stages, and `toResourceDiscovery`
  in `ingester.ts` narrows a found Resource to a `ResourceDiscovery`: its url, its Source, and the flags that are set,
  which is all the review and the closing write read of it. A Source's fallback mode
  comes from `@carlnotes/contracts/sources`. `ingester.ts` is the interface, whose optional `ingestContext` includes the
  Scan owner's key: the Topic owner's for a scheduled Scan and the starting user's for a manual one. The search ingester
  bills query generation to that key. `topicMemorySearch.ts` supplies up to one extra query beyond the five default
  queries. Its words come from a cited public Finding. `ingest/selectTopicMemorySearchQuery.ts` uses rating notes to
  choose among those queries by number. `review/` — filtering and scoring (`ownTopicPages.ts` the topic's own CarlNotes
  pages that a Scan drops first, `earlierFindings.ts` the rotating review of 100 earlier Findings per Scan, `filter.ts` the selection of the pages worth scoring and the relevance gate,
  `topicContext.ts` the public/private review context, hash, and query embedding, `scoreExamplePages.ts` the pages Carl
  reads as examples, `reactionSignals.ts` a Finding's reaction signal, `dedupe.ts` the content hash and near-duplicate
  pass, which compares a candidate with the pages its own Topic has judged and never with a page that only another Topic
  stored, `fetch.ts` the content fetch for a Resource to score, which scores the snippet after a failed fetch and
  marks a fault on Firecrawl's side so the Finding records no context hash and the next Scan reads the page again,
  `score.ts` the paid stage that fetches, scores, and writes each Finding, each Resource reserving its largest cost
  before its paid section, `resourceScoring.ts` the single score, safety verdict and Finding note,
  the separate link safety call and the unsafe mark, `maxTopicFindings.ts` the max-results filter that closes
  a Scan and the open places a Scan fills, `filteredFindings.ts` the row a removed Finding leaves and whether it still
  holds, `track.ts` what became of each Resource, `summarize.ts` the scan report, and `index.ts` the stage over them,
  with `reviewTestFixtures.ts` and `scoreTestFixtures.ts` beside their tests. `resourceScoring.test.ts` checks the actual model requests, `score.test.ts` checks dispatch and storage). `filterTopicFindings` writes a `filtered_findings` row for each
  Finding it removes, in the transaction that deletes it. After a removal commits, the filter requests a rebuild
  of the affected Dashboards, including both public windows. `loadResourcesToReview` skips a rediscovered page whose row
  still holds: the same Topic context hash, the same content hash, at least the bonus that the Scan requires, and no
  chapter rating that waits for the page's next Finding. A url Source's own page is read whatever its row says. A filtered
  page that ranks inside `max_results` among the Topic's Findings, by `findingIdsToFilter` with the filtered page as the
  oldest row, goes back to the model. `deleteFilteredFinding` deletes a page's row as its paid work
  starts, so a page that the Scan defers keeps its row. A page whose row has the Scan's context hash
  passes the relevance gate at any similarity. The model already scored it against the same text, and the
  embedding model returns a slightly different vector for that text each time. A Scan that rediscovers
  only judged pages scores nothing, writes no recap, and still filters. Topic memories are in no hash, so
  a new one sends no page back. Every scoring call, public and private, the embedding batch, the
  query embedding, and the scan report go through `runModelCall` in `@carlnotes/models/modelCallRetry`, which waits out
  a rate limit, a 5xx, or a timeout until the Budget's `modelCallWaitDeadlineAt` and fails a spent budget or a rejection
  at once. `chat/` — Carl's streamed chat replies (`index.ts` streams a reply, `topicEditReply.ts` checks edit claims against current settings and saved edits before speech and storage, `draftEditReply.ts` checks New Topic replies against completed draft edits and creation, `podcastReply.ts` streams a podcast
  question's reply as one structured call whose speaker, `host` or `cohost`, comes before the answer, `chatMessages.ts`
  shapes a conversation into the model messages a turn sends, `chatPrompts.ts` builds each chat's system prompt from its
  template, `podcastEpisodeQuestionPrompt.ts` the topic chat prompt's blocks for a question asked from the podcast
  player, `search.ts` the live web search tool a signed-in chat turn may call, and `agreement.ts` checks whether a
  user's message agrees to the proposal it answers, reading only the user's words and the proposal, `suggestedReply.ts`
  keeps a choice of visibility separate from confirmation and writes the suggested reply after Carl's reply ends, one cheap call over the last three turns and the topic draft with
  a 2-second limit, no retry, and its own largest cost in `MAX_SUGGESTED_REPLY_DOLLARS`, that returns none on any
  failure, filtered by `toSafeSuggestedReply` in
  `@carlnotes/contracts/suggestedReplies`, `chatTurnCost.ts` the largest cost of one chat turn, which the api reserves
  before a platform turn runs, at the Security chat alias's prices on a Security Topic, whose reply runs on Claude Opus and
  embeds no question or issue. Customer-paid inspection Topics use exact matches for all kinds, skip docs vectors,
  web search and Suggested Replies, and send answers and kept attachment summaries through the owner's model.
  The tests use `chatModelTestFixtures.ts` for
  the fake models their tests stream from, and `chatContextTestFixtures.ts` and `podcastEpisodeChapterTestFixtures.ts`
  for the chat context and the chapter their tests read) and their retrieval (`retrieve.ts` for the Topic context and `retrieveFindings.ts`, whose ranking
  collects the topics' findings in a materialized common table expression and ranks that set, `retrieveDocs.ts` for the
  docs sections a question about the app reads and `embedRetrievalQuery`, which embeds a question or a search query with
  the query instruction, `retrieveInspection.ts` for the report and relevant issues on a readable inspection Topic,
  `chatRetrievalLimits.ts` for the shared result and text limits, `retrieveTeam.ts` for a team chat room turn's context, and `retrievePodcastEpisodeChapter.ts`
  for the chapter a podcast question was asked during, with its lines and its Finding). The prompts the builders fill
  live in `@carlnotes/models/prompts/`, and every model call goes through `@carlnotes/models/models` on a key from
  `@carlnotes/models/litellm`. `favicons.ts` — a host's favicon, fetched once when review reads a page on it.
- Every scan stage charges the Scan's one Budget, `@carlnotes/models/scanBudget`.
- `notify.ts` plans a topic scan email's batches and sends one batch or one report, recording the accepted sends with
  the Scan's id, so a retry never mails anyone twice; the worker's `sendScanEmail` workflow runs it.
  `scanEmailContent.ts` holds what a Scan's email says: the props the topic scan email and the report render from, and
  one subscriber's rendered message, over the templates and `sendEmail` in `@carlnotes/emails`. A batch reads only the
  Findings that the email shows, with their count. A subscriber's first
  topic scan email in a UTC month links their Topic Dashboard, and the accepted batch stamps the month in
  `users.dashboard_link_month`, so their later emails that month leave the line out.
- `dashboardAiSummary.ts` uses Haiku to write one note per Dashboard selection in one batch per access level, from the
  summary counts, the last 30 days against the 30 before, ranked titles and aggregate audience places visible at
  that access level. A missing or invalid field can retry once. Each call reserves its maximum cost and settles
  against the proxy receipt or token counts. `dashboardAiSummaryBudget.test.ts` covers shared reservations and
  losing the Redis balance. `dashboardShareImage.ts` draws a public Dashboard's share image: its bar chart through ECharts' server-side
  svg renderer in the Nightshift chart theme, rasterized by resvg at 1200 by 630. `dashboardRebuild.ts` rebuilds the
  Dashboards a change touches, and `dashboardWorkflowClient.ts` starts each rebuild. A change that takes an item out of view
  (a topic's visibility, team, or deletion, a deleted Topic Post, a removed podcast episode) deletes the Dashboards'
  snapshots at once and purges their edge copies. A Topic Post's publication
  (`rebuildTopicDashboardsAfterPublication`) leaves them until its rebuild writes new ones, and starts a new snapshot
  generation, so a build that loaded before the publication skips its write.
  `loadTopicScanEmailSubscribers` is the one recipient query, an active subscription with email on whose subscriber
  can still read the Topic (on a private Topic, its owner and its teams' members through `toTopicRoleFilter`), and
  `toTopicScanEmailSubscriberIdsQuery` is the same set as a subquery, which the Topic push joins, so unfollowing,
  turning a Topic's email off, or losing access stops both deliveries.
- `pushNotify.ts` picks each kind's recipients and passes their phones to `pushDelivery.ts`, which sends through
  `@carlnotes/server/expoPush`, one push per live phone (its session not expired, its account's preference for the kind
  true). `sendScanPush` reaches a succeeded Scan's topic scan email recipients if the Scan kept new Findings, and
  `sendChatMentionPush` reaches the members a room message's `room_mentions` rows name, checked at send time: still on
  the Team, the Topic still held, the author not blocked, the message not reported, never the author. Each push names
  its Topic or room and opens it through `data.url`, with the recipient's id for the app's account check, and a mention
  push never includes the message text. `pushDelivery.ts` sets each push's app icon badge to the recipient's update
  count from `@carlnotes/db/updateCounts`, counted once a chunk for that chunk's accounts together, and counts that fail
  to load are reported and leave the chunk's badges out instead of failing the push. `pushNotificationCopy.ts` holds the
  words. In `pushDelivery.ts`, each accepted ticket is recorded in `push_notification_sends` as its chunk returns, so a
  retry sends only to unrecorded phones; a crash between the service's acceptance and the record repeats at most one
  chunk. A `DeviceNotRegistered` ticket deletes the phone, `MessageRateExceeded`, `ExpoError`, and `ProviderError`
  tickets and a 429, 5xx, or unanswered request are retryable, and anything else is final. A chunk the service rejects
  for mixing Expo projects (`PUSH_TOO_MANY_EXPERIENCE_IDS`) retires the tokens of every project other than
  `MOBILE_APP_EXPO_PROJECT_NAME` and is sent again, and any other rejected chunk is kept as the send's error while the
  later chunks still go. A send takes a `PushProgress`, which the worker's activity turns into a heartbeat before each
  chunk's first read and after its send, and a stop between chunks once Temporal cancels the attempt.
  `pushReceipts.ts`'s `checkPushReceipts` reads an event's receipts once the workflow's wait ends, records them with one
  write per outcome, retires `DeviceNotRegistered` phones, and reports any other code, a missing receipt included,
  without the token. The service's limits: 100 messages per send request, 4096 bytes per payload, 600 notifications a
  second per project, receipts in chunks of 300, usually ready within 15 minutes and kept for 24 hours. The SDK retries
  a 429 itself.
- `podcast/` — the steps of the worker's `recordPodcastEpisode` workflow. `planPodcastEpisode.ts` runs the checks that
  stop a recording before it spends anything, inside one request memo. It loads each Resource's last publication time
  for `podcastEpisodeFindings.ts`, which selects the chapters and rotates previously narrated Findings. The planner
  marks the episode short on a free Topic or past the billed user's full podcast episodes cutoff. It records nothing new while the spend
  control settings pause new podcast episodes. `podcastEpisodeSharedComments.ts` takes the comments shared with the
  podcast by reactions, runs the classification on them, and places each one in a chapter or the closing turns.
  `writePodcastEpisodeScript.ts` writes and saves the script. `podcastSegmentDraft.ts` preserves the final draft, fallback lines and completed rewrites in encrypted storage until the script is saved. Each segment's prompt lists its chapters' shared comments,
  and the last segment's also lists the closing ones. `generatePodcastEpisodeScript.ts` makes its outline and segment
  calls on `score-model`, and `podcastEpisodeHosts.ts` writes the hosts block that those prompts and the podcast
  question's chat prompt splice. For Coffee Break, `podcastEpisodeDocs.ts` looks up public guide sections once
  before the outline drafts when a Finding names the product or a distinctive feature. The checked outline
  carries the excerpts to segment drafts without another search. `podcastEpisodeOutline.ts` holds the outline's shape and checks each outline draft, and
  `podcastEpisodeScript.ts` holds the segments' shape, checks each segment draft, and builds the script, with
  `podcastEpisodeScriptFixtures.ts` for their tests. `podcastEpisodeChapterChecks.ts` counts quotations and checks unquoted runs and stated durations against the Finding. It also checks the opening and closing dialogue against the segment's Findings. `podcastEpisodeChapterRepair.ts` rewrites copied chapters and updates the summary when a chapter cannot be kept. `podcastEpisodeRecording.ts` keeps the recorded chapters and applies audio times. `inspectionSpeech.ts` reserves one paid dispatch per Inspection clip and keeps its encrypted audio with the charge until upload succeeds.
  The sweep settles buffered paid responses even after an episode closes. A stale media close retains a private cleanup step until its hold and episode are both settled.
  Use `podcastMediaSettings.ts` for the recording pause and the version of a new film. `savePodcastEpisode.ts` writes
  the publication and swaps a staged recording under the episode lock.
  `podcastEpisodeAudio.ts` records each chapter through
  `@carlnotes/models/speech`, stores its audio in object storage, and passes the chapters to `joinPodcastEpisodeAudio.ts` for ffmpeg encoding. `joinChapterFiles`
  runs the join under `AUDIO_JOIN_TIMEOUT_MS`, eight minutes, and `encodePodcastEpisode` passes its `signal` to the
  downloads, the join, and the upload, so a cancelled attempt leaves no encoder running. `podcastEpisodeTheme.ts` mixes
  the theme song's intro and outro under the talk in that same pass, from the clips committed in `assets/podcast/`, and
  shifts the chapter times by the intro's lead. `publishPodcastEpisode.ts` publishes or fails the row, and a short
  podcast episode's publish replaces the Topic's earlier short ones. `removePodcastEpisode.ts` removes a Podcast Episode
  and deletes its audio and its vector. Both clear the cached unseen Comment Mentions of the users the deleted Comments
  mentioned, after their commit, through `@carlnotes/db/unseenCommentMentions`. `podcastEpisodeChapters.ts` gives a new
  Finding the newest rating of the chapters that narrated its Resource, and links those chapters to it. The review's
  `upsertFinding` calls both. `podcastEpisodeSmokeFixtures.ts` seeds the rows for the worker's podcast episode smoke.
- `podcast/podcastEpisodeImage.ts` draws a published podcast episode's own image from its title, description, topic
  tags, and chapter titles, in the topic image's house style and at its sizes, billed with the episode. The root
  `podcast-episode-images:backfill` script draws one for every published podcast episode that has none.
  `podcast/podcastEpisodeImageRenders.ts` reads a podcast episode's scene input for a render, replaces its image
  (the hash, the origin, the image prompt, and the old files' pending deletions), and removes an uploaded image
  through `removePodcastEpisodeImageUpload`.
- `topicImages/` — the steps of the worker's `renderTopicImage` workflow. `writeTopicImageScene.ts` has the prompt
  writer's input (the topic's name, prompt, tags, and up to five finding titles, fenced as untrusted) and the image
  prompt with a house style appended, the topic image's unless another style prompt is named.
  `renderTopicImageOriginal.ts` draws a scene through the image model and returns the original in its `TopicImageFormat`
  (the style prompt, the aspect ratio, and the pixel size: 3:2 at 1264 by 848 unless a format is given), or throws a
  `TopicImageRenderFailure` naming whether the budget is spent, the render was rejected, or another attempt is worth it.
  Given a `drawnImageKey` from `toDrawnImageKey`, it keeps the model's bytes under that key once they have made an
  original, with a pending deletion two days out, and an attempt that finds them draws nothing. The caller deletes them
  with `deleteDrawnImage` once the image is current: a topic image render's activity, a published podcast episode's
  first image, and a film's first image each do. `topicImageFiles.ts` decodes an upload by its bytes under a pixel
  limit, center-crops to the format's ratio with sharp, derives the three sizes at 1x and 2x as webp, and stores them
  under the original's hash. `topicPosts/linkTopicPostImage.ts` reads the published link for the worker and checks
  the previous image before replacement. `storedLinkPreviews.ts` and `strictImageModeration.ts` share the stored preview
  checks and strict image moderation with the API. `topicImageRenders.ts` writes a render row, naming a podcast episode, a Topic Post, or a
  film for one that draws its image, and starts its workflow, replaces a topic's image (the row, `topics.image_hash`,
  and the old files' pending deletions), removes an upload, and marks a render failed; a change to a public topic's
  image purges its files at the edge. Every image swap and removal, a podcast episode's publish and removal, a film's
  ready, re-render, and rebuild swaps, a Topic Post's summary, a discussion's publish and failure, and an image returned
  to its uploader delete the visitor page copies that show it through `@carlnotes/db/visitorPageCaches`, so a visitor's
  read never names a replaced file. `topicCovers.ts` drops a topic's cached podcast feeds and the stored covers drawn
  over its image after a change, listing the covers by their key prefix and deleting them in the background.
  `removedImageUploads.ts` removes an uploaded image and draws it again on the platform's budget, for a Topic, a Podcast
  Episode, a Topic Post, and a film. An admin's removal of a reported image and the sweep's removal of a flagged upload
  on a private Topic both go through it. The sweep's `removeImageUpload` first marks each ready film drawn from the
  upload rendering, then starts those films' rebuilds.
- `uncheckedImages.ts` — the unchecked images: an upload whose image moderation could not run.
  `publishOrSaveUncheckedImage` publishes an upload that passed its check. An unchecked upload on an invite or public
  Topic is saved as unchecked: its files are stored, its `unchecked_images` row is written, and the subject's current
  image stays. An unchecked upload on a private Topic is published at once with a row marked published. It runs under
  the subject's lock and returns `published` or `unchecked`, and an unchecked upload first takes its Topic's image
  visibility lock, shared. `topicImages/imagePublication.ts` releases the subject lock before cache purges and
  film rebuild starts for uploads and sweeps. Bucket deletes have their own slot and retake the subject lock. `dropUncheckedImage` drops any unchecked image, and `dropUnpublishedUncheckedImage`,
  a regenerate's, keeps a published one. An unchecked image's files are recorded as pending in the transaction that
  deletes or replaces it, and `deleteFilesAfterUncheckedImageSubjectLock` deletes them once that transaction has
  committed. That delete takes the subject's lock again and deletes only the files still pending. An upload clears its
  own files' pending deletions under the lock, and fails if a file that was pending is already gone, so an upload of
  bytes that were just replaced never ends with missing files. `isUncheckedAvatarKind` tells an avatar's kind from a
  kind stored under a content hash.
- `publishedUncheckedImages.ts` — `unpublishTopicUncheckedImages` unpublishes a private Topic's published unchecked
  images and shows them to their uploaders alone in the transaction that makes it invite or public. It locks each
  subject's row before it reads the subject's current image, and marks each ready film drawn from an unpublished image
  rendering in that transaction. `redrawUnpublishedImageFiles` then forgets the Topic's covers and starts each affected
  film's rebuild through `startImageTopicVideoRebuilds`, which the sweep also calls once a published
  upload passes its check.
- `uncheckedImageChecks.ts` — `checkUncheckedImages`, which the sweep runs for two minutes at most, 20 unchecked images
  a page, the fewest failed checks first: a clean image is published through the function that publishes its kind, a
  flagged or unreadable one is deleted, or removed through `removeImageUpload`, which draws nothing, if it is
  published, and an unchecked image whose subject is gone is deleted. The moderation runs with no lock, then the sweep
  acts under the subject's lock only on the unchecked image it read. A skipped check keeps the image unchecked, and an
  image unchecked for over a day is reported once in the `unchecked-image` stage.
  `uncheckedImageCheckTestFixtures.ts` holds what its tests and the batch tests share.
- `avatarImages.ts` — `toStoredAvatar` reads an uploaded avatar's pixel size from its header, rejects one past 4,096
  pixels a side, and stores it resized within 512 pixels, a jpeg as a jpeg and anything else as a png.
  `toCardAvatarPng` resizes any avatar to the size a share card draws before the card inlines it.
- `topicVideo/` — a published podcast episode's film, the steps of the worker's film workflows. `videoTimeline.ts` turns
  the chapter times into frame-exact segments, `videoCaptions.ts` writes the WebVTT captions from the script, timed with
  the pauses in the audio, `videoHotTakes.ts` finds where the hosts turn to the Comments, and `videoFrames.ts` draws the
  stills and lower thirds. `videoShots.ts` plans a segment's montage: shots of 5 to 8 seconds that loop through the
  segment's images, each cut moved to a caption break within a second, no image twice in a row, a move (zoom in, zoom
  out, pan left, or pan right) that differs from the move of the shot before it, and the zoom an image's size holds
  without blur. It also plans the intro's and the sign-off's shots. `videoEncode.ts` encodes one shot at a time with its
  move, its crossfade from the shot before, and the lower third. `videoParts.ts` renders the chapters part,
  `videoFilm.ts` joins the film, and `videoImageParts.ts` renders the intro, which opens on the film's image and cuts
  through each chapter's first image, and the sign-off, which cuts through them and pulls back from the film's image,
  each under a lower third that stays. `videoAudio.ts` downloads the audio and returns its length, the timeline, and the
  captions that the render and the rebuild share. `topicVideoInputs.ts` reads the podcast episode, the image its film
  shows (the film's own, or else the podcast episode's, its topic's, or the podcast card) with its larger original, and
  each chapter's Resource. `videoChapterImages.ts` settles each chapter's images before the chapters are encoded: its
  Resource's images from `resourceImages/`, then the generated images that bring it to one distinct image for every 30
  seconds, at most 12 a chapter and the film's limit across its chapters, which it takes from the spend control settings
  at each render, then the podcast card. A chapter with no image and the Comments segment cut between the podcast card
  and the film's own image. `generatedChapterImages.ts` draws a generated image by the film image's own draw from the
  Finding's title and public relevance explanation alone, bills it to the film's row unless the platform pays, keeps it
  under its unchecked key, which is never served, checks it with the image moderation, and on a pass stores it beside
  the film's parts, where a second attempt reuses it. A rejection leaves a marker under the image's rejected key, so no
  later render draws that image again, and a check that fails to run leaves the image unchecked for the next attempt,
  which checks it with no second draw. A failed draw leaves the chapter on the images it has.
  `chapterImageTestFixtures.ts` holds the stubbed draws and chapter reads that the tests of `videoChapterImages.ts` and
  `generatedChapterImages.ts` share. `topicVideoImage.ts` holds the film's own image: its 16:9 format, the first draw at
  2K, the scene input for an editor's regeneration, and the replace in two steps. `storeTopicVideoImage` stores the jpeg
  and its larger original beside the film's parts, and `publishTopicVideoImage` swaps the hash and starts the rebuild,
  so an unchecked upload stores its files and rebuilds nothing. `removeTopicVideoImageUpload` removes an uploaded image.
  `topicVideoInputs.ts` reads the episode's Inspection to decide whether the standalone WebVTT needs encryption.
  `topicVideoRows.ts` protects the file on initial upload and replacement under the actual attempt key. Reusing
  captions keeps their existing key. A failed render leaves its uploads in the normal cleanup process. The embedded
  subtitle track stays with the audio in the MP4 for mobile playback.
  `renderTopicVideo.ts` draws the film's image if it has none, falling back to the podcast episode's on a failed draw,
  then renders, uploads, and bills a film, writing a failed row for missing inputs. A recorded podcast episode's film
  renders in full whatever its owner's spend. Its owner was under the podcast episodes cutoff when the podcast episode
  was planned. A ready film below the current render version renders again under versioned keys while it keeps playing,
  and one guarded update swaps it in. `rebuildTopicVideo.ts` reuses stored shots by episode, version and shot inputs, then removes them after publication. `rebuildFilmFiles.ts` renders the
  intro and sign-off for its new image and retains the published narration and captions. `rebuildVideoChapters.ts` copies verified chapters or uses the full chapter
  encoder with the approved pictures and cached animation. It also rebuilds a film marked rendering that still has its
  files, whatever the person who pays for it spent, and marks it ready. A film draws no unchecked upload:
  `loadTopicVideoPodcastEpisode` shows the next checked image in the film's order, and the rebuild skips a film that
  plays while an unchecked upload would be its image. Its swap takes the Topic's image visibility lock, shared, and
  throws an error if the film's image changed meanwhile. `renderFilmFiles.ts` produces the parts, captions and finished
  film. `topicVideoLock.ts` serializes private scene plan and animation writes with episode removal. `topicVideoRows.ts`
  is the film row both of them write: the render version, the skipped, rendering, ready, and re-rendered writes, the
  render state read, the upload that records its pending deletion first, and what a film's rendered minutes cost.
  `topicVideoFailures.ts` records a failed render: the failed render version that a ready film keeps, the failed row
  with its report and analytics event, and the delete of the shots that a render kept. `topicVideoWorkflowClient.ts`
  starts a film's render again, its rebuild, and the backfill on the Temporal client. `saveImageTopicVideosRendering`
  marks each ready film drawn from an image rendering, so a film that shows an unpublished or rejected image plays as
  audio until its rebuild. `topicVideo.test.ts` renders a fixture podcast episode with ffmpeg. `inspectionDiagrams.ts`
  holds the architecture read's graph, writes its D2 text with generated node ids and quoted labels, draws a graph of
  over 40 nodes as its groups alone, and gives each still of one graph one layout by changing styles alone. It renders
  the D2 text to svg through the `@terrastruct/d2` WebAssembly package, pinned in `package.json`, with no network
  request, and draws the svg to a png with resvg in Karla. The package loads under the pinned Bun, so the Dockerfile has
  no D2 binary. `inspectionSourceLines.ts` reads a finding's shown lines from its file at the pinned commit, with a
  Security finding's secret values redacted, and `inspectionCodeStills.ts` draws them, or the finding's fix sketch,
  highlighted by Shiki in the Nightshift syntax colors and the IBM Plex Mono font, with each still's lower third.
  `inspectionVisuals.ts` is the shape of `episodes.inspection_visuals`, which an inspection podcast episode's publish
  stores apart from its script and no route returns: each published chapter's D2 texts, its highlight and
  motion, and a finding chapter's file, code lines, and fix sketch. A render and a rebuild read them with no snapshot
  and no model call, and visuals that cannot be read leave every chapter on the host illustration. `renderFilmFiles.ts`
  branches on the podcast episode's kind. An inspection's chapters render through `inspectionChapterShots.ts`, which
  cuts each chapter where each of its parts starts in the audio, never at a caption break, and ends it on the host
  illustration with its steam for its last 3 seconds, which hold the theme cue after it.
  `inspectionChapterImages.ts` draws a chapter's pictures: a finding's lit slice with its motion, its code still, and
  its fix sketch or else the plain map, and the architecture chapter's groups one more at a time. A `flow` moves a dot along the lit edges and a `repeat` pulses between
  the lit and the plain diagram, each as a short looping clip that the shot plays through its reviewed animation input.
  Its fallbacks never fail the render: an edge path that cannot be read lights the edges in order, a failed motion
  leaves the static still, and a still that fails to draw shows the host illustration with its steam. An inspection
  chapter fetches no Resource Image and draws no generated image, and its seek bar preview shows the podcast card. The
  film's mux and the rebuild's remux take the chapter markers that `writeInspectionChapterMarkers` writes, for an
  inspection alone. An MP4's first chapter marker starts at 0, so it also covers the intro. A 52 minute inspection film
  of 21 chapters rendered through `renderFilmFiles` in 5 minutes 42 seconds on 4 CPUs and 8 GiB, as `temporal-films`
  has, against the activity's 4 hour timeout, and its temp disk peaked at 168 MiB against the 1 GiB limit.
  `inspectionChapterShots.test.ts` and `inspectionChapterImages.test.ts` test each shot and each fallback,
  `renderInspectionTopicVideo.test.ts` tests that a render, a second render, and a rebuild read no snapshot and make no
  model call, and `inspectionTopicVideo.test.ts` renders a three chapter fixture with ffmpeg and reads its chapter
  markers. `toVideoSceneBuildHash` in `renderVideoScene.ts` maps the hash of a source change that leaves a Scan's frames
  the same to the older build hash, so saved scene plans stay valid. A change to `package.json` or a hashed renderer
  file adds its new hash there.
- `majorReleases/` — the list of new major versions for Open Source Releases. `collectReleasePages.ts` builds it.
  `readMajorReleases.ts` reads the nine registries, each on its own, so a registry that fails keeps its last entries.
  `countPackageUses.ts` counts how many of the most starred public repositories name a package in the manifests that
  `registryManifests.ts` lists and `manifestPackageNames.ts` reads, through `githubGraphql.ts`. `readRegistrySizes.ts`
  reads how widely each registry is used. `readPackageHistory.ts` reads a package's versions and `findMajorRelease.ts`
  finds its newest major version. `readReleaseNotes.ts` finds the maker's page about it with
  `repositoryReleaseNotes.ts`, `versionSection.ts`, `releaseNotesLinks.ts`, and `readReleaseNotesPage.ts`.
  `readPublicUrl.ts` reads a public page or file with up to three tries. `skillLookup.ts` says which packages have a
  Skill, so they take no place. `chooseMajorReleases.ts` applies the rules, joins the packages that one repository
  releases together, and sets the order. `packageReader.ts` stops a service that fails three times in a row and a
  package that takes two minutes, and a dead link on a maker's site counts for its package alone.
  `majorReleaseTestFixtures.ts` and `githubSearchTestFixtures.ts` stand in for the registries.
- `ingest/packageRegistries.ts` is the one Source of Open Source Releases and stores the pages of `majorReleases/` in
  their order. `review/releasePageList.ts` says which of these pages and Findings a Scan reviews and lists, because code
  chooses them there. On an isolated database `review/releasesTopicScans.integration.test.ts` runs eleven Scans in a
  row, and `review/maxTopicFindings.integration.test.ts` checks that a Finding whose package has a public Skill stays
  and takes no place.
- `storedLinkPreviews.ts` — the link preview that a url keeps for everybody who shows its link: fetched once and stored
  with its image. The api and the worker's Topic Posts read the one copy.
- `strictImageModeration.ts` — the image check that fails closed, for an image that other users see in public.
- `uprightImageSize.ts` — an image's pixel size as it shows, read from its metadata, which the film's stills, the
  topic image originals, and the Resource Images share.
- `resourceImages/` — a Resource's images for the films that narrate it. `fetchResourceImages.ts` returns each
  Resource's stored images, fetching them once under each version of the image filter: a Resource fetched under an
  older version loses its stored images and is fetched again. It reads the images its stored Markdown shows, then its
  link preview image, with no scrape. Each kept image passes the image moderation before it is stored. One film
  fetches a Resource at a time under a job lease, and a film that finds another one fetching waits for what it stores.
  An unsafe Resource has none and loses any stored. `fetchResourceImageCandidates.ts` fetches each image through
  `linkPreview.ts`'s guarded image fetch, an http url over https first, and finds the link preview image: a YouTube
  video's largest thumbnail, a stored link preview's image, or the image the page's tags name.
  `resourceImageCandidates.ts` reads the images a page's main-content Markdown shows outside any link, without a url
  that names a logo, an icon, or an advert. `resourceImageFilter.ts` keeps a jpeg, png, webp, or avif whose shortest
  side is at least 200 pixels, with a shape from 9:16 to 4.5:1 and at least 64 colors on a 256 pixel copy or, for a
  black-and-white photo, 12 levels of its gray pixels, one copy of each picture by a difference hash with the larger
  copy kept, at most six, and writes the stored jpeg within 2560 by 1440.
  `resourceImageTestFixtures.ts` draws the test pictures its tests share.
- `cardElementPng.ts` lays out an element with satori and rasterizes it with resvg in the fonts under
  `assets/fonts/`: the api's share cards and podcast covers, the film's lower thirds, and the inspection code stills
  draw through it. IBM Plex Mono is the code font, picked over JetBrains Mono because satori draws JetBrains Mono's
  ligatures, so `=>` and `!==` would show as symbols the code does not hold.
  `cardElementPngProcess.ts` runs the same draw in a child process, `cardElementPngChild.ts`, that exits once it has
  replied, for an image as large as a cover: forty 3000-pixel draws in one process left it at over a gigabyte, and a
  worker thread returned none of it.
- `podcastCover.ts` draws a podcast cover once at 3000 pixels, a show cover over its topic's image or
  `apps/docs/design/podcast/cover-base.png`, encodes it at both sizes with ffmpeg, and stores both.
  `toCachedPodcastCoverJpeg` is the cover route's read, which draws only a cover that is not stored,
  `storePodcastEpisodeCovers` is what the worker's podcast episode image step calls once the image is settled, and
  `readPodcastCoverChainLength` counts the draws a process has waiting, one at a time. `podcastCoverRows.ts` loads
  the cover of a Topic's show or of a podcast episode, `podcastCoverBands.ts` draws the show cover's two text bands
  and picks each band's tone from the picture under it, and `podcastEpisodeCover.ts` draws a podcast episode's own
  cover and loads the image under it. `fixtures/` holds the sample image their tests and the api's preview test read,
  the Maven Central releases that `inspections/mavenCentralTestFixtures.ts` serves, the Packagist lists that
  `inspections/phpPackageTestFixtures.ts` serves and the RubyGems.org lists that
  `inspections/rubyPackageTestFixtures.ts` serves.
- `pendingTopicVectors.ts` refreshes a rated Topic after commit. The worker sweep retries pending revisions.
- `meanVectors.ts` saves the vectors that rank related topics, related podcast episodes, and the podcast episode search,
  each the mean of the current model's resource embeddings behind it, computed in SQL: a Topic's after every Scan ends,
  succeeded, stopped, or failed, after a save that changes its visibility, and after a rating moves to or from down, from its kept Findings,
  and a Podcast Episode's in its publish transaction, from its chapters. Every Topic with an embedded kept Finding keeps
  a vector, saved with whether the Topic is public and shown, a published Podcast Episode keeps one for the related
  episodes and the podcast episode search, an empty mean deletes the vector, and marking a Podcast Episode removed
  deletes its vector. A Podcast Episode's vector also saves whether its Topic is public and shown, at publish and again
  with the Topic's vectors. `scripts/backfill-vectors.ts` saves every existing Topic's and published Podcast Episode's
  vector through the same writes.
- `indexNow.ts` tells search engines a public Topic's urls changed. A missing `INDEXNOW_KEY` sends nothing, and a
  failed send never fails its caller. `restoredInspectionTopics.ts` rechecks visibility after GitHub reconnects before refreshing each Topic. `topicIndexing.ts` holds `refreshChangedTopic`, the one refresh after a committed
  change to a Topic's name or visibility, which the api's update, the chat's settings tool, and an `unavailable` pause
  call: the cached copies and the edge, and if the visibility changed, the unseen Comment Mentions, the Dashboards, and
  the vectors, with IndexNow told the urls the change made or removed.
- A Resource's content hash is taken in the dedupe stage, over the title and snippet as they stand then.
  The fetch that follows may replace a title read off the url and leaves the hash alone, so a retitled
  Resource still matches its Finding's `reviewed_content_hash` and no later Scan pays to score it again.
-  Untrusted text reaches a model only inside the prompt writer's nonce fence, and a user-supplied url goes through
  `fetchPublicUrl` in `@carlnotes/server/publicFetch`. Content safety starts at ingest: the Reddit, X, and Bluesky
  ingesters skip a post their platform marks adult or sensitive, and the scorer's `isUnsafe` marks a Resource that gets
  no new Finding. `scrape.ts` reads a reddit thread from reddit's own api and scrapes any other page through Firecrawl,
  trying a 429 or a 5xx four times inside the caller's wait deadline and throwing a `FirecrawlFaultError` for a fault
  on Firecrawl's side. Its `signal` option aborts a Firecrawl request before the request's own timeout.
  `firecrawlCredit.ts` marks a spent credit in Redis for the sweep's one report of it.
  `transcripts.ts` reads a video's captions from YouTube, Vimeo, or Dailymotion and a declared transcript over that
  path, and `linkPreview.ts` reads a chat link's preview on it.
- `suggest.ts` suggests a Topic's Sources, and `suggestedSourceChecks.ts` resolves each suggested Source to the value
  its ingester stores and checks that its ingester can read it. A second batch can reuse the search if fewer than
  three Sources respond. The editor shows confirmed reads first and counts a temporary failure separately.
- `exaClient.ts` is the one Exa client: `searchExa` runs a search for the search ingester, a chat turn's web search, and
  the source suggestions, and `readExaContents` reads known urls for an Inspection's context.
- Smoke scripts: `attach.smoke.ts` (`bun run smoke:attach`) ingests an attachment through its processing workflow,
  `search.smoke.ts` (`smoke:search`), `reddit.smoke.ts` (`smoke:reddit`), and `x.smoke.ts` (`smoke:x`) run one ingester
  each against its live provider, and `chat.smoke.ts` (`smoke:chat`) retrieves against a real topic. The full Scan,
  review, links, and podcast episode smokes live in `apps/worker`.
- Imports: `@carlnotes/models`, `@carlnotes/emails`, `@carlnotes/db`, `@carlnotes/server`, and `@carlnotes/contracts`,
  the whole server chain before it. Never an app or a universal package other than `contracts`. The ingester-authoring
  skill owns the ingester rules.
- Tests: `bun test packages/pipeline`; `*.smoke.ts` hit real services and run under `doppler run`.

`personalSources/contextWriter.ts` is the bounded private model writer used by summarization and the synthetic context
eval. Each sender has a separate context, and the Topic owner pays for summarization. The eval never reads real entries.

`personalSources/scoreResource.ts` writes a page-grounded public explanation and isolated sender annotations in one
redacted call per sender. `review/saveFinding.ts` commits both layers atomically after sender revision checks. Public
reports and podcast inputs use the public fields only. `podcast/podcastPersonalSourcesMigration.ts` blocks only
unconverted legacy output.

Personal sources items, private summaries, and annotations have no automatic expiry. Their content remains encrypted
until explicit deletion. Released read contracts retain nullable expiry fields as null. Optional conversation URLs
survive the MCP picker outside matching and open from the shared AI sender label; missing references remain plain
labels.

- `topicDeletion.ts` — `deleteAllowedTopic`, the api's topic delete of a topic and everything it includes, with its
  cleanup and object deletes, over `deleteTopicWithDeferredCleanup`, which the worker's account close runs to return the
  cleanup and the object keys for later. Lock the Topic before collecting the row keys and clearing all its Inspections' content.
  The retained rows keep accounting and grades. Closing the account of their billed user removes those rows. An
  Inspection on another owner's Topic stays, with that owner as its billed user. `chat/chatAttachmentObjectKeys.ts` queues chat files before a cascade and drains 500 keys at a time after commit.
  `topicPosts/topicPostObjectKeys.ts` lists a Topic Post's stored objects.
- `topicPosts/` — what follows a Topic Post's publish. `summarizeTopicPost.ts` builds the `summarize-topic-post` prompt
  with the title and the text fenced and writes the summary, or for a link Topic Post the `summarize-link-topic-post`
  prompt with its Topic, its site, the first 12,000 characters of its page's text, and its note fenced, written once
  more on `score-model` with the reason if it copies a seven-word clause outside the title or repeats a sentence
  with a word or two changed. Written posts use `cheap-model`. `pageTextRuns.ts` indexes each article once. Two copied phrases or an unsupported number also
  trigger the rewrite. Keep one main point and one sentence on who it helps. Both summary prompts splice the
  `topic-post-summary-length` and `topic-post-summary-voice` fragments. `topicPostSummaries.ts` writes it on the
  author's key and stores it, with a link Topic Post's word count from its page text alone. A link Topic Post whose call
  fails or whose second summary still repeats the page keeps no summary. `linkTopicPostArticleText.ts` gives a link
  Topic Post's summary and discussion their article: the page's stored text at any age, or the stored link preview's
  title and description if the page has none, and nothing for a page marked unsafe. `linkTopicPostImage.ts` gives a link
  Topic Post its page's preview image. `explainerTopicPost.ts` publishes the explainer Topic Post, which shares the
  Topic Post about Inspections. A Scan of a Skill or of Open Source Releases asks whether one is due.
  `EXPLAINER_ARTICLE` holds the address, null until that Topic Post is public, and `topics.explainer_topic_post_id`
  keeps the id. A changed address updates the same Topic Post, and a deleted one stays deleted.
  `topicPostImageRenders.ts` reads a
  Topic Post's scene input, starts its first render or a drawn one that replaces a link page's image, and replaces its
  image. `attach.ts` adds a topic's published Topic Posts to a review's context after the attachments, each under its
  title and cut at the longest extract, and a link Topic Post as its summary and its note. `linkTopicPostScreen.ts`
  screens a link Topic Post's page at publish and at a published Topic Post's link change: a Resource already marked
  unsafe is unsafe with no fetch, and otherwise `loadStoredPage` or a 20 second `fetchContent`, whose Firecrawl request
  a 20 second signal ends, gives the first 8,000 characters (`MAX_SCORE_CHARS`) that `judgeResourceSafety` checks with MiniMax M3
  on the author's key using `judge-resource-safety.md`. The page joins the Resources through `ingest/storeResources.ts`'s
  `insertResources`, and a safe page keeps its body through `storeFetchedBody`. A page with no text or a timeout is
  unread, a failed judgment is unchecked, and a spent budget is its own outcome. `temporalClient.ts` starts the publish
  and the summary workflows on the `topic-posts` queue. `topicPostBodyImageFiles.ts` reads a body image upload's type by
  its bytes, rejects one past the pixel limit over every frame before it decodes, one past 128 frames, and one that does
  not decode whole, re-encodes it as one column-sized WebP with no metadata and still animated, a few uploads at a time,
  lays every frame the moderation screens on sheets of sixteen, on black as well as white for a transparent image, and
  stores the file pending deletion until a save names it. `topicPostBodyImageTestFixtures.ts` holds the pngs its tests
  and the api's share.

Topic Post Discussions and the Topic Post chat: `topicPosts/topicPostDiscussionScript.ts` builds the
`write-topic-post-discussion` prompt with the hosts block and the post, its Comments, and the starter's note each
fenced, asks for a length that follows the post's length and the Comments read (`toDiscussionWordCounts`), writes drafts
until one passes, and checks a draft in code: both hosts speak, the script stays inside seven minutes, and each Comment
given is credited by username. A link Topic Post's script comes from the `write-link-topic-post-discussion` prompt with
its title, its site, the first 16,000 characters of its article from `linkTopicPostArticleText.ts`, and its note fenced.
Both discussion prompts splice the `topic-post-discussion-opening`, `-numbers`, `-opinions`, `-comments-and-note`, and
`-length` fragments. A link Topic Post's own share of the script is two minutes whatever its page's length, and a turn
that repeats 10 words in a row of the page outside its title, or a page sentence with a word or two changed, rejects the
draft, the last one included. `topicPosts/topicPostDiscussions.ts` writes a discussion's row and starts its workflow,
reads a link Topic Post's article through `loadLinkTopicPostArticleText`, starts a published Topic Post's first
discussion once, screens each Comment and the author's username before the script is written, and closes a row as
failed. `topicPosts/topicPostDiscussionAudio.ts` records the script as one speech call encoded with no theme, stores the
audio under the Topic Post, and publishes the row. The speech is stored under `toTopicPostDiscussionSpeechKey` before
the encode, with a pending deletion two days out, so a retry after a failed encode reads it and makes no second speech
call. It is deleted once the row publishes or fails. `topicPosts/topicPostImageRenders.ts` also removes an uploaded
image and purges a public topic's post page at the edge after an image change. `chat/retrieveTopicPost.ts` loads what a
chat turn reads of a Topic Post, its text, or a link Topic Post's link, domain, summary, and note with no page text, and
its shared Comments the reader may see, and `chat/topicPostQuestionPrompt.ts` builds the `chat-topic-post` fragment and
the fenced post block the topic chat prompt splices on that turn alone.

`draftTopicMemoryGroups.ts` groups similar public Findings and saves each extraction under the Scan lease. `updateTopicMemories.ts` checks the claims and reconciles them. A Topic
whose saved topic memories and corrections fill its limit gets its Scan marked updated with no model call, because a new
topic memory would be retired in the write that adds it. `topicMemoryModelCall.ts` holds what every model call of an
update is given and `runTopicMemoryModelCall`, which sends a call through the retry runner in
`packages/models/modelCallRetry.ts`: a rate limit, a failing provider, or a timeout waits and tries again inside the
attempt, no wait ends past the activity's wait deadline, and a cancelled update ends its wait at once.
`topicMemoryDrafts.ts` builds the extraction prompt and bills each attempt with reported usage. The prompt gets a rated
topic memory's thumbs and never its note. An empty result for a positively rated Finding or one meeting `meetsMemoryScore` can use one
20-second premium attempt, up to three per Scan, and that optional pass is never tried again. `topicMemoryOperations.ts`
keeps a claim's wording, subject, value, and person on one line. `topicMemoryClaimReview.ts` checks one claim per topic
memory and verifies split claims against their public Findings. `topicMemoryClaimPrompts.ts` builds its
`check-topic-memory-claims` and `split-topic-memory` prompts. `topicMemorySubjects.ts` loads each Topic’s canonical
names and evidence-backed aliases for extraction, and resolves an update's claims against one index of that list. People
match on the resolved name and identifying detail. `topicMemoryReconciliation.ts` matches checked claims and split
pieces against the active Journal, with a token-budget fallback to neighbors. Past the token budget, each batch of
fifteen claims is matched in one call against the union of its claims' nearest rows. Each match call has a one-minute
timeout of its own. It allows the writer to combine a surplus candidate after checking for the same structured fact in
storage. `applyTopicMemoryJournalUpdate.ts` checks the approved ID under the Topic lock and keeps replaced wording and
evidence in history. It takes the candidate's wording only for a row that no one has rated, from a Scan no older than
the row's last one. A rated row keeps the wording its rater saw and still gains the evidence. `topicMemoryEmbeddings.ts`
embeds checked claim text. `topicMemoryRepairRows.ts` selects each repair page. `prepareTopicMemoryRepairs.ts` groups feedback and evidence by repair page. `repairTopicMemoryClaims.ts` powers `topic-memories:repair-dev`. Pass `--compound-ids
<json-file>` to repair the topic memories marked compound by a dev audit. The file contains an array of row IDs. Pass
`--audit <json-file>` with a map of row IDs to compound, incomplete, or nonclaim to repair a reviewed batch. Incomplete
claims use their linked Findings for a rewrite. Nonclaims move to history with their feedback. `topicMemoryEvidence.ts`
selects eligible Findings with their public review explanations, relevance scores, and positive ratings. It excludes
weak namesake matches without a positive rating and reads neighboring topic memories. `topicMemoryWrites.ts` commits a
completed Scan's drafts, eviction, and completion marker in one transaction. It reads the Topic's rejected wording once
for all of a Scan's writes and saves their subjects in one statement after the last write, so the Topic lock is held for
about two statements a write. `topicMemorySpend.ts` keeps one update's running spend: each model call adds its cost in
memory, the Scan row takes the total once a stage and once more as the update ends, and an update that reaches the 12
cents it reserved starts no further model call, commits what it checked, and reports the stop.
`applyTopicMemoryWrite.ts` applies a checked claim and can reactivate matching history. A row keeps its newest
`TOPIC_MEMORY_FINDING_LIMIT` Finding ids, and a statement is archived as an outdated row only if its wording or its date
is new: the same wording and date again adds its evidence alone, as does a model-confirmed update that only adds
evidence. `topicMemoryReplacements.ts` checks for a single eligible predecessor before the update takes the Topic lock.
It asks MiniMax M4 whether a later runtime or air date corrects the same event and edition. The write checks the
predecessor again under the lock, including new ratings. Saved and corrected facts stay active. `topicMemoryCleanup.ts` limits ready active rows and copies feedback for splits. The 100-row target applies
through eviction of unprotected rows. Saved topic memories and corrections stay active even if they alone exceed the
target. Queued repairs are outside the ready set. Exact matches require the same value. The write rechecks an approved
replacement under the Topic lock before moving its predecessor to history. `packages/db/topicMemoryGroups.ts` owns the
reversible grouping used by the Journal, MCP view, and label export. `topicMemoryPrompt.ts` builds the shared untrusted
prompt slice from one ranked claim per group. Its `loadBackgroundTopicMemories` supplies podcast scripts, Topic Post
Discussions and podcast episode plans. A failed read is
reported and returns no topic memory, so the Journal never fails a Scan, a script, or a plan. That slice gives each
claim's event date precision and last-seen Scan date. Each claim and each note is one line, and a claim too long for the
slice is left out while the shorter ones after it stay in. Run `bun run smoke:topic-memories` against disposable
Postgres with pgvector to exercise the write transaction and MCP membership gate. `evals/topic-memories/` replays dev
Findings through the same production proposal and write paths.

Topic chat and Scan review use `selectTopicMemories.ts` for direct evidence and relevance. The minimum similarities are
0.55 for questions and 0.65 for Resources. Exact terms and public text work without a vector.
`chat/searchTopicMemories.ts` owns the live grant, automatic page, cursor, tool and usage for one Chat Turn.
`chat/topicMemoryContext.ts` counts complete UTF-8 lines including citations and fences.
`chat/topicMemoryAccess.ts` rechecks each delivered claim and current Finding and stops a turn on denial.
`chat/topicMemoryHistory.ts` quotes checked records and qualifies partial coverage.
`chat/topicMemoryDates.ts` limits automatic and requested evidence to the reader’s calendar range.
`chat/topicMemoryAnswers.ts` checks complete ordinary sentences before delivery and keeps advice beside checked history.
`chat/chatReplyTools.ts` binds the tools and controls edit previews. `chat/chatWritingTask.ts` selects the same writer for the budget and stream. Its tests check each page and protected route. `chat/chatReplyParts.ts` streams checked ordinary sentences even on a partial page. It holds historical answers, prices and text after tool calls for final validation. It matches streamed text to the saved answer.
`chat/chatTurnCost.ts` reserves prior output on later steps and agreement only for a possible edit preview.
`exactTopicMemories.ts` preloads exact matches and revisits keys changed during a Scan commit.
`topicMemoryNeighbors.ts` reads nearby claims for an extraction or a batch of Journal comparisons.
`topicMemoryReviewProgress.ts` saves encrypted drafts and review decisions until the Scan commits.
`review/resourceTopicMemories.ts` batches up to 64 Resource vectors and returns one prompt per Resource ID.
The first Resource with text starts the shared read. A batch with no usable page skips it. A sparse page can match on the first 500 characters of fetched public text using the same read. Both scoring tiers use the same prompt. The reader's feedback affects priority and qualification. Private notes never enter it.

A version 4 Finding chapter saves the approved image hashes, reviewed animation file hashes, camera moves and exclusive
frame endpoints in its private scene plan. `videoSceneStorage.ts` serializes writes under the episode’s film row
lock. `reviewedAnimation.ts` matches approved image bytes to silent loops. The reusable host loop lives in
`assets/film/coffee-break-hosts.webm`. Its source image hash check matches the steam to `apps/docs/design/podcast/coffee-break-hosts.jpeg`,
the film illustration with bare mugs. An operator may supply additional
reviewed loops in `TOPIC_VIDEO_REVIEWED_ANIMATION_DIR`, named by the original artwork’s SHA-256 followed by `.webm`.
For eligible public chapter pictures without a loop, `pictureAnimationChoices.ts` prepares numbered crops and
`planPictureAnimation.ts` asks the vision model to confirm one crop per picture or leave it still. The chapter owns one
planning reservation. Retries reuse the validated regions. If a picture in the saved plan is no longer approved, as
after a Scan deletes the chapter's Finding, `resolveSavedVideoScenePlan` returns a plan of the pictures approved now,
and the retry makes no second planner call. `pictureAnimation.ts` renders each effect inside its crop
before `videoEncode.ts` applies the camera move and transition. `storedChapterImages.ts` recovers the same generated pictures on retry. The Three.js page and its
supervised offline browser capture are tools for reviewing visual treatments. A published film uses FFmpeg.

`topicVideo/benchmarkVideoScenes.ts` replays a reviewed local fixture through both encoders. It verifies the manifest
hashes and writes the silent parts, two narrated clips and the plan to a new private directory. `videoScene.smoke.ts`
exercises the runtime browser, encoder and cancellation. `topicVideoSlot.ts` holds a worker process's render slots,
`TOPIC_VIDEO_CONCURRENCY` of them, which a new film's render and a backfill's render wait for in one line, oldest first.
A render's 3.8-hour deadline starts once it holds a slot, and `runOutsideSlot` gives the slot back while the render
waits on a provider for its own image, its chapters' images, a chapter's plan, or a clip. A rebuild has one slot of its
own. `videoShotStore.ts` keeps each shot that a render encodes under `toTopicVideoShotKey`, named by a hash of ffmpeg's
arguments with each input file's content hash in place of its path. A render lists its stored shots once and runs inside
that listing, so `encodeVideoShots`, which every segment's encode goes through, downloads a stored shot instead of
encoding it, and stores each shot it encodes with a deletion date two days out. A rebuild keeps no shots.
`deleteStoredVideoShots` in `topicVideoFailures.ts` deletes them once the film is saved, once its render fails for good,
and once its podcast episode is removed. `renderTopicVideo` ends as skipped if its podcast episode stopped being
published while it rendered. Each owner-billed render, bookend rebuild, image, or animation charge writes a dated
Podcast Episode spend row in the same transaction as the film cost increment. A cached draw stores `costIncurredAt`
in the `cost-incurred-at` parameter of its Content-Type header. A retry reads the date with the bytes. Older draws use Last-Modified.
A platform-billed render leaves the film row's cost as it is and records what the platform
paid through `recordPlatformTopicVideoSpend` in `topicVideoRows.ts`: the render's minutes, each generated chapter image,
the film's own image, and each animation plan. A Free owner's first animated picture of the month is recorded the same
way. The publication of the replacement film rechecks the public Finding association and fetched images. Each new
version 4 chapters key identifies the ordered plans that encoded the retained pictures and their approved sources. A
poster rebuild verifies that key before copying chapters. When the check fails or an older version 4 film lacks the
binding, the rebuild encodes and swaps a new chapters part. Only the bookends count toward the owner's render cost. A
superseded rebuild leaves its uploads pending deletion and records no rebuild event.

`generatedPictureAnimation.ts` uses the account’s monthly allowance for at most one planner-selected generated illustration in a new episode. It strips provider audio and checks all 120 video frames. `generatedAnimationStorage.ts` reserves the request before sending it and binds the reusable silent video to the source image hash. Episode deletion includes both objects. Chapters share eight local effects. The paid animation and the host steam have separate slots.

`topicVideo/videoRenderResourceLimits.ts` enforces the memory and working-directory limits on film renders, rebuilds and the offline chapter capture.

The disposable Postgres Journal smoke suite, `topicMemoryWrites.smoke.ts`, shares `topicMemorySmokeFixtures.ts`. Its
Journal row checks live in `topicMemoryJournalSmokeChecks.ts`, its rating checks in `topicMemoryRatingSmokeChecks.ts`,
its add and update checks in `topicMemoryUpdateSmokeChecks.ts`, and its claim repair checks in
`topicMemoryRepairSmokeChecks.ts`.

Web search reserves a Scan in `ingest/scanSearchResult.ts` before contacting paid providers. Ingest retries reuse its public Resources and cost. Review releases the cached payload after Temporal accepts the result.

## Film poster sizes

`topicVideo/topicVideoImageSizes.ts` fills six 16:9 WebP files from a film's existing poster. The page size is
384 × 216, the list size 120 × 68 and the thumbnail 48 × 27. Each has a double-density copy. Poster creation,
regeneration and upload use the same writer. `bun run films:backfill-image-sizes` fills missing copies, skips
complete sets and preserves the film's render version.

`podcast/recentUpdatesVideoRecording.ts` claims and records the Carl and Vienna intro and outro for a recent updates video. It saves the paid result and its spend together before mixing the short theme and uploading the private recording.

`platformDashboardAiSummary.ts` selects counts, gains, ranked titles and audience places for the platform Dashboard.
`dashboardAiSummaryFacts.ts` keeps each selection's ranked titles and places together and distinguishes a missing ranking from a measured zero. The snapshot stores the AI summaries by selection. The API returns only the requested AI summary. A plain-text AI summary belongs to the default selection. The worker can reuse an earlier AI summary at the same access level while its ranking and places match. `dashboardAiSummary.ts` calls `scoreModel()` and can retry a transient failure or a missing note once. Topic, Podcast and Team Dashboards share the $2 UTC day cap with the platform Dashboard’s Week and Day windows, including retries. Each subject also has a six-attempt limit. The transaction that removes public
access withdraws both windows. `dashboardRebuild.ts` purges the cached copies and signals a coalesced rebuild.
`dashboardWorkflowClient.ts` starts the nightly and signaled Dashboard workflows. `podcast/podcastEpisodeChapterRows.ts` builds the chapter rows for a published episode.

The source reader in `crates/source-reader/` parses an Inspection's files once. `inspections/sourceReader.ts` writes its
request and the files to the standard input of `inspections/inspectionMapChild.ts`, which starts the binary on its own
input and output, so the child holds neither the files nor the result. `SOURCE_READER_PATH` names another binary.
Every stream starts with the selection's resolver manifests, each `Cargo.toml`, `composer.json`, .NET project file,
`Gemfile` and gemspec among them, and the PHP files that Composer loads for every request, which
`inspections/composerLoadedFiles.ts` lists.
`toSourceReaderResult` restores a record for each use of a package call that the binary grouped.
`inspections/inspectionSourceReader.ts` runs one batch under its limits and output budget, and
`inspections/readerTreeMemory.ts` samples its process tree's memory. `inspections/readAvailableSource.ts` reads every
selection that has an `onUnread` callback: it reads a whole selection past a time limit or with a killed child once
more, reads a one-line check file before a split, splits a batch that fails until each unreadable file is alone, and
tries a reader that cannot run three times before it returns a degraded read. Once eight files alone pass what is left
of the output budget, it splits no more and reads each batch that still waits once. An estimate and an Inspection on
the older workflow make one read.
`inspections/inspectionSourceRead.ts` joins the batches into one `InspectionSourceRead`: the repository map, the static
check candidates, the package call sites, the manifest facts and the unread paths. `toDegradedSourceRead` builds the
read of a reader that cannot run, with each file's path, hash and size and its `readerFailure`.
`inspections/sourceReaderGap.ts` records the files the reader could not read as a reader gap, writes a degraded
read's step and reports the failure once per Inspection. Every later step takes these from the read, and nothing else
in this package parses source code. `readSnapshotSource` gives the rechecks, the guidance and the comparison one read
of a snapshot in memory, and records a degraded read on the Inspection they pass.

`inspections/qualityReader.ts` sends the read over IPC to `inspections/qualityReaderChild.ts` and streams the pinned
text to its standard input. The child runs `runQualityStaticChecks` in `inspections/qualityStaticChecks.ts`, which adds
the clone, cleanup and file structure scanners to the read's candidates. `inspections/qualityFileFacts.ts` takes what
those scanners need from each file as it arrives, so the child holds one file at a time.
`inspections/qualityDependencyCandidates.ts` adds a Cleanup candidate for each declared dependency no file imports, in
`package.json`, `go.mod`, Python project declarations and `Cargo.toml`. `inspections/rustPackageFacts.ts` returns what a
read shows of each Cargo package: its root files, the crates that its files name and what stayed unknown. The Quality
checks and the Tech Stack dependency read share those facts. A Rust file is an entry point only if it is one of its
package's root files. The Cleanup checks trace a Cargo package only if the map holds every file of the package with
every import resolved. A file with a path that no declaration accounts for turns the dependency check off for its
package, and each word of that file counts as a use of another Rust file's exported name. `noStaticCallers` reports a
Rust file only under its package's `src/`, and `unusedExport` skips a library that code outside the selection can use.
A development dependency is never reported. A Rust file gets a `fileStructure` lead only past 400 lines, never for its
count of public declarations, and stays out of the import cycle check. `inspections/rustQualityChecks.test.ts` covers
these leads, and `inspections/rustUsedCode.test.ts` covers code that no plain import or call shows as used.
`inspections/securityReader.ts` sends the read's candidates and the text the same way to
`inspections/securityReaderChild.ts`. Both readers start their child through `inspections/staticChecksReaderProcess.ts`,
which fails a stream that ends before its last file. It takes each list of more than 256 items out of the request and
sends the items in parts of 256, each in an IPC message of its own, because a child that reads one large message uses
about twice the message's bytes of memory. The child puts every list back before its checks start. The Security child's
`runSecurityStaticChecks` in `inspections/securityStaticChecks.ts` adds every file's secret-shaped values, shown only
redacted, to the sinks that the source reader found called with a value that is not constant.
`inspections/secretValues.ts` finds those values and redacts them in every text a Security finding, its guidance, its
title and the field notes store. It knows the keys of each provider by their form. `inspections/namedSecrets.ts` finds
the secrets that a name marks and leaves out the placeholders, and `inspections/connectionPasswords.ts` finds the
passwords in connection addresses. `inspections/namedSettings.ts` lists the settings of a text for them, each a name
with its value. It reads a value after its name, with or without brackets around the name or a type between them, in
each language's string forms, as in Rust's `API_KEY: &str = "…"`, and searches each value for a setting inside it. It
also reads a password in a call that is named after it, after its quoted name, after an arrow, in a pair such as
`password=…` and as the default of a placeholder, in any language. A value keeps its backslashes, because a view hides
only the text that the file holds. `inspections/commandSettings.ts` holds the forms of a command, such as `mysql -p…`,
and `inspections/translationPaths.ts` names the files whose texts are translations. `inspections/literalRanges.ts` says
for source code whether a setting stands inside a literal, a regular expression or a comment, where a value with no
quotes is text and no name of a variable. The verifier accepts a `hardcodedSecret` finding only if `secretValues.ts`
finds a value in its lines, so a language that Carl reads needs its declaration forms in `namedSettings.ts` or in a
module of its own, such as `inspections/rubySettings.ts`.
`inspections/redactInspectionModelFiles.ts` returns the files as a model may read them. In every kind's view a package
file holds no credential, and in a private repository it holds a placeholder for each private server and path. A
Security or Performance view also masks each secret value of the snapshot. Every line keeps its number. The
[inspection guide](inspections/AGENTS.md#private-package-servers) shows an address before and after, and names the
modules that create the placeholders and give the real names back.
`inspections/performanceCandidates.ts` groups the read's Performance candidates by subject, 100 at most for each.
`inspections/inspectionStaticChecks.ts` supplies the shared `InspectionFindingCandidate` type. The AI guardrails check starts at
model invocations. The Worker reliability check starts at worker, queue and release definitions. The finder traces callers,
helpers and config. Supporting sites use the same range and symbol checks as the primary and the existing encrypted
sites field. The report recomputes candidates from the entire selection and reads `unfinishedSubjects` from the pass.
`inspections/inspectionRulebook.ts` scopes written conventions.

`inspections/repositoryModules.ts` detects a repository's modules from the members of
`package.json`, `pnpm-workspace.yaml`, `go.work`, and `Cargo.toml`, the top-level folders outside them, and the root
files as `.`. It measures each module by those rules. Each file belongs to one module, so the picked paths read
only their own files, and a caller passes the workspace member paths with them. `inspections/measureRepository.ts`
measures a repository at a commit from its tree listing and manifests alone: its modules, the measured size of the
picked module paths or the whole repository, the tree's sum, and the picked paths that name no module.
`toStoredModulePaths` sorts the picked paths and returns null for none.

`inspections/inspectionSnapshot.ts` writes and reads an Inspection's snapshot: the inspectable files of one commit at
the picked module paths, stored as one encrypted gzipped tar under the key `@carlnotes/db/inspectionObjectKeys` builds
from the module paths, `INSPECTABLE_FILE_RULES_VERSION`, and for a repository that is not public, the Topic. A snapshot
stored before encryption reads as it is. `storeInspectionSnapshot` writes a missing one, and
`readInspectionSnapshot` returns its files as text by path in memory, writing it again if none is stored. The writer
streams the repository's archive into `inspections/inspectionSnapshotChild.ts`, a child process under the memory
watchdog that gets none of this process's environment. There `inspections/inspectionArchive.ts` reads the tar through
`tar-stream` (its types in `inspections/tarStream.d.ts`), keeps the listed regular files, skips links, devices, and
paths that climb out, and stops past 200,000 entries or 1 GB unpacked. The child writes each validated entry to its
standard output as soon as it is complete and waits until the pipe takes it, so it holds one file at a time and a
watchdog exit loses none that it sent. Try bounded individual pinned reads for missing
paths and keep incomplete snapshots out of the cache. Nothing from a
repository is written to a disk, run, or imported. `inspections/fixtureRepositoryReader.ts` serves the evals and tests
from a fixture folder with no request: `tree/`, `releases/`, the context pages, and a `manifest.json` that holds the
tree's hash as the commit SHA.

`inspections/verifyInspectionFinding.ts` verifies a reported Inspection Finding against the snapshot with no model: its
fields and their limits, a finding type of its kind, a file the snapshot holds, a line range inside the file of at most
200 lines, a `focusLine` in the range, and the symbol name's last segment in the range as a whole word, which a
`<module>` finding skips. `inspections/inspectionFocusLines.ts` says which lines hold code to point at. A line registers
a worker if its text says so or if the source reader has a `workerQueue` candidate there. A refusal returns a reason the
model can correct, and `toUniqueInspectionFindings` keeps one Inspection Finding for each fingerprint with the latest
report's fields. `inspections/inspectionFindingFingerprint.ts` holds the fingerprint, the sha256 of the inspection kind,
the file path, the full symbol name, and the finding type, and the symbol's lines that the stored hash and the recheck
read: the whole file up to 600 lines, or 100 lines around each line with the last segment as a whole word, cut at 600
lines and marked. Its `matchStoredInspectionFindings` treats a report under a longer or shorter name of one stored
symbol as that stored row, with the stored fingerprint and symbol name.
`inspections/inspectionFindingReports.ts` holds each kind's report schema, which `toFindingReportSchema` returns for the
report tool and verification, and `toCitedSites`, which checks that each cited line is a nonempty line of the snapshot.
A Security report also cites its source, hops and sink, the controls it read, and its reach.
`inspections/verifySecurityInspectionFinding.ts` refuses an unknown reach, an unread control, an input weakness with no
cited source, and a committed credential whose lines hold no value. Its `toLimitedSecuritySeverity`, which
`limitedSeverity` calls for Security, keeps Configuration and Cryptography high at most, `regexDenialOfService` medium,
and a test or example credential low, at admission and at recheck. Only a public reach sets `isOnHotPath`, and
`affectedSites` counts the distinct source, hop and sink lines. `inspections/verifyQualityInspectionFinding.ts` checks a
Quality report's subject, cited sites and naming group, and keeps each Quality subject's severity limit.

`inspections/startInspection.ts` is the one start of an Inspection, for a manual start, the create, and the sweep.
`startInspection` returns the Inspection under way if there is one, then asks for the refusals of
`checkInspectionStart` in `inspections/inspectionStartChecks.ts` in order (the feature switch, the plans of the Topic's
owner and of the payer, a paused repository, an unchanged manual read and the payer's Budget). That file also checks
whether the quote and the schedule still hold. It then inserts the running row through `insertRunningInspection`, which
the one-running index turns into the Inspection under way, and calls `reserveAndStartInspection` in
`inspections/dispatchInspection.ts`. It holds the amount on the billed user's Budget and starts workflow
`inspection-<inspectionId>`. A rejected reservation or a workflow that does not start fails the row and releases what it
held. The create runs the three steps itself around
its transaction. `inspections/pinInspectionCommit.ts` is an Inspection's first activity: it reads the repository by
GitHub's id as `readInspectionRepositoryPauseReason` does, stores a renamed repository's owner and name, the visibility,
and the measured size on the Inspection Repository, and stores the commit with its subject, the size, and the module
paths on the row only if the row has no commit yet. If the owner starts a full read after an interrupted one, it stores
the interrupted one's commit and measures the size there. A finished read counts as interrupted too if it stored no
baseline and misses only checks of its findings. The reader's `readCommitSubject` reads the subject, the first line of
the commit's message, and `readCommitSubjectOrNull` stores a failed read as null, so the commit shows no tooltip. A pin
that finds a pause reason pauses the Inspection Repository, fails the Inspection with that reason through
`failInspection`, and releases the reservation. `inspections/readInspectionContext.ts` reads an Inspection's context
before its finding pass: the latest three releases through the repository reader with no Exa call, and at most three
pages that `toContextUrls` builds, the homepage and the README's first docs and changelog links on the homepage's domain
or in the repository's own GitHub path, read through Exa's contents endpoint or a fixture's pages. Each is trimmed to
8,000 characters, a failed read is reported and left out, the cost of Exa's reads is returned for `chargeInspection`,
and `toInspectionContextText` fences each one under the pass's nonce. `inspections/inspectionCost.ts` holds
`chargeInspection`, the one charge of an Inspection's paid calls, which adds the dollars to `inspections.cost` and
replaces the reservation by the reserved amount less that cost. It also takes two limits from the reserved cents: the
finding pass's Budget, and the limit that the architecture read shares with the checks, which starts at 1,500 cents and
grows by 15 for each finding to check. `inspections/snapshotReadTools.ts` builds `listFolder`, `readFile`, and
`searchText` over the snapshot's files held in memory as a map, so a path outside it reads nothing, and
`toInspectionTool` makes a tool from a zod input schema. For Tech Stack, `inspections/pinnedPackageChangeRead.ts` reads
metadata for the authorized commit. `inspections/packageLockfiles.ts` indexes the pinned locks once per read.
`inspections/packageDependencies.ts` combines workspace declarations from `inspections/npmDependencies.ts`, which takes
the nearest `package.json` and lockfile by the rule of `inspections/npmManifests.ts`, `inspections/goDependencies.ts`,
`inspections/pythonDependencies.ts`, `inspections/rustDependencies.ts`, `inspections/phpDependencies.ts`,
`inspections/dotnetDependencies.ts` and `inspections/rubyDependencies.ts`. `inspections/packageCallSites.ts` binds them
to source calls. PHP's are bound by `inspections/phpCallSites.ts`, C#'s by `inspections/dotnetCallSites.ts` and Ruby's
by `inspections/rubyCallSites.ts`.
`inspections/packageCallSites.test.ts` covers imports, aliases and incomplete source reads.
`inspections/npmRegistry.ts` reads npm version metadata. `inspections/packageReleaseEvidence.ts` matches it to public
releases through `inspections/packageUpstreamEvidence.ts`, which reads a package's GitHub releases across ecosystems,
and `inspections/packageChangelog.ts`, which adds the versions that its changelog lists. Packages of one repository
share its reads. If GitHub refuses a repository for the request rate, no other repository of the same ecosystem is read
for a minute. `inspections/packageReleaseNaming.ts` decides how the repository's tags and changelog headings name the
package's versions, by the rule of its ecosystem.
`inspections/packageReleaseSupport.ts` checks compatibility and maintenance. `inspections/packageRegistryFetch.ts` reads
a document from npm, the Go module proxy, PyPI, crates.io, Maven Central, Packagist, nuget.org or RubyGems.org with
retries and an entity tag cache, and follows no redirect. `inspections/packageCoverage.ts` explains missing registry or
release evidence, and its `createRegistryLookup` ends the lookups of a Go, Python, Rust, PHP, .NET or Ruby registry that
stays down. `inspections/registryPackageChanges.ts` looks each package of crates.io, Packagist, nuget.org and
RubyGems.org up once, and `inspections/registryRequestPace.ts` paces the requests to all of them but nuget.org across
every worker process.
`inspections/setNewestEntry.ts` keeps a cache within its number of entries.
For Go, `inspections/goDependencies.ts` reads the direct requires from the source reader's manifest facts and `go.sum`.
`inspections/goModuleProxy.ts` requests the Go module proxy, `inspections/goModuleEvidence.ts` builds a module's release
evidence from it and `inspections/goPackageChanges.ts` looks each module up once, with the rule that keeps a private
repository's unproven module names from leaving it. `inspections/goModules.ts` reads Go file names and module paths.
`inspections/packageVersions.ts` names the version rules of every ecosystem, and parses and orders the versions of npm
packages, Go modules, crates and Rust itself. `inspections/packageManifestPaths.ts` finds a file’s workspace and its
npm, Go, Python, Cargo, Maven, Gradle, Composer, .NET or Bundler declarations. `inspections/dotnetManifestPaths.ts`
names the build files of .NET and finds the project of a C# file, `inspections/rubyFilePaths.ts` names the files of a
Ruby project, and `inspections/folderChain.ts` lists the folders above a file.
`inspections/pythonProjects.ts` and `inspections/pythonDependencies.ts` join Python declarations to the workspace pins
that `inspections/pythonLockfiles.ts` reads from uv, Poetry and Pipenv. `inspections/parseRepositoryToml.ts` parses the
TOML files of a repository for Python and Rust, and refuses one that would hold the worker.
`inspections/pythonVersions.ts` compares Python versions and markers. `inspections/pythonRegistry.ts` reads PyPI
evidence and `inspections/pythonPackageChanges.ts` joins it to bound calls and preserves incomplete checks.
For Rust, `inspections/pinnedPackageChangeRead.ts` reads `Cargo.lock`, `rust-toolchain.toml` and `rust-toolchain` beside
a `Cargo.toml`. `inspections/rustDependencies.ts` reads the crates that each `Cargo.toml` declares, from the source
reader's manifest facts. `inspections/cargoLock.ts` reads the lock once for the packages that share it and resolves each
declaration to its one locked version. A crate with a path is local code and gets no row and no gap. A crate from git or
another registry, a crate that the workspace replaces and a declaration with no one locked version each leave a gap that
holds no address. With no lock only a requirement of one exact version names the installed version.
`inspections/rustRegistry.ts` reads a crate's public metadata from crates.io with no credential and builds the crate's
release evidence. Every worker process shares one Redis slot for its requests, at most one a second. crates.io also
finds a crate under a similar spelling, so a response that names another crate is refused. A yanked release counts as
retracted, and only a link to another crate's page on crates.io in its yank message names a replacement. A private
repository's crate is looked up only at a version that is on record as public, which a public repository's read records
by name, version and checksum. A registry that stays down past its retries ends the lookups, and every later crate
keeps the same gap.
`inspections/rustReleaseTags.ts` decides which of a repository's release tags name the versions of one crate, and
`inspections/packageUpstreamEvidence.test.ts` covers those tags and the crate's changelog. A crate's Fix Prompt cites
each requirement line and names `cargo update -p <crate>@<installed> --precise <version>`, `cargo check` and
`cargo test`.
`inspections/rustPackageTestFixtures.ts` holds the Cargo files, a `Cargo.lock` written from a list of packages, the
crates.io stub and the saved report of one finder run that the Tech Stack tests share.
For Java and Kotlin, `inspections/mavenDependencies.ts` and `inspections/gradleDependencies.ts` read the packages of
each Maven module and Gradle project, `inspections/mavenRegistry.ts` requests Maven Central, and
`inspections/mavenPackageChanges.ts` looks each version of a package up once. The inspections guide's
[Maven and Gradle packages](inspections/AGENTS.md#maven-and-gradle-packages) names every file and rule.
For PHP, `inspections/phpDependencies.ts` reads the packages that each `composer.json` requires at the versions that
`inspections/composerLock.ts` reads from `composer.lock`, and `inspections/packagistRegistry.ts` requests Packagist. The
inspections guide's [Composer packages](inspections/AGENTS.md#composer-packages) names every file and rule.
For C#, `inspections/dotnetDependencies.ts` reads the packages that each project ships at the versions that the project
files and `packages.lock.json` decide, and `inspections/nugetRegistry.ts` requests nuget.org. The inspections guide's
[NuGet packages](inspections/AGENTS.md#nuget-packages) names every file and rule.
For Ruby, `inspections/rubyDependencies.ts` reads the gems that each `Gemfile` and gemspec declares at the versions that
`inspections/gemfileLock.ts` reads from `Gemfile.lock`, and `inspections/rubyGemsRegistry.ts` requests RubyGems.org. The
inspections guide's [RubyGems packages](inspections/AGENTS.md#rubygems-packages) names every file and rule.
`inspections/packageChangeCandidates.ts` matches release evidence to workspace calls, `inspections/packageChangeText.ts` writes what each change says, and `inspections/packageReleaseNotes.ts` splits a release note into the clauses it matches. `inspections/groupPackageChanges.ts` combines the same change of several workspaces. `inspections/npmPackageChanges.ts` looks each npm package up once, and `inspections/packageChangeFinder.ts` saves the verified list. `inspections/verifyPackageChanges.ts` keeps one Inspection Finding per fingerprint and saves each action’s verified fix separately in the encrypted inspection. `inspections/rankPackageFeatureAdoptions.ts` scores at most 20 adoptions on the existing inspection alias.
Its worker cache retains only numeric scores and a digest. Refresh access, release evidence and Takeaway versions before reuse.
`inspections/repositoryJournal.ts` publishes an inspection read's Takeaways and saves a reader's vote, each under the
pool's lock. `inspections/repositoryJournalReads.ts` returns the Takeaways a read, a script and the Codebase checklist
include, and `inspections/repositoryJournalScope.ts` resolves a Topic's pool and the source Topics a reader may read.
Security writes only security Takeaways, and only a Security Topic reads them.
Carl supplies Fix Prompts for coding agents and never writes to GitHub.
`inspections/packageReplacementReviews.ts` matches reviewed manifest evidence to the selected calls and authorized Performance findings.

`inspections/findInspectionFindings.ts` reads architecture first on new scoped full reads of Performance, Quality and
Security. The finder and architecture read both resume from the checkpoint. `inspections/inspectionFinderScope.ts`
selects the area and shared context.
`inspections/inspectionFindingPrompts.ts` holds each kind's pass and writes
its system prompt, its shared context, and each subject session's task. `inspections/inspectionSubjectProgress.ts` gives
each subject session an equal share of the Budget left, ends the pass at its time limit of two finding attempts from
`stageTimeouts.ts`, tracks unfinished subjects, and keeps verified findings and spend across sessions. A session's first
message counts its reads and names the latest ones and the next unread files.
`inspections/inspectionSubjectContinuation.ts` keeps a session reading until it has read every file in its scope or
spent its share: a final message with files unread is answered with them, a refused, failed, or twice truncated turn and
a final message with no text start the session again, and three continuations in a row without a new read in its scope
end it as unfinished.
`inspections/inspectionFindingTurn.ts` sends each turn through the proxy’s Messages route and counts its usage.
Claude routes request prompt caching and support server-side compaction. At a session's share of the Budget the final
turn disables tools.
`inspections/inspectionCheckpoint.ts` limits encrypted conversation saves to one every 30 seconds plus a final flush.
`inspections/readInspectionArchitecture.ts` is the architecture read, whose components, edges, and risk places code
checks against the snapshot and the tree. It and the rechecks send their one schema-locked call with no tools through
`inspections/schemaLockedInspectionCall.ts`, which returns the parsed output or null, the stop reason, and the dollars.
`inspections/inspectionRecheckModel.ts` builds and validates model rechecks. `inspections/recheckInspectionFindings.ts` rechecks each stored finding that the pass did not report, after the pass
and before the comparison. Tech Stack uses local evidence only. A gone file or symbol is absent without a call.
A file outside the snapshot gets no result. For Performance, Quality and Security, each call reads the symbol's lines
under the limit the architecture read left, committing its result and charge to Postgres. A Security finding
keeps its stored evidence like the other kinds, and a Security recheck of an incremental read also reads up to four
changed files that import the finding's file or that it imports. For a finding that the last Inspection left unverified,
neighbors that did not change can fill the four places. Its recheck can clear the hot path flag but never set it.
`loadRecheckableInspectionFindings` reads the Topic's open, reopened, and fixed unverified findings.
`inspections/inspectionCheckOrder.ts` orders the rechecks and the second checks: critical findings first, then the ones
an earlier Inspection left without a second check, then the rest by severity. The rechecks take the fixed unverified
ones before all of these. Its `MAX_PARALLEL_CHECKS` lets eight checks run at once. A check whose highest price no longer
fits the limit is left to the next Inspection and reports no error.
`inspections/inspectionFindingChanges.ts` is the comparison's table as one pure function over the reports, the
recheck results, and the stored rows, and `inspections/compareInspectionFindings.ts` applies it in one transaction
under the Topic's row lock: the rows, new ones in batches of 500, the events, the four counts, the inspected line count,
the report card, and
`findings_written_at`, which a second call finds and writes nothing. A model that sees a stored problem no more closes the
finding only if the pass finished its subject. A finding marked fixed after the start of the Inspection stays marked. If
the Inspection continues others, the start of the first one counts. `inspections/inspectionReportCard.ts` computes the
report card in code from the findings as the comparison writes them: penalty points by severity, half again on the hot
path and half again once reopened. `n` equal findings of one type in one subject cost as much as `√n` of them. The points
over the square root of the inspected lines, in units of 10,000, map to a score as a percent to two decimals, overall and
for each of the kind's subjects. A change of this formula or its constants needs a new
`INSPECTION_SCORE_FORMULA_VERSION`, because two scores compare only within one version. After such a change,
`bun run inspection-reports:rescore` prints the new score of each published report, and `--apply` saves it.
`readWrittenFindingCounts` returns the counts when available. A fallback write keeps comparison counts null and preserves unresolved issues. Grade finished areas on a partial report and badge. With zero graded areas show issues and coverage only.
A partial report keeps its read as the baseline if it misses only follow-up checks, as
`inspections/missedInspectionChecks.ts` decides, and readers then see no partial label. Any other partial report leaves
the last complete baseline intact.
`inspections/updateInspectionFieldNotes.ts` writes an Inspection's field notes after the comparison: one schema-locked
call over the architecture read, the Topic's findings, the dismissed ones with their reasons, and the active field
notes with their ids, under what the architecture read and the checks left of their shared limit. One transaction
adds at most 12 new notes, marks the outdated ones, and records the Inspection on the kept ones, and an Inspection that
already wrote or kept a note makes no call. The call reads each note's raters' notes and the rejected notes, and drops a
new note that repeats a rejected one. `inspections/inspectionFieldNotes.ts` reads the active field notes, and
the finding pass, the architecture read, and the inspection podcast episode script take their texts as background
through `prompts/inspection-field-notes-background.md`. Customer copy calls the field notes the Binder.
`inspections/writeInspectionFindingTitles.ts` titles a Topic's untitled findings in batches of at most 100. Each batch
is one schema-locked call on the `inspectionFindingTitles` role, a title and a shorter title for each finding, keyed by
id, and is saved before the next. Code keeps the first title that is one line of at most 8 words and 80 characters with
no quotation mark and no file path or file name. A batch that titles nothing is the last. A finding whose titles both
fail stays untitled for the next Inspection, and the caller charges the returned dollars.
`inspections/rankInspectionFindings.ts` ranks every open and reopened Quality issue by severity, affected modules,
affected sites, reopened status and fingerprint, and every Security issue by severity, hot path, reopened status,
affected sites and fingerprint. The podcast episode covers the first 30. Fix all uses up to 500 issues the latest
inspection read in the default Quality severity ranking.
For Performance, Carl ranks open and reopened findings by severity in one schema-locked
call on the kind's `inspection` alias, over up to 400 of them, through `prompts/inspection-finding-ranks.md`. Code keeps
the ids it gave, once each and at most 30, and one transaction replaces the Topic's `severity_rank` values, 1 for the
most severe. A call with no result is reported and leaves every finding unranked, and the caller charges the dollars.
`inspections/inspectionStages.ts` holds the workflow's steps outside its paid calls: the pinned row each activity
reads, the commit's snapshot and tree, each stage with the reservation it holds, the recording's renewal, the success
with the inspected commit, the topic video's status, and the failure. `inspections/inspectionEmailRead.ts` loads the permitted rows. `inspections/sendInspectionEmail.ts` sends the
report email after comparison. Batch receipts let retries skip recipients already reached. Redis keeps the encrypted original report and recipients for 24 hours alongside batch receipts.
The sender checks each batch’s access again before delivery. `podcast/inspectionRevision.ts` stages a resumed recording until its audio and chapters can replace the interim edition together. `inspections/inspectionModelTestStub.ts` stubs `inspectModel` and the alias prices for the inspection tests.
`inspections/inspectionRepositoryPause.ts` holds an Inspection Repository's pause. `readRepositoryOrPauseReason` reads the
repository by GitHub's id and returns `unavailable` for not found or not public and `archived` for an archived one, and
`readInspectionRepositoryPauseReason` measures what fits and can clear a historical size pause.
`pauseInspectionRepository` sets the pause only on a row not already paused for that reason, so one pause sends one notice
through `sendInspectionRepositoryNotice`, which the schedule's budget notice shares, under a key that names the pause. At `unavailable` it makes the Topic
private through `refreshChangedTopic`. A private grant loss removes the affected Topic's snapshots. Confirmed
repository privacy changes clear the entire repository prefix. `inspections/checkInspectionRepositoryPause.ts` runs Check again, restores saved visibility for public repositories
and skips missed schedule slots. `inspections/revokedRepositories.ts` checks previously public repositories by GitHub ID
without the App. It follows transfers and stops new work when the owner removes access. It skips the public check
for repositories stored as private and for signed events that confirm deletion or a switch to private.
`inspections/transferInspections.ts` gives Inspections to another owner inside the caller's transaction: it locks the
Topics and their repositories in the order of a start, a pause and a delete, refuses a changed owner, open work, a kind
that the next owner already has and a missing note, then changes the owner columns and leaves the Inspections paused.
Recordings, films and emails count as open work for a day after their last change. After the commit `endStuckMedia`
saves older recordings and films as failed, because a film that the sweep starts again would bill the new owner.
What a past run cost stays with its `billedUserId`. `inspections/installedRepositoryReader.ts` `createNextOwnerReader`
reads the repository for the estimate that a person gets before they take it over.
`inspections/repositoryReaderTestFixtures.ts` holds the repository fixtures the inspection tests share.
Only a repository public at the Inspection and still public at delivery gets a detailed email.
`toRestrictedInspectionEmailProps` keeps the selected titles, Topic link and the episode's cover, title and link.
A retry can narrow a detailed copy while retaining its original delivery IDs. `pushNotify.ts` names a non-public
inspection room generically and keeps the ID-based link. Publishing an Inspection creates no push.
`inspections/inspectionEmailContent.ts` builds the public inspection email's subject and shared props from the counts, the
first five findings with their GitHub permalinks, the commit's subject, and the podcast episode with its cover url
from `toEmailPodcastCoverUrl` in `scanEmailContent.ts`, with no database read, and `toInspectionMessage` one
recipient's message with their unsubscribe link. Its `toChapterOrderedFindings` is the chapter order the email and the
inspection podcast episode share: Carl's severity rank, then impact, then the given order, last seen first.
`inspections/planInspectionPodcastEpisode.ts` plans an inspection podcast episode with no model: one chapter for each
open or reopened finding in chapter order until 150 minutes or 30 chapters, or the architecture chapter alone
at the kind's longest if no finding is left to narrate, with the counts after the Topic's first inspection podcast
episode, the modules left out, the risk places, and the dismissed findings the sign-off mentions. It writes the
`episodes` row of kind `inspection`, never short, keyed by the Inspection.
`inspections/inspectionPodcastEpisodePrompts.ts` builds the outline and chapter prompts, and
`inspections/inspectionPodcastEpisodeScript.ts` sends them to `inspectionScriptModel`'s alias for the kind's default
model, or the customer's model on an own key, pricing each call at the alias that served it.
`inspections/inspectionScriptChecks.ts` checks each draft's components, highlight and titles,
repairs the last draft, and fails a script whose chapters are not the planned ones in order, and
`inspections/writeInspectionPodcastEpisodeScript.ts` writes the outline, each chapter, and the saved script, one
segment with the cold open in the first chapter and the sign-off in the last.
`inspections/publishInspectionPodcastEpisode.ts` publishes it with each chapter's GitHub url at the pinned commit and
the visuals of `topicVideo/inspectionVisuals.ts`, read once from the snapshot and the architecture read.
`podcast/inspectionPodcastEpisodeMix.ts` cuts the two theme cues and writes the chapter markers its encode joins in.

`podcast/podcastEpisodePromptBlocks.ts` loads the publishing limits and dialogue rules for both shows.
`bun run inspection-findings:backfill-titles` runs `scripts/backfill-inspection-finding-titles.ts` for older findings.

`topicVideo/inspectionDiagramMotion.ts` animates the paths that `topicVideo/inspectionChapterImages.ts` highlights.

## Telemetry

`inspections/prepareInspectionSnapshot.ts` prepares selected files in memory. `inspectionSourceReader.ts` measures `inspectionMapChild.ts` and its descendants through `readerTreeMemory.ts`, which reads `processTree.ts` and procfs. The source reader names a file it could not read in `unreadPaths`. The parent checks that each file has one entry or one unread path, and records only the count. `inspectionMeasurements.ts` merges observations. `staticCheckCounts.ts` counts candidate batches. Run `bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/model-calls/tree` without service settings.

Use `--runs 3` for medians or `--scaled` for the first tree limit. `scripts/inspectionReaderBenchmark.ts` counts
prepared bytes and lines and builds the synthetic copies. If the copies would pass the archive's 200,000 entries, it
repeats the body of each Python, Rust, Java, Kotlin, PHP, C# and Ruby file inside the file, up to 16 times. A Java,
Kotlin, PHP or C# file keeps its imports once. A Python `__init__.py`, a Rust crate root, a `mod.rs` and a Rust file
that declares a module in another file stay as written. So does a PHP file that opens with code and ends with HTML, or
the reverse, a `Gemfile`, a gemspec and a Ruby file with data after `__END__`. If the last copy holds a file of one
Cargo crate, the benchmark finishes every crate. It also finishes the last copy of a Maven, Gradle, Composer, .NET or
Bundler project. So each copy resolves its own imports and path dependencies.

`--static-checks` measures the static check child of the kind, `--snapshot-child` measures `inspectionSnapshotChild.ts` on a packed copy of the files and then lets go of the texts it packed, so each slot's files are the only copies, and `--slots 2` runs two reads at once. `scripts/inspectionReadSlots.ts` holds in each slot what a finding pass holds before its first model call, and `scripts/slotChildMeasurements.ts` measures the child processes that a slot starts. Each run after a size's first also loads the first run's read evidence through its column once the source is read, as a later Inspection loads the last read, and every run packs and encrypts its own evidence at the end. `priorMapFiles` counts the files of the map it loaded, and a map that `decodeReadEvidence` rejects fails the run. `storedMapBytes` and `storedMapCalls` are the packed size and the call count of the map that a run stores.

`inspections/pinnedInspection.ts` loads the pinned repository row, snapshot and checkpoint for the Inspection activities. `inspectionStages.ts` owns transitions and reservations.

`ingest/selectTopicMemorySearchQuery.ts` shares `chooseTopicMemoryLead` with the isolated Memory search eval.
The episode script eval uses the pipeline's own checked drafting and repair loop before checking the listener's script.

The Inspection guide covers Swift project files, release and pod sources, module ownership and private packages.
`packageSkills/skillPackageReleases.ts` uses the same Swift release evidence for public Skill Topics.
`packageSkills/swiftGuideDeclarations.ts` reads the names and enum labels a public guide discusses at both tagged commits.
`packageSkills/languageSkillChecks.ts` checks Swift entry text. Only the separate Skills repository runs Swift.

## Skill Topics

In `packageSkills/`, `skillPackageReleases.ts` and `skillGuideSources.ts` reuse Inspection metadata, release order and
source links. `packageDisplayName.ts` reads how the maker writes a package's name, such as ESLint for `eslint`, and
`skillTeamLanguage.ts` which language a package is made for.

`skillGuideDiscovery.ts` finds the pages of a guide: shared Topic sources, registry sites, guide files of the public
repository and the pages that a release links. `skillReleaseNotes.ts` reads the release pages of an npm package and puts
the releases of any package in the order that a job reads them. A tag with a version alone belongs to an npm package
only if the repository has its name or the `package.json` at that tag names it. `readGuidePage.ts` reads one page, and
`skillGuideSections.ts` splits it at its releases. A page about an upgrade stays whole. A changelog and a release page
keep only the lines that tell of a change. The fixes of a release get sections of their own. Each section repeats the
headings that it stands under. Dense changes are split by heading and list item, and repeated navigation at the end of a
guide is skipped. Once a day `isSkillGuideCurrent` checks that the page of a published entry still belongs to the
package.

`collectSkillEvidence.ts` collects a job's sections from the registry, GitHub and the documentation pages, and fails if
GitHub refuses a request on the job's first day. A changelog or a release page adds only the releases that no page
before it explains. `findSectionRelease.ts` says which release a section is about. A section without one is left out,
because each of its entries would be refused. Breaking changes come first and fixes last. Only a page whose request
fails is a gap. `collectSkillEvidenceProcess.ts` runs the collection in a child process, `collectSkillEvidenceChild.ts`,
because a hostile page can keep the link search busy for minutes. The child process gets `GITHUB_PUBLIC_TOKEN`,
`REDIS_URL` and no other secret. A new setting that the collection reads joins that list. `loadSkillEvidence.ts` loads a
job's guide sections and keeps them until the job ends, for a day at most. `popularPackageGuides.test.ts` finds the
guides of nine widely used packages in repositories with the real layout.

`proposeSkillEntries.ts` builds the writer's request and `skillWriterResponse.ts` reads complete values from a cut-off
reply. `skillEntryFromProposal.ts` turns a proposal into an entry with its bounds and its id, or refuses it.
`languageSkillChecks.ts` limits example inputs before the source reader parses them. `exampleObservations.ts`
reads what the public checker recorded for an example, and `skillAdviceChecks.ts` binds wording and literals to that
result. `skillMigrationAdvice.ts` separates source fixes from other changes and
refuses test values. `skillEvidenceRules.ts` binds each fact to the release text. `skillGuideReads.ts` selects missing
sections and identifies repeated proofs. `skillGuideAttempts.ts` resumes from the last priced receipt, keeps uncertain
holds and uses confirmed changes to focus new reads. Each run of a job leaves time to settle the last request.

`refreshSkillGuides.ts` schedules one guide job per registry, package and writer version and revalidates existing
entries. `startSkillExtractions.ts` starts one workflow for each unfinished job, for the sweep and for the save of a new
Skill. `extractSkillEntries.ts` reads a guide three times and its fixes once, after the first read of everything else.
It tries a guide that could not be read once more before the job ends. With `skillWriterReceipts.ts` it accounts for
each change, attempt and hold. The public count of changes that no check covers takes the newest guide job that has
ended and the Scans after it, so a new writer version counts no change twice. On the isolated database
`extractSkillEntries.integration.test.ts` checks a stopped, cut-off, refused, unfunded and withdrawn job,
`startSkillExtractions.integration.test.ts` checks which jobs a sweep starts, and `skillChangeCount.integration.test.ts`
checks the public count. `skillJobTestFixtures.ts` creates the guide job that all three share.

`syncSkillPublications.ts`, `publishSkillFolder.ts`, `skillCheckReport.ts` and `renderSkillFiles.ts` manage the checked
folder. `skillReleaseFixes.ts` checks release corrections before publication. `renderSkillPublication.ts` writes the
verified Topic credit, version summary, descriptive index and linked details without changing the paid writer revision.
`skillReleaseChecks.ts` applies the version observations and narrows a regressed range. The public repository alone
executes examples.

See [Inspection Skill reviews](inspections/AGENTS.md#skill-entries) for the local package resolver, review plan, pricing and recovery. The ordinary result precedes the entry review on both paths.

In `packageSkills/`, `syncSkillPublications.ts` publishes a Skill in steps, one for each run of the publishing job. A
pull request of the public repository merges only if every change in it passes, so `chooseSkillFolderEntries.ts` puts
the passed changes and the public ones into it first and all others into the next one. `saveSkillCheckResults.ts` saves
what a finished check means for each change: a proof, the next range, a repair or the end. A pass on a pull request
publishes nothing. Only main's check does. `findNextSkillRange.ts` halves the releases between the newest one that
passed and the oldest one that failed. `repeatUnrunSkillChecks.ts` checks an unchanged folder once more if a change had
no result. That change then gets its one repair, or it ends as `notTestable` with the reason. If no change had a result,
the folder waits six hours for its next check. `skillFolderFiles.ts` reads a package's folder at a commit and compares
it with the generated files.

`syncSkillPublications.integration.test.ts` runs the publishing job on the isolated database until nothing waits.
`skillRepositoryStandIn.ts` stands in for the public repository and its checks. `skillPublicationTestFixtures.ts`
creates the waiting changes and says what a check finds at each release.
