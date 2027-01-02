# packages/models/

Use `prompts/inspection-authentication-evidence.md` to check the observable effect of an authentication claim.
Shared Inspection judgments use `prompts/inspection-collection-growth.md` for weak filtered collections,
`prompts/inspection-page-findings.md` for a page lead in a project without components and
`prompts/inspection-incomplete-verdict.md` for the final attempt after an invalid answer. All are versioned fragments.

`prompts/summarize-personal-sources-context.md` defines the bounded private rewrite. Its pipeline builder fences all received text.
`spendReservations.ts` includes Personal sources context calls, whose costs live in DB spend rows instead of later Scan costs.

`privateModelOptions.ts` disables the app's SDK telemetry for private calls. `embedPrivateVectors` in `models.ts`
requires the owner's key and uses these options for transient Personal sources routing. Chat streams use
`PRIVATE_MODEL_STREAM_OPTIONS` to keep raw SDK errors out of logs. `privateModelErrors.ts` strips provider details while
preserving a spent budget.

`@carlnotes/models`, every model call, user key, budget, prompt, and moderation check: where the api, the pipeline, the
worker, and the evals all start. It imports `@carlnotes/db`, `@carlnotes/server`, and `@carlnotes/contracts`, with `ai`,
`@ai-sdk/openai`, and the Langfuse and OpenTelemetry packages.

- `writingModels.ts` maps writing tasks to the measured Standard deployments and prices their reported tokens.
  `writingModels.test.ts` compares each task's real SDK route and rates with `litellm-config.yaml`.
  `inspectionKeyResponse.ts` handles Inspection key rejection in the shared transport.
- `models.ts` — the AI SDK model factories and `fetchLiteLLMModel`, the HTTP transport that sends the message redaction
  header on every inference request. Use the same transport for direct HTTP calls. The request tests cover the SDK and
  its direct HTTP callers, and `scripts/litellmModelRequests.test.ts` checks for transport bypasses.
  `litellm.ts` manages the user keys that those calls bill to, over
  `litellmProxy.ts`, the proxy's key api that creates, deletes, and reads a key. A key is created at signup, or by
  `loadOrProvisionUserLiteLLMKey` before a user's first model call if that user has no key. A key is also replaced,
  read, and reset on the first of the month by the reset job (`apps/worker/resetMonthlyBudgets.ts`), and
  `isUserLiteLLMKeyBudgetStale` tells billing whether a key's max budget still matches its user's budget.
  `loadBudgetExhaustedUserIds` returns which of many users spent their key's budget, from one query and one proxy call.
  Every proxy admin call times out after five seconds. A Scan creates its owner's missing key before any Source runs.
  `litellmTestFixtures.ts` is the stub proxy, the proxy that cannot be reached (`stubUnreachableProxy`, which the api's
  scan route tests and the worker's scheduled topic limit tests share), the connection pool stub that keeps the call
  order, the user row, and the setup and restore that each LiteLLM test file runs around every test.
  `modelPriceTestFixtures.ts` holds Claude Fable 5.2's and GPT-6.2 Astra's prices per token and `toModelInfoEntry`,
  the proxy's model info entry for an alias at a model's prices, for the price, budget, and script tests.
- `modelCallRetry.ts` — `runModelCall`, the runner a Scan's scoring, embedding, and scan report calls go through. A
  rate limit, a 408, a 5xx, or a timeout waits what the response's `Retry-After` names, read in its plain and
  `llm_provider-` forms, or a jittered backoff, and tries again: at most 5 attempts, 30 seconds a wait, 60 seconds in
  all, no new attempt after 3 minutes, and no wait past the review attempt's `modelCallWaitDeadlineAt`. A spent
  budget, another rejection, and an output that fails its schema end the call at once. Each covered call passes
  `maxRetries: 0`, and the embedding helpers take a `maxRetries` that defaults to the AI SDK's own.
- `modelCallFailure.ts` — `toModelCallFailure` sorts a failed call into a spent key budget, a failure that another
  attempt can fix, or a rejection, and `toRetryableModelCallFailure` sorts a thrown fetch error. The runner, the speech,
  the transcription, and the topic image calls share it. `isOutOfCreditResponse` recognizes Anthropic's refusal of an
  account without credit, which has the status 400. It pauses an Inspection as an outage does.
- `budget.ts` — the best-effort dollar rates for paid calls, and what calls cost. `premiumModelCost` prices scoring's
  input and output usage before validation. It also prices the calls the api meters itself: `speechCost` by its speech
  tier and `transcriptionCost`, and `toEstimatedTokens` turns a text length into the tokens a cost estimate prices.
- `scanBudget.ts` — a Scan's one Budget, which every scan stage charges; nothing spends outside it. A Resource reserves
  its largest cost in the Budget's `reservedDollars` with `reserveScanSpend` before its paid section and releases it
  with `releaseScanSpend` after. A Resource starts while the spent and reserved dollars are below the Scan's limit, so
  a final Resource can take spend past the soft limit. A billed failure and a retry both count. The heartbeat checkpoints
  `toCheckpointBudget`, the settled spend without the reservations or the wait deadline, and `toResumedBudget` starts
  a retried attempt with neither. `modelCallWaitDeadlineAt` is the moment after which no model call in the review
  attempt waits to try again, and `canScoreResource` starts no new Resource. `chargeLimitExempt` charges the X reads,
  which `Scan.cost` includes and the spend limit leaves out. The shared `SCORE_OUTPUT_TOKENS` bounds ordinary and
  private scoring.
- `spendReservations.ts` — `reserveUserSpend` reserves a chat turn's, its suggested reply's, a transcription's, or a
  spoken part's largest cost
  against the user's monthly budget, a soft limit: the call starts while the app's own monthly spend sums and the open
  reservations in the Redis sorted set `spend-reservations:<userId>` are below the budget, even if its largest cost
  would pass it, so the month passes the budget by at most about one call's largest cost. One Lua script decides and
  adds. A spoken part is rejected by recorded spend alone, since its chat turn already holds a reservation. A budget
  that the spend and open reservations have reached returns `"rejected"`, and a reservation is released once the call's
  spend row is written or the call fails, or expires after the call kind's longest run plus a minute. If Redis cannot
  run the script, a user under budget runs, and the call's release still removes a member the script may have added
  late. `transcription.ts` prices its largest cost as `MAX_TRANSCRIPTION_DOLLARS`, and `speech.ts` a spoken part's as
  `maxSpokenAnswerDollars`. `spendReservationTestFixtures.ts` stubs `reserveUserSpend` for the api tests, with a release
  they read.
  The `inspection` kind is held whole by an id of its own across the activities that spend it.
  `reserveWholeUserSpend` reserves the whole amount only if it fits in the remaining budget less every open
  reservation, so two paid actions cannot both pass a gate on one budget. `replaceUserSpendReservation` replaces an
  Inspection's reservation at each checkpoint and stage write by what it may still spend, three hours before the
  recording stage and `INSPECTION_RECORDING_RESERVATION_MS` from it on, and `releaseUserSpendReservation` ends it.
  `loadUnreservedBudgetCents` is the remaining budget less the open reservations, which the start gates read.
- `telemetry.ts` traces model calls in Langfuse on its own tracer provider beside Sentry's, and both processes start
  Sentry before it.
- `speech.ts` sends one two-speaker call per chapter through LiteLLM's Gemini pass-through and returns a WAV, and one
  single-speaker call in the answering host's voice for a spoken chat reply, which ffmpeg encodes to a 64 kbps MP3, or
  returns as the WAV if the encode fails. It reads the speech model from `@carlnotes/server/podcastEpisodeSettings`.
  `speech.smoke.ts` (`bun run smoke:speech`) checks both against the live proxy.
- `topicImageModel.ts` renders a topic's image through LiteLLM's Gemini pass-through on the user's key, the cheaper
  model for a create, a backfill, and an admin render and the better one for an editor's Regenerate, and prices each
  by its image tokens. Fireworks has no serverless image model on the platform's key.
- `ffmpeg.ts` runs one ffmpeg process through its pipes, for the chapter join, the api's cover encode, a chat
  recording's transcode, and a spoken chat reply's MP3. `runFfmpeg` takes a required `timeoutMs`, so no caller runs
  ffmpeg without a time limit, and a `signal` that kills the process once it aborts. `transcription.ts` transcodes a
  chat recording to 16 kHz mono WAV, reading only the containers and codecs a browser records, and transcribes it
  through Google's Interactions API on LiteLLM's Gemini pass-through on the user's key with store set to false, so
  Google keeps no recording. A WAV with no samples is silent and makes no call. The proxy charges the key for a
  transcription from its own price table, as it charges speech, and the api's spend row, priced by `transcriptionCost`
  in `budget.ts`, agrees with it. The app's monthly budget reads the api's spend rows.
-  No scanner reads untrusted text. Injection defense is the nonce fence in `prompts/write.ts`, schema-locked outputs,
  and model calls with no tools, as the README's "Content safety and injection defense" describes. One pipeline call
  binds tools, and every other pipeline call binds none: an Inspection's finding pass binds four, `listFolder`,
  `readFile`, `searchText`, and `reportInspectionFinding`. Each tool reads the snapshot's files in memory, and none
  reaches a network or writes outside the call's results.
- `models.ts` `inspectModel(inspectionKind, litellmApiKey, role)` uses the selected model in the activity’s
  `withInspectionCalls` context, on the alias that `inspectionModelAliases.ts` `toInspectionModelAliases` maps the kind,
  the model, and the role to. That file also lists the Security aliases and reads the deployment behind an alias. The
  default is Claude Opus 5.6. Claude Fable 5.2 keeps its original aliases. Opus, GPT-6.2 Astra and GPT-6.2 Sol have
  their own routes in `litellm-config.yaml`. The provider keys are `INSPECTION_ANTHROPIC_API_KEY` and
  `INSPECTION_OPENAI_API_KEY`. Customer connections use their verified model. The Messages client calls `/v1/messages`
  with `INSPECT_MODEL_TIMEOUT_MS` and `INSPECTION_OUTPUT_TOKENS`. Only the Claude routes request Anthropic compaction.
  The full read and podcast script use high effort. A call that no Inspection bound runs the kind's default model,
  which `DEFAULT_INSPECTION_MODEL` names. `inspectionScriptModel` returns the kind's default model for every
  platform-paid script. With a Fable override the recording workflow retries `code-inspection-model` before
  requesting Opus on `code-inspection-model-fallback`. Other defaults use their full-read alias. After retries,
  the standard Anthropic and both OpenAI defaults can switch tiers within their provider. Security stays on
  Claude Opus. `inspectionOpusRecovery.ts` retries a 5.6 schema stop once before sending that same request
  to 5.5. A refused Security check or a cyber refusal goes directly to 5.5. Keep the customer's provider,
  credential version and verified deployment requirement. A retention rejection applies to the whole Inspection.
  Save each physical receipt before retrying. Only the accepted response belongs to the reusable result.
  `inspectionDecisionModel.ts` keeps shared reads, analysis, guidance and rechecks on Opus 5.6. Security
  always uses Opus. Other platform readers keep Fable for guidance and rechecks outside Security.
  For platform-paid reads, Anthropic receives the cited source for these decisions
  even when discovery uses OpenAI. Keep customer connections on their verified provider and model. Check
  the deployment before sending and the served model before accepting the judgment. Keep the same payer
  throughout the read. Independent writing tasks have their own routes.
  `inspectionModelResults.ts` restores paid outputs for matching evidence and holds the cost of late script calls
  while their receipts settle. A failed receipt write leaves its hold in place until expiry. Older recordings
  that omit `useFallback` can retry a confirmed free rejection within the same activity.
  `readInspectionModelPrices` and `litellmProxy.ts` `readLiteLLMModelPrices` read an alias's four per-token prices from
  the proxy's `/model/info`, kept for 5 minutes, so a model swap in the config swaps its prices too. `budget.ts`
  `inspectModelCost` prices a call at those prices, pass by pass when a call compacted, and `aliasModelCost` prices a
  script call. Use `inspectionModelRouting.ts` for priced retry reservations and the permitted fallback provider.
  `inspectionGrantTestFixtures.ts` supplies the shared grant in `inspectionProviderFallback.test.ts` and the call tests.
  `inspectionCallContext.ts` keeps the payer and model separate for each call. `inspectionModelCalls.ts` records each
  physical call. `markLostResponse` in `inspectionProviderRequest.ts` marks one whose response was lost while its worker
  ran: a closed connection, a 500, 502 or 504, or a body that broke off or names no usage. It leaves out the roles that
  are not in `repeatableInspectionCallRoles`, such as the field notes and the ranks. `inspectionModelCallUsage.ts`
  reads its response's token counts and cost and keeps the returned model ID beside the routing alias on each
  Inspection model call. A call without a usable provider ID can use its single configured deployment at the time of
  the request. The admin table labels that value as configured and never resolves an old call's model against the
  current catalog.
- `userPaidCalls.ts` — `runUserPaidCall`, the gate and the record of a user's paid call that has no row of its own:
  a url attachment's page fetch, a url Source's screening fetch, and a source suggestion's web search. It reserves the
  call's largest cost against the user's monthly budget, returns `budgetSpent` with no call made if the budget is
  spent, and records what the call cost as the user's `spends` row.
- `inspectionChat.ts` gives private, podcast and room turns the owner's tested model. `customerChatModel` in `models.ts` uses `customerChatFetch` to reserve
  each attempt before streaming. Failed calls keep measured charges or an unresolved hold unless explicitly refused.
  It makes no platform retry. Every customer-paid inspection room post uses this route for `classifyUserText` with
  its existing prompt, bypassing the shared verdict cache. All image moderation stays on OpenAI.
-  `moderation.ts` — `classifyUserText`, the check of one text a user wrote for other users: by default one cheap-tier call on the
  master key, through `prompts/moderate-user-text.md` with the text fenced as data, that returns the shared
  `moderationVerdict`. A text's verdict is kept in Redis for a day under a hash of the text and its kind, so a text
  saved again is classified once, and each call that runs is recorded as a `spends` row with no user, the platform's. It
  records no input or output in its trace, returns skipped with `LITELLM_BASE_URL` unset, and returns failed instead of
  throwing on a timeout, an error, or a verdict outside the schema, so every caller fails open. `classifyImage` checks
  an image others see on the operator's key through LiteLLM's `image-moderation` alias for OpenAI's
  `omni-moderation-latest`. The proxy uses `OPENAI_API_KEY`. The function maps flags onto the same categories through
  `toImageModerationCategory` in `@carlnotes/contracts/moderation`. It returns skipped with no key, unreadable for
  invalid image input, or failed for an unavailable provider.
- `prompts/` — the model-facing Markdown templates, each with YAML frontmatter and a `{{variable}}` body, loaded by
  thin builders: `write.ts` fills a template, `fragment.ts` writes a prompt fragment with no variables, `fetch.ts`
  loads a prompt from the Langfuse registry first and falls back to the bundled Markdown, with `promptTelemetry`
  naming the version that served it, and `sync.ts` (`bun run prompts:sync`, or `prompts:sync:prd` for production)
  pushes each bundled template up to Langfuse. `markdown.d.ts`
  types the `.md` imports, and `untrustedFenceTestFixtures.ts` serves the tests that read a prompt's untrusted fences.
  The prompt-authoring skill owns the conventions.
- Imports: `@carlnotes/db`, `@carlnotes/server`, and `@carlnotes/contracts`; `@carlnotes/emails` comes before it in the
  order and nothing here needs it. Never `pipeline` or an app.
- Tests: `bun test packages/models`; `*.smoke.ts` hit real services and run under `doppler run`.

The `summarize-personal-sources-context.md` prompt is evaluated through `evals/personal-sources-context/`; ordinary fixture tests make no model calls.

`prompts/score-personal-source-resource.md` produces page-only public explanations, supporting page excerpts, and numbered sender-private annotations in one premium call. Account IDs never enter the model.

`prompts/plan-picture-animation.md` asks the chat model to inspect numbered picture crops from one public Finding chapter.
It can select a supplied crop and effect or keep the picture still. The worker validates every selection before saving it.

`prompts/suggest-reply.md` writes the reader's likely next message to Carl, one short line or null, from the last
three chat turns and the topic draft fenced as data. It suggests making a topic public when Carl asks who should see it,
never agrees to invite anyone or to add a source the reader did not bring up, and suggests skipping invites.
`prompts/write-dashboard-ai-summary.md` writes Carl's AI summaries from each Dashboard selection's counts, ranked titles
and audience places. `packages/pipeline/dashboardAiSummary.ts` builds the prompt and `evals/dashboard-ai-summary/` evaluates it.

`prompts/propose-topic-memories.md` proposes up to eight facts or corrections for a cluster of public Findings.
`prompts/check-topic-memory-claims.md` checks atomic wording and extracts structured fields during dev repair.
`prompts/judge-topic-memory-duplicates.md` independently labels pairs for the eval in `evals/topic-memories/`.
`chat-search-topic-memories.md` governs citations, historical uncertainty and the read-only tool for ordinary
Topic chat. Its data is fenced before composition. The worker checks this fragment with the other chat templates.
`scan-review-topic-memories.md` supplies the note-free Resource background. The shared
`topic-memory-background.md` fragment fences ranked Topic Memories and corrections for the other consumers.
`scan-review-major-release.md` asks for one or two sentences about what breaks in a new major version. Only the pages of
Open Source Releases get it, so every other Topic's prompt stays as it was.
`topic-memory-claim-context.md`, `topic-memory-claim-dates.md`, `topic-memory-claim-rules.md`, and
`topic-memory-as-of-claims.md` hold the claim wording those prompts share, and `topicMemoryClaimBlocks.ts` loads
the three that the propose and split prompts splice.
`current-day-context.md` distinguishes event dates from Scan dates and compares them against the current UTC day.

`chapterPictureVideo.ts` sends one approved illustration through LiteLLM’s Gemini Interactions route with message redaction and provider storage disabled. `prompts/animate-chapter-picture.md` describes the motion selected for that illustration.

`prompts/inspection-performance-findings.md` is Performance's finding pass: its tools, its thirteen finding types and seven subjects, how to
read and report, and the final message's `riskPlaces`, with the module paths fenced below the instructions.
The AI guardrails and Worker reliability checks require a trace through callers, helpers and configuration before an issue is reported. Guidance chooses a default fix and a test, with conditional alternatives only. `inspection-performance-task.md` is the task line that opens the pass and follows each fenced tool result, through
`toToolResultFence` in `write.ts`, and `inspection-finding-pass-compaction.md` says what a compaction keeps.
`prompts/inspection-architecture-read.md` reads the architecture from the tree, the manifests, the findings, and the
risk places, all fenced. `prompts/inspection-finding-recheck.md` asks whether a stored finding's mechanism is still in
the symbol's current lines, fenced, and returns present or absent. `prompts/inspection-field-notes.md` writes an
Inspection's field notes and names the outdated ones, and `inspection-field-notes-background.md` is the fragment that
gives the active field notes to the finding pass, the architecture read, and the podcast episode script.
`prompts/inspection-finding-titles.md` titles findings in a few plain words, with a shorter title for each.
`prompts/inspection-finding-ranks.md` ranks the open findings by how often their code runs, how their cost grows with
the data, and how certain their effect is, and returns the ids of the 30 most severe.
`prompts/rank-upgrade-features.md` scores benefit and effort for up to 20 verified Tech Stack adoptions on the inspection alias.
Security has its own defensive prompts, none of which repeats a secret value or writes an exploit:
`prompts/inspection-security-findings.md` is its finding pass, with the cited path, reach and controls each report
needs, `inspection-security-task.md` its task line, and `read-security-subject.md` its subject read with the pre-pass
candidates fenced. `prepare-security-guidance.md` confirms a report and writes test-first guidance, and
`inspection-security-recheck.md` rechecks a stored finding. Guidance v4 accepts a public-safe expected behavior or null. Security recheck v3 reads numbered masked test evidence separately and cites assertions only on absence or in a proof-only call. Keep both decisions on Opus for either payer. The eval-only grade-security-proof.md checks public wording, grounding and both directions of the fixture policy. Its titles and field notes come from the prompts every kind
shares. `inspection-security-conduct.md` is the fragment that keeps a secret value and an exploit out of the finding
pass, the titles and the field notes, and `loadSecurityConductBlock` in `fragment.ts` returns it for a Security
inspection and an empty block for every other kind. `packages/pipeline/inspections/` builds them.

`prompts/write-platform-dashboard-ai-summary.md` asks Carl to describe public chart leaders, gains and audience locations in his own words. The prompt is built by `packages/pipeline/platformDashboardAiSummary.ts` and exercised in `evals/dashboard-ai-summary/`.

Run `bun run smoke:inspect-model` to check the inspection model through `inspectModel.smoke.ts`.
The finding pass and recheck share the hot path rule in `prompts/inspection-hot-path.md` and the Performance severity
rule in `prompts/inspection-performance-severity.md`.
Both shows use the title, description, audience, speech and sign-off fragments in `prompts/podcast-episode-*.md`.
The written and link Topic Post summary prompts share `topic-post-summary-length.md` and `topic-post-summary-voice.md`,
and the two discussion prompts share `topic-post-discussion-opening.md`, `-numbers.md`, `-opinions.md`,
`-comments-and-note.md`, and `-length.md`. Their builders in `@carlnotes/pipeline/topicPosts` write each fragment with
the subject noun, post or article, and the limits before they splice it.

The Performance finder, recheck and confirmation share `inspection-performance-controls.md` through
`loadPerformanceControlsBlock`. The three guidance prompts share `inspection-fix-guidance.md`: the function the fix
changes, one default fix with an alternative only as "Only if <condition>, <alternative> instead.", and a measurement
taken on a local fixture. `inspection-server-placeholders.md` tells a model what a placeholder of a private package
server stands for, and only a request that holds a placeholder gets it. All three use the existing fragment loader. The
podcast episode hosts fragment holds the shared update and Quality rules.

## Inspection reports

`inspectionProviderRequest.ts` builds the provider request and classifies gateway outcomes. `inspectionModelCalls.ts` reserves the physical dispatch and hands the finder receipt and measurements to the step transaction. `modelCallRetry.ts` applies one bounded retry policy. `modelCallFailure.ts` distinguishes exhausted Budget and provider rejections. An uncertain dispatch retains its hold until settlement.

The finder and recheck builders load the inspection-finding-response and inspection-recheck-evidence
fragments. Both sets of hosts use podcast-show-mentions. Episode segments share podcast-segment-material
and podcast-segment-instructions. Dashboard summaries use dashboard-summary-names and both forms of
Topic Post discussion use topic-post-discussion-instructions. Keep source values inside their original fences.

The fixture-only aliases in `evals/inspection-findings/inspectionModelCandidates.yaml` use `GEMINI_API_KEY`,
`INSPECTION_XAI_API_KEY` and `FIREWORKS_API_KEY`. A legacy recording can retry inside its activity
only when its writer has a dedicated fallback on that provider.

Register templates and fragments in `evals/promptCoverage.ts`. The offline check runs before paid work.
`moderation.ts` shares `requestModerationVerdict` with the text-moderation suite. The application owns caching.

`read-inspection-files.md` describes one masked read across permitted kinds. `analyze-inspection-leads.md`
applies the verdict rules for one kind. `inspection-incomplete-verdict.md` requests a correction.
The correction itself names and explains the failed rule, from `verificationRules.ts` in the pipeline.
`inspection-lead-session.md` guides the existing read tools when the lead remains open. Security always uses Opus.

The Swift performance finder includes `prompts/inspection-swift-findings.md` when it reads Swift. Keep the shared
file prompt independent of the language. `skillEntryWriter.ts` includes the Swift section of
`prompts/extract-skill-entries.md` only for Swift guides. Compare the bytes for all other languages.

## Skill Topics

`skillEntryWriter.ts` pins the Inspection Opus 5.6 route, prices the full request and measures the provider receipt. `prompts/extract-skill-entries.md` uses the supplied language, skips bug fixes and lists the consumer migrations before drafting one entry per line. Use the bundled writer while the published prompt differs, so a rolling release cannot charge for the wrong rules. Use only existing verified changes as hints on the first read. Target uncovered behavior on later reads. A repair receives a single rejected draft and its validation error or per-release observations. spendReservations.ts bounds the live step independently of Journal updates.

## Inspection Skills

`inspection-skill-background.md` fences public advice. `review-inspection-skill.md` checks masked files, notes and existing issues after independent analysis. Both use the decision model's analysis role and existing read tools. Keep entries out of discovery and its cache key. Security retains its own Opus aliases. Sonnet is a fixture comparison only. Register edits in the prompt fallback, coverage and eval fingerprints.
