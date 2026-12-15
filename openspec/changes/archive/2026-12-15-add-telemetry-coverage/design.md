# Design

## Context

Launch decisions need three different answers. PostHog counts use. Sentry locates failures and latency. The Inspection row gives an unsampled baseline for comparing readers. See [the proposal](proposal.md).

The inventory below records source at `43a12527`. The production gaps in the request are reports from the owner. This audit covers code paths. Live event volumes were outside the audit.

- `packages/contracts/analyticsEvents.ts` names events. The three server senders in `packages/server/analytics.ts` accept arbitrary short values today. Web and Expo have separate visit clients and a shared rewrite. The rewrite leaves some nested IDs and slugs intact.
- Hono's web service already reports server renders. The Vite client lacks a Sentry SDK. Expo has crash and navigation reporting. The Bun setup has no deliberate structured log feed. SDK defaults alone cannot establish what arrives.
- The worker already traces model work through Langfuse. Sentry's request stages need an active request. The two Northflank schedules already check in. Three scheduled GitHub Actions workflows sit outside that wrapper.
- The snapshot child unpacks an archive. `planInspectionRead` builds the Repository map **in process**. Performance uses a map, Quality and Security have separate check children, and Tech Stack reads dependencies. Timing the archive alone would miss parsing.

## Goals / Non-Goals

Measure one real occurrence at its owner. A page open, a committed action, a provider acceptance and a workflow result answer different questions. Preserve permissions, existing reporting populations, visitor anonymity, cache behavior, replay, release compatibility and current costs.

Keep product UI unchanged. The only new UI belongs in the web admin console. Keep the shipped written and link Topic Post modes and the Fix Prompt text export. Do not add product features, a parser implementation, model work, a telemetry service, a vendor, or analytics history backfills.

## Decisions

### 1. Count actions at the point that knows the outcome

Keep the event unions. Add typed per-event property definitions and runtime validation in contracts. Route user actions through `trackEvent`, named apps and recognized bots through `trackBotEvent`, and anonymous server actions through `trackVisitorEvent`. Use the shared visitor identity without profiles. Use `trackBotEvent` with a fixed app code and `worker` entry point for workflow execution, scheduled and release outcomes. Leave the plan absent on anonymous events. Keep `$process_person_profile` false on bot, app and server visitor captures. Keep authenticated actions separate from tool calls, system outcomes and anonymous visits. Preserve the session's existing entry point and dimensions when allowed. Add no request-time query for analytics.

A successful mutation emits after the commit that changed state. Use returned rows, existing idempotency keys and transition checks. The API and MCP use `setRating` for both setting and clearing a Finding rating. Keep `finding_rated` for a changed up or down choice. Emit `finding_rating_cleared` only for a transition to no rating. Keep notes out of both events. A refused request has no success event. Record the refusal as a bounded outcome on the operation. Capture unexpected faults once with the operation and stage. Avoid generic click listeners and unconditional middleware success events. The API and MCP adapters share domain emitters. Keep the MCP registration wrapper for tool results, including rejection and throw. Use a fixed client kind for unrecognized or untrusted names.

The web and Expo visit adapters take the same definitions through core. Count an actual view once per visible opening, including cached data. Ignore prefetch, speculative media, redraws, repeated status polls and duplicate lifecycle callbacks. Keep separate visits separate. Use a named event per semantic action or the listed family with a closed action code. Tests enumerate those codes from each actual menu and control. Use the narrowest existing event that answers the question.

- **Inspections.** GitHub connection succeeds after the callback replaces grants. Separate preview and pause checks from an estimate actually shown. Count creation, manual and scheduled dispatch requests independently. Emit start once on the first accepted execution. Use one terminal transition for success at publication, stop on `stopped`, or failure with an `inspectionFailureReasons` code. Cover refused reservations with rows, dispatch failures, pin pauses, Reaper, Topic deletion, cancellation and recovery. A pre-start failure has no fabricated start. Later email or video failures leave publication intact.
- **Inspection Findings.** Watch visible grades in both Report and info views. MCP returns a read, never a visual impression. Record successful status writes for mark fixed, dismiss with reason, restore and rating. Use the shared Fix Prompt controls for clipboard success, including Rule, Sweep and bulk. Record text export on browser download dispatch or mobile share handoff. Ignore explicit cancellation and failure. These APIs cannot prove a recipient saved a file.
- **README.** In `inspectionReadmeBadge.ts` in core, add a fixed `ref=inspection-badge` only to Topic links in Markdown, HTML and Prompt. Preserve the SVG path, image-only format, access rules, cache lifetime and canonical destination. Accept this ref beside `topic-widget` in the visit policy. Count one tagged landing on web or an app link, then discard the ref. Older untagged links remain unattributed. Count origin GETs returning the SVG including pending results. A cache hit or a proxy fetch cannot establish a reader impression.
- **Topic Widget.** Count each successful GET at the embed renderer on the server. Keep only a public hostname from Referer. No browser Sentry on any embed path. Count Follow and links separately in the frame. The server cannot prove a frame became visible.
- **Topic Posts.** The first saved transition to a link draft counts creation. The existing publish event already has `isLinkTopicPost`. Preserve both written and link publishing. Instrument `countTopicPostView` and `countTopicPostLinkClick` beside the accepted counter operations. Reuse origin, rate, bot, visibility and published-link gates. Count eligible occurrences, independent of the distinct viewer estimate. Keep the uniform 204. Never send the counted element or place.
- **Search.** A backend execution and a client search are separate series. Record the result page's row count including zero at the shared search return, including MCP. Clients count a submitted or settled search once when results arrive, even from cache. Ignore superseded requests. Record a selected result by kind and rank, including keyboard and app navigation. No text, hashes of text, filter values, links or referrer paths.
- **Journal and News.** Count newly extracted Topic Memories once per Scan after the update commits, including a measured zero. Exclude already-applied, paused and skipped attempts. Give historical work a separate origin. Separate Topic Memory, field note and Repository Memory ratings. Allow up, down and clear where supported. Count the reel opening, first actual play and natural final completion separately. Exclude chapter changes and repeat player callbacks. Recording can fall back to clips alone.
- **Dashboards and shares.** `usePlatformDashboard` bypasses the subject Dashboard's view hook. Give the platform its own events for both windows. Keep subject events with safe dimensions. Use a fixed row code for each enabled menu row, including social destinations, copy, system share, invite, RSS, widget and report where offered. Keep existing share events at their current meaning. Never infer acceptance by an external app.
- **Notifications.** Record device registration changes separately from real permission transitions, push preference changes and notifications email changes. A refresh or sign-out alone is no permission toggle. Count Expo ticket acceptance as sent. Distinguish receipt failures. Deduplicate launch response and listener delivery in memory without analytics persistence. Use existing destinations and closed email link tags. No tracking pixels.
- **Additional pages.** Load the same first-party visit and error bootstrap in Hono HTML and Starlight pages outside the TanStack root. Reuse the existing origin and build. Keep static server trace exclusions. A user without scripts loses no content. MCP views deliberately have no network analytics client (`mcpViewVisitAnalytics.ts`). Preserve host isolation and count server tool, UI resource, signed media and attributable link requests. Do not infer in-frame clicks or successful paints from resource requests.

The monitoring spec still names `featured_card_open` and `topic_image_remove`. Current clients use `home_card_open`. Keep that deployed name. There is no standalone image removal control in the audited routes. Preserve the existing requirement for an actual removal without inventing a control or treating an image replacement as a removal. The discussion play name exists in the contract but needs a wired player callback.

### 2. Limit what leaves the process

Extend `monitoringRedaction.ts`, `visitAnalytics.ts`, `reportedPath.ts` and their tests in contracts. Build payloads from allowlists before queueing. Repeat validation locally at every SDK send boundary, including auto-added metadata. Default unknown fields to absent. Preserve only validated opaque IDs where authorized, fixed kinds, flags, finite counts, durations, bounded reason codes and approved public hostnames. Route templates are closed kinds. Normalize release, trace and debug IDs as protocol identifiers. Convert byte values to counts of bytes. Keep existing spend and model accounting in its own stores.

Use a route registry for nested posts, episodes, notes, feeds, invites, release tags and unknown paths. Strip credentials, query, fragment, campaign and click parameters, external paths, raw user agents, device names, arbitrary host strings, IP, cookies and headers. Drop real names, email, personal or repository content, file paths, symbol names, source, snippets, prompts, search, argument values, SQL text and free-form exception messages. Preserve database duration and operation kind. A short string alone proves nothing. Suppress profile, Team, invite and private Topic IDs on visits. Keep public attribution only where visibility is established. Never identify a visit.

This tightens the old monitoring spec's campaign, referrer, length and error-path rules and the performance spec's SQL names. Preserve closed CTA and ref codes. Fixed failure classes and sanitized frames keep errors groupable. Guard logs, exception chains, tags, contexts, request and response objects, breadcrumbs, span names, nested vitals, SDK defaults and final envelopes. No console forwarding. Retain scenario headings required by OpenSpec even where the allowed attribution or route fields change. A broken serializer drops the unsafe field or payload. No remote redaction, telemetry recursion, new cookies, replay, autocapture, person joins or change to customer outcomes.

### 3. Release the web client and server together

Use the official Sentry browser SDK in `apps/web`. Initialize once before hydration for a real production build with a public `VITE_SENTRY_DSN` and an explicit `prd` deployment marker. A Vite production build alone also occurs outside production. Pass the configured sample rate and deployed SHA as public build metadata. Keep Bun's `SENTRY_DSN`, `DOPPLER_ENVIRONMENT=prd`, `SENTRY_RELEASE` or `NF_DEPLOYMENT_SHA` and the existing Expo DSN/release rules. Missing keys leave self-hosts inert.

Capture global faults, promise rejections, router and React boundary failures once. Use explicit pageload, navigation, operation and fetch spans. Disable automatic vitals, DOM capture, replay, persistent sessions and storage integrations. PostHog alone gets LCP, INP, CLS and FCP. Limit CSP connections to the configured ingest origin, excluding the widget frame. Propagate only [Sentry trace headers](https://docs.sentry.io/platforms/javascript/guides/react/tracing/distributed-tracing/) with sanitized baggage on trusted same-origin API calls. Exclude auth secrets, telemetry, external links, signed media and redirects off origin. Validate incoming context, continue the existing Bun transaction once and retain route sampling controls. Ignore untrusted attempts to force sampling.

Use [Vite release tooling](https://docs.sentry.io/platforms/javascript/guides/react/sourcemaps/uploading/vite/) for hidden client maps. Inject matching debug IDs before final asset hashing. Upload a private sanitized map set for the exact shipped bytes and release SHA. Exclude source bodies, original names, absolute paths and embedded secrets. Use opaque module IDs with original line and column plus a restricted build-local lookup for maintainers. Keep only public asset IDs and offsets in frames. Prove symbolication using a known throw and that lookup. No public maps, map references, raw source upload or rebuild after upload.

Wire the web build, Dockerfile and Northflank release configuration. Pass organization and project at build time. Provide `SENTRY_AUTH_TOKEN` only through a build secret mount or the private release uploader, never a Vite variable, layer or log. Remove maps before publishing static assets. Block promotion of an instrumented release on a missing SHA, failed upload or mismatched probe. A disabled self-host build needs no upload credentials.

In `packages/server/monitoring.ts`, configure [Sentry Logs for Bun](https://docs.sentry.io/platforms/javascript/guides/bun/logs/) explicitly for the installed SDK. Use its structured logger and send-time log filter for allowlisted operation summaries, failures and bounded job and stage outcomes. Keep console integrations off, preserve existing throttles and bounded shutdown flushes. Never turn arbitrary console text into remote logs. Verify the actual outgoing envelopes, including failure and no-key paths.

### 4. Trace workflows without running SDKs during replay

Register the same workflow interceptor, activity interceptor and worker-side sink at `apps/worker/temporalWorkers.ts` for main, Topic Video and inspection queues, including activity-only workers as applicable. Preserve the encrypted data converter. Never import the server SDK, fetch, generate random IDs or read environment settings in a workflow.

- Use the Temporal execution's run ID to derive a stable opaque trace ID, root span ID and deterministic sample decision on the worker. Use a stable hash fraction and the configured rate, default 0.1. Force `runInspectionWorkflow` to 1 independently of all parents. Its recording child owns a separate normally sampled trace. Link child and continuation executions by opaque IDs. Keep rates fixed for an execution across redeploys by versioning the worker sampling policy against the recorded start time.
- In the workflow interceptor collect deterministic start and finish times from the workflow clock. Wrap logical stages, including timers, child waits, parallel batches and caught failures. Fold repeated polls and parallel chapter attempts into bounded stage summaries with a count. A stage spans the group's wall interval. Replay reconstructs these summaries. Deliver a final bounded record through a [replay-suppressed Temporal sink](https://typescript.temporal.io/api/namespaces/workflow/interfaces/UnsafeWorkflowInfo) on completion, failure, cancellation or continue-as-new. A host-local open span would disappear on eviction. Reconstruct a root and backdated stage spans from that record. Keep workflow commands, return types, signal order and retry behavior unchanged. Patch and replay-test any unavoidable command changes.
- In activities, use workflow execution metadata and the same derivation for a correlated attempt span, error or structured log on any queue. Use fixed stage keys and activity identity to associate retries. Include queue wait, work time and attempt count separately. Keep long-running work visible before completion. Limit nested work to bounded summaries. Keep model spans on Langfuse's existing provider. The final Inspection write path attaches the stored summary to a trace segment with the same trace ID, including fields measured after publication. Never transfer a map or business data through telemetry headers, workflow history or sinks.
- On a lost worker, the next replay reconstructs the timeline. A process killed before it can export has no reliable final sink. Use existing terminal writes, Reaper and workflow-close reconciliation for missed terminal outcomes. For hard terminations without a final activation, reconstruct available stage intervals from Temporal event types, timestamps and scheduled activity IDs only.
- Have the existing sweep page through recently closed executions using a bounded lookback, fixed page budget and a restartable cursor under its lease. Persist just the closed-time watermark and opaque page cursor in the existing Redis store. Advance on completed pages only. Overlap the last interval to cover delayed visibility. Report lag or a lost cursor as a coverage gap. Fetch history metadata only for missing terminal summaries. Never export payloads, workflow ID strings or stack text.
- Derive opaque keys from the run, stage and occurrence for attempts and from the original logical run or committed transition for terminal outcomes. Both the live sink and recovery path must claim the same terminal key atomically with a TTL longer than the recovery window. Use the existing Redis client. Keep an observed completion marker apart from the paging cursor and pass the same stable event identifier on retries. Only use a terminal event once, even after an activity retry, cache eviction, shutdown reschedule or duplicate close. Do not claim guaranteed delivery across vendor outages.
- A resolved workflow can still have a failed product outcome. Read the recorded outcome at the commit, provider acceptance, failure handler or final recovery owner. Use a closed `outcome` of succeeded, failed, stopped, partial or skipped plus a reason code. For rows with separate success and failure event names choose exactly one applicable name. Use a neutral workflow outcome for skips and partial work without a matching domain event. Suppress terminal product events at continue-as-new. A backfill page counts its own completed work once. Keep transition events separate from execution counts.

Reuse `runMonitoredJob.ts` for the two Northflank schedules. Preserve current UTC schedules, margins, limits, recovery and failure thresholds. The sweep's ten stages and their inner jobs get spans under that job, including lease skips. Add distinct cron check-ins for scheduled UI tests, CodeQL and evals. Use a restricted trusted schedule wrapper, never PR, fork, push or manual paths. Give it just the monitoring credentials it needs. Match actual UTC triggers and job timeouts. Start before work and finish with the same check-in ID in unconditional cleanup. Report stage failures even in report-only CI without changing exit policy. Missing starts or end check-ins alert through Sentry. Preserve release-only job failure reporting without fake schedules. Managed dependency update settings and process-local timers are outside the executable job inventory.

### 5. Decide where each number lives

Use **span measurements** for individual durations and counts whose meaning needs a trace. Use **Sentry metrics** for denominators and latency distributions independent of tracing. Metrics use a bounded set of operation, platform, workflow, stage, kind and outcome values. Never tag a metric with an ID, hostname, free-form reason or unbounded route. Derive the following from the same observation, with no second timer or query.

- **All operations.** A counter for attempts by outcome gives volume and error rate. A duration histogram in milliseconds gives p50, p95 and p99 by operation. Count one user action at the emitter and one service operation at its own boundary. Never sum both to infer users. Suppress telemetry about telemetry. Exception counts are independent of trace sampling.
- **Web and mobile.** Route and interaction spans measure navigation, display, ready, first reply, first audio, startup, stall and playback time in milliseconds. Numeric interaction counts, ranks, rows, chapters, clips and result sizes stay on their span. A zero-result counter supports search quality. PostHog alone records web vitals and visit duration. No histogram derived from them.
- **API, tools, assets and delivery.** Keep existing route spans and their database, stage, cache and process measurements. Attach returned rows, byte counts, changed fields, positions, batch sizes and service time to spans. Use counters for accepted, refused, invalid, failed and opened deliveries by kind. Track time to first event and provider latency in milliseconds on spans. For excluded static paths use status and byte counters alone on origin requests.
- **Workflows and jobs.** Use counters for completed executions, retries, cancellations, skips and schedule failures. Distribution metrics measure queue wait and execution duration in milliseconds. Stage spans measure elapsed work, child or retry waits, attempts, rows, chunks, generated parts and all extra per-stage counts in the table. Cron check-in duration uses seconds, as today. Leave existing demand gauges intact.
- **Inspections.** Every numeric field in section 6 belongs on the matching span and the Inspection row. Use a counter for killed or failed reads by kind and reason. Do not maintain a second Sentry histogram per Inspection field. The console reads Neon directly. A missing vendor key never disables local measurements.

### 6. Measure one primary source read

Introduce a shared, versioned numeric contract and a small adapter in `packages/pipeline/inspections`. Keep business results separate from telemetry. The input consists of the selected in-memory snapshot, optional prior map and kind. Keep archive selection and unpacking separate. Move the planning map call behind an isolated source reader using `runChildProcessRequest`, the existing environment filter, timeout, memory watchdog and no checkout. The current JavaScript adapter calls `buildInspectionMap` unchanged. A Rust executable can replace the adapter behind the same input and reply contract. No counters or timers in parser internals.

Use the primary planning map in `findInspectionFindingsActivity`. Pass it to consumers only for identical inputs. Do not fold previews, rechecks, duplicate expansion, guidance indexes, subject map rebuilds or model time into the primary sample. Preserve current child isolation for Quality and Security and existing checks on the exact production selection. Count their bounded results once at the primary candidate handoff. Preserve read decisions, digests and eligibility with full and incremental equivalence tests.

**Numeric dictionary** for trace, storage and benchmark

- `parseWallMs` measures monotonic elapsed milliseconds from starting the map child through a validated reply or failure. It includes startup and IPC, excludes archive transfer, static checks, database writes and models. Report snapshot and static-check durations separately as `snapshotMs` and `staticCheckMs`. Use `snapshotMs` for acquiring and preparing files only. The durable `snapshotting` stage also includes persistence or a cache hit.
- `peakResidentBytes` measures the highest observed sum of simultaneous resident bytes of the reader child and every descendant. Sample the process table during parsing, even across process groups, using ps RSS in KiB on both systems. For the root high-water mark, Darwin native rusage is bytes and Linux native rusage is KiB. Use a normalized API only once. Never sum independent high-water marks. A very short-lived descendant between samples can be missed.
- `filesParsed`, `filesFailedToParse` and `filesReused` count successfully parsed entries, explicit per-file failures and reused entries. Reconcile eligible inputs against the complete reply and the map's reuse rule. Only an identical complete path set permits reuse of entries whose hashes match. One added or deleted path forces the current adapter to reparse every selected file. Never count filtered files, cache reuse, unresolved imports or empty symbol lists as failures. A complete current map has zero failures if every input is represented. Future partial readers supply numeric failure and reuse counts at the boundary. A crash does not prove all outstanding files failed.
- `symbolsMapped`, `importsResolved` and `importsUnresolved` sum the lengths of `symbols`, `references` and `unresolved` across the full returned map including reused entries. Count distinct targets or unresolved specifiers per source file using existing map semantics. Ignore reverse callers, repeated import statements and display truncation.
- `staticCheckCandidates` counts the primary returned candidates for the row's kind after existing per-subject bounds and before model review. Sum Performance buckets and count Quality or Security candidate arrays. For `upgrades`, count statically identified dependency candidates from `readDependencies(files).dependencies.length` before release enrichment. This is a dependency count, never the count of verified Inspection Package Changes. Preserve that distinction in the console and benchmark. No extra remote checks. Unexecuted checks stay absent.

**Failure handling.** The shared child helper currently settles and kills on first reply. Add an opt-in observer that distinguishes numeric progress messages from a final reply. Preserve other callers. Start the timer before spawn. Retain confirmed progress outside the child. On success, rejection, bad IPC, watchdog, timeout, cancellation or early exit, settle once, stop and reap the child, read its usage and flush the known values in a bounded parent-side finalizer. Ignore the cleanup signal after a valid reply. If the OS cannot supply peak memory, keep an observed lower bound separately or leave peak missing. Never publish a sample as an exact peak. Preserve the original return or error. Silence or sanitize inherited reader diagnostics. No paths or text in stdout, stderr, logs or measurements.

**Storage.** Add nullable Drizzle JSONB fields `stageDurationsMs` and `sourceReadMetrics` on `inspections`. Strictly validate fixed keys and finite nonnegative numbers. Missing keys mean unmeasured. A measured zero remains zero. Include only counts and durations, including byte counts. Generate the migration with `bun run db:generate`. Do not store maps, trace strings, exception details or new wall-clock timestamps in these fields.

Use the existing stage transitions in `inspectionStages.ts`. Track entry as elapsed milliseconds from `startedAt` using the database clock. For each real transition, atomically close the previous interval and advance the numeric offset. Ignore repeated same-stage writes. Initialize at pinning, close pinning, snapshotting, reading, finding, comparing, recording and rendering on exit. Include queue and retry waits in stage elapsed time. Treat done as a marker. End recording at publication and measure email separately before rendering. Also retain durations for reached pin, archive, context, finder, rechecks, comparison, field notes, titles, ranks, recording wait, recording child, email and video wait steps. Nested times overlap their stage. Never add them to reconstruct the total.

Persist partial measurements immediately at each parent boundary and close active intervals on pause, stop, failure, reservation refusal, deletion, Reaper or final completion. Keep the numeric progress from interrupted attempts. Use an atomic guarded merge keyed by existing Inspection identity, restart generation and numeric attempt sequence. A repeated completion replaces its own observation. A later genuine attempt adds elapsed work once, keeps maximum RSS and replaces map counts as a coherent set when complete. Keep incomplete counts separate from complete totals. Use numeric attempt, completed-read and failed-read counts. Keep the latest complete sample for comparison and report cumulative retry time separately.

Define `readAttemptCount`, `completedReadCount` and `failedReadCount` at the primary read boundary. `parseWallMs` and `peakResidentBytes` describe the latest complete primary read, falling back to the latest interrupted attempt only if there is no complete one. Preserve `totalParseWallMs` as a sum across known attempts and `maxPeakResidentBytes` as the maximum observed peak. Keep the latest interrupted observation under numeric `partial` keys. Never add its file, symbol, import or candidate counts to a complete result. Use `completedReadCount` to distinguish a fallback. A checkpoint resume without parsing preserves previous numbers. Ignore obsolete late results. Database telemetry faults must not mask a primary failure, renew spend twice or undo an earned result.

### 7. Show the baseline in Inspection weeks

Extend `loadAdminInspectionWeeks` and `AdminInspectionWeekRow` behind `admin:console`. Group in SQL by existing Monday UTC start week and inspection kind for all 12 weeks. Aggregate one row per Inspection before joining anything. Keep deleted Topics, existing costs, statuses and the two finding shares unchanged. Average each measured field with its own non-null sample count. Include measured failures and zeros. Show completion and failure counts so partial reads remain visible. A missing value contributes no sample. Keep old responses readable.

Reuse `InspectionWeeksTable`, `InspectionWeekDetails`, `SubtableCountButton` and `DataTable`. Put a compact table of measure, mean, unit and sample count in the existing weekly details. Use its existing buttons, equal horizontal insets and vertical gaps, aligned numeric columns and empty dash. Display peak memory in bytes on every platform. Test zero, missing, mixed failures, long labels, narrow and wide widths, theme and keyboard operation. Keep this data out of public reads.

Open a single Inspection in the existing web dialog. The name button loads the pinned repository, commit and model calls only on activation. Align Repository, Modules and Commit as read-only label and value pairs. Give Model Calls the full width beneath them. Keep the call name, outcome and precise cost aligned. Highlight the name and chevron, tint the row while open and show the attempt, token usage and tools as labeled values. Use two pairs per line on desktop and one on small screens. Give tool names a heavier weight and align the byte counts in parentheses beside them. Keep the counts in the regular text color and stack each pair when space is tight. Show up to 50 attempts per page and a message when the history is empty. Keep the title and close button in reach while scrolling. Preserve the open week and table sort, then return focus to the same name on close.

### 8. Benchmark the same boundary

Provide `bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/model-calls/tree --kind performance` and `bun run benchmark:inspection-reader --github https://github.com/OWNER/NAME --commit SHA --kind quality`. Exactly one input. Support the four inspection kinds, default Performance, and allow an omitted commit to pin the public default branch once. A pinned input and kind make repeated measurements comparable.

Factor the in-memory portion of `inspectionSnapshot.ts` away from storage, DB imports and deployment settings. Feed the same bounded selection, normalization and reader to both callers. Local traversal uses regular files beneath the resolved root only, skips symlinks, hidden credentials, generated and excluded trees, and never executes repository code. For GitHub use the existing public reader and public fetch guard with `GITHUB_PUBLIC_TOKEN` only. Reject private access, installed credentials and arbitrary hosts. For Tech Stack load only the pinned metadata required for static parsing. Never call release enrichment, ranking, a model, Temporal, analytics, object storage, Redis or a database. Local mode needs no secrets or network.

Default output is a Markdown table followed by equivalent JSON. Offer JSON-only stdout for automation. Include schema version, kind, outcome and the numeric dictionary with units. Represent unknowns as a dash and JSON null. On a failed or killed ordinary read print partial results and a closed reason, then exit nonzero. Exclude paths, repository names, diagnostics and code. Compare cold reads of identical input on the same machine and runtime. Record fixture, revision and machine separately in experiment notes. Repeat before and after a reader swap and compare medians, peak memory and exact counts. Do not set timing thresholds in unit tests.

## Risks / Trade-offs

- A proxy masks badge reads or a referrer policy hides the widget host → label counts as origin requests and tagged arrivals. Leave the host absent.
- Automatic metadata leaks content → test outbound payloads with short and long canaries in nested fields and reject unknown values. Verify a self-host with no keys sends nothing.
- Long workflows or repeated attempts inflate counts and exceed trace limits → keep one bounded stage summary per logical phase, separate attempt metrics and terminal domain transitions. Test parallel and continued work.
- One extra process adds time and memory → benchmark fixed inputs and compare counts and latency before rollout. Limit concurrency to the existing Inspection capacity. Measure its whole tree.
- Telemetry outages lose observations → bound sends and shutdown. Keep work and local numeric writes independent of monitoring. Never retry a paid operation for telemetry.
- An admin average hides missing samples → show denominators, separate retry totals and incomplete observations. Compare like kinds and read modes when evaluating the future reader.
- A new event or route silently drifts → require a coverage row and an action test in the same change. Compare an extracted registry against the maintained page in CI.

## Migration Plan

1. Validate redaction contracts and the coverage inventory. Prepare a private release upload and test it against a synthetic stack. Confirm alert owners, quota and credentials.
2. Deploy nullable columns first, then tolerant admin reads. Capture a local fixture baseline. Ship the reader boundary and worker instrumentation across all queue groups after replay tests.
3. Ship the API, release-matched browser and mobile adapters. Verify cookieless behavior, a linked request, safe logs and a fully sampled Inspection. Check the two existing monitors and three scheduled CI monitors. Publish the maintained table at `apps/docs/telemetry-coverage.md` beside the engineering guides. Link it from deployment and the root agent rule.
4. Verify the first production window by action, platform and kind without querying content. Reconcile eligible outcomes against existing counts while respecting cache, delivery and sampling differences. Record the reader baseline before the parser changes.
5. Roll back clients, API or workers independently with compatible histories. Disable new sends via configuration or restore the previous release. Retain old maps for that release, revert any new monitor schedules, leave nullable fields in place and preserve recorded measurements.

## Implementation choices

The following choices apply to this implementation. The release steps above describe the intended rollout.

- Count each HTTP 200 GET of the embed at the server, including repeats. Strip Referer, authorization and cookies before rendering. Keep a valid public hostname only. HEAD and errors do not count. The web bootstrap exits before loading Sentry on an embed. Trace headers target the CarlNotes HTTPS API only. Keep PostHog responsible for vitals and widget interactions.
- Use the same isolated map child for the benchmark and the primary Inspection read. Measure simultaneous RSS for its entire descendant tree. On Darwin the film worker’s process table reader samples every 75 ms after the last sample. Convert the RSS column from KiB and keep the child’s native byte high-water mark as a floor. On Linux walk each thread’s children in procfs every 20 ms and before termination. Multiply VmRSS and VmHWM by 1,024. Sum simultaneous readings, never independent peaks. Short-lived descendants between samples can escape observation. A missing sample stays unknown. Admin, storage, traces and both reports use bytes.
- Take snapshot time from the snapshot promise alone. Use the complete JavaScript map to count unchanged files, symbols and edges. The JavaScript reader returns a complete map or rejects the read. An adapter can mark individual failures with a unique list of input paths alongside a complete manifest. Validate that list, exclude failed entries from reuse and successful parses, then discard the list. Keep only the count in telemetry. Keep confirmed progress and elapsed time on interruption. Preserve the last complete map separately from a failed retry. Each field in a Monday UTC week has its own denominator including measured zeros.
- Use the existing client adapters. Count Fix Prompt text export at download dispatch on web or successful native handoff. Leave removed product features out. Count search on a settled result, including an empty one. Keep search keys local. Distinguish choosing a share row from success in a destination app.
- Count accepted requests through Hono route patterns. Keep conditional writes and qualified views at the code that knows the result. The row for an accepted request includes a successful idempotent request unless a domain event requires an actual transition. Treat the coverage table as a contract. The registration checks and focused action tests cover different evidence.
- Group repeated workflow calls by stage and use one interval from first start to last finish, with a count. Trace activity attempts separately using the run’s opaque trace ID. Suppress replay sends and terminal events for continuation. Recover externally closed runs with overlapping visibility reads and a 48-hour Redis claim. If Redis is unavailable, prefer a possible duplicate to losing a live outcome.
- Use only public project settings in scheduled GitHub runs. Serve the small document entry only in configured builds. Hidden web maps are sanitized private local build output. Only the deployment builder may mount the upload token. The local build verifies the private artifacts without it. No credentials, public maps or live service changes accompany this work.
- Measure prepared text as UTF-8. Count a final unterminated line and avoid an extra line after a trailing newline. Use decimal MB like the Inspection size limit. Use null for an unavailable rate. Take one snapshot, start a fresh reader for every run and take the median per field. For even counts average the middle two. Stop on the first interruption and show its observations separately from successful medians.
- Scale only the planning map. Copy whole files in input order into numbered directories, preserving relative paths. Report the real byte count at or above each target. Start at 25 MB and add 25 MB each time, with smaller steps for fixture tests. The ordinary input still passes production selection. Only the synthetic copies exceed that selection limit. Never raise the reader limits. A kill or timeout is a measured boundary in scaled mode. Keep the same measurement columns on completed and interrupted steps. Use null for an unsampled peak or rate and keep measured zeros.
- Keep the existing 768 MiB reader watchdog. The CLI uses 805 decimal MB and 90 seconds as its upper bounds and permits lower test limits. Cap synthetic input at one million paths to protect the parent from tiny or empty input. An impossible input or a malformed reply is a benchmark error. Each completed scaled step requires all requested runs to finish.
- Treat an HTTP 4xx as a refusal and a 5xx or unhandled exception as a failure. Count outcomes independently of trace sampling. Use one clock for request duration. Restrict browser, mobile and server propagation to the HTTPS CarlNotes API. Exclude credentials, redirects, signed media and health checks. Keep the server sampling policy for requests without same-origin browser metadata and the lower badge rate even for a sampled parent.
- Keep a stable visibility window with the opaque Temporal page token. Read at most four pages of 50 closes per sweep. Resume the window on the next sweep and restart it if the token expires. The overlap and claim handle delayed visibility and a late live sink. The time-skipping test server supplies real termination metadata. Its visibility service lacks the production filters, so tests replay that metadata across controlled pages.
- Pair release maps with small private debug-ID references. Keep original source locations as opaque hashes and retain line and column. Verify the frame after the same redaction that runs before sending a browser error. The production Docker build alone can receive the upload secret. An absent or empty mounted token skips upload. Run the pinned CLI with Bun in the deployment builder. A missing destination, failed check or configured upload failure stops the build. Test the build command with a local stand-in and no access to the real CLI. Keep the existing UI and evaluation jobs’ failure behavior.
- Preserve the shared controls and their platform adapters. Count a successful clipboard write only after the adapter resolves. A web download counts at dispatch. A native share counts on a successful handoff. The admin table keeps horizontal keyboard scrolling at 375 px so long measurements and means never overlap. The Specials browser test waits for all bar outlines to leave the DOM during hydration.
- Run `bash scripts/check-edits.sh` in Claude Code, Cursor, Grok Build, Codex, OpenCode and preflight. Ignore hook input. Check comment groups in changed TypeScript files and workspace placement for changed manifests. Preserve the standalone structure check for full repository audits. Compare the working tree with the branch point on `origin/main`, falling back to local `main` when the remote ref is absent. Add untracked files that Git has not ignored. In CI compare the checked-out result with the PR base or the SHA before the push. Treat a newly created ref as a diff against the empty tree. Fail on missing history so an incomplete checkout cannot silently pass.

## Review decisions

- Give each source reader its own process group. Stop the group on every exit and include observed helpers in separate groups. Reset the per-read counters before a retry and reuse the bounded public tree selection for the archive.
- Persist nested Inspection step durations from the terminal workflow timeline even without a reporting provider. Measure each step from its first schedule to its last completion. Keep stage times separate and prefer already stored values on redelivery. Closing email or rendering after cancellation preserves a published Inspection.
- Continue live reporting during a Redis outage. Recovery must acquire a claim before advancing its page. Keep only hashed trace links between runs and count queue waits and retries independently of trace sampling.
- Count GitHub App delivery claims after the transaction commits. Ignore pings, no-op deliveries and duplicate claims. Distinguish rejected HTTP requests from server errors. Retain only the PostgreSQL engine name in query spans, hash sweep error slots and omit provider exceptions from diagnostic output.
- Keep the existing activity export and event contracts stable while separating server event names, document visits, operation metrics and the pinned Inspection read. Share search result state across web and mobile. Queue startup failures until the browser client is ready and keep embed requests outside that queue.
- Retain a Docs path only when it names a published Starlight page. Match the Team Specials index before shaping Team IDs and normalize trailing slashes. Check final visit payloads against the docs tree during preflight.
- Give the terminal sink up to 500 ms for each of the Inspection write and the Redis claim. Let the claim finish after the live sink returns. Send with the original run links on a late grant or a Redis outage. Suppress a late denial so a concurrent recovery cannot double count the run. The recovery sweep runs outside the Workflow Task and waits for Redis's usual two-second command deadline. This lets it report a claim granted after 500 ms before a retry sees the slot as taken. On Linux, read the process tree asynchronously during each sampling interval and retain one final status read for the leader at shutdown.
- Use normalized request headers for the same-origin sampling decision with header export disabled. Preserve verified email and signed consent redirects without a new session. Count a failed Apple sign-in only when the sheet or exchange fails. Share one lookup of the optional visit script per immutable build.
- Count sign-out from the session deletion hook only for a sign-out request. Reuse that row to avoid a second session read. Reject residential home.arpa names even with a final DNS dot. Keep only known OS names and matching iPhone, iPad, Pixel and Samsung model codes on native reports, with or without a trace. Discard unknown models, personal device names and identifiers.
- Use the current Temporal run's start time for a continued workflow. Test two successive pages on the local worker. Keep the email option in signup stories offline by mocking the challenge widget. Declare the fieldless visit actions explicitly and test both valid and corrupted payloads for each action with fields.

- Pass fixed verdicts from Source screening and both podcast publishers. Treat budget exhaustion and removed episodes as skipped and rejections as failed. A retry that finds a published row confirms success. A legacy reply with no verdict supplies no success event. Preserve the workflow commands and return values. Label an abandoned child stage as dispatch and use the child's linked trace for its execution. Reuse the Inspection UUID as the analytics event ID only for the start event after the reservation succeeds.
- Clear the previous result identity before starting another web search. Give the scrollable admin table the shared keyboard focus style. Verify static API operation names against the request registry. Report the uncompressed UTF-8 size and item count of a served feed and the size of a widget script. A successful badge response supplies the kind, grading state and size without exposing the score. Attach the kind only to newly copied public Topic README links. Keep private and invite-only URLs unchanged. Accept only the four known kinds on either client and use unknown for older or malformed links.

- Reconstruct activity intervals only after claiming a hard termination. Request at most 128 history events with a 450 ms RPC deadline. Match scheduled IDs and timestamps without decoding arguments or results. Keep closed intervals when the page is truncated and close unfinished intervals only when the full history fits. Retain the visibility outcome when history is unavailable. Count handled child errors as partial work.
- Keep browser Web Vitals in the existing visit transport and omit them from error transactions. Name a navigation from its destination. Count 302 media delivery only on the registered media routes with a location. Report accepted and rejected email counts separately. A retryable attempt contributes zero to both.
- Preserve the greatest stored stage offset when a delayed write catches up. Reject a queued reader reply after cancellation. Decode archive and local source bytes as strict UTF-8 and retain valid literal replacement characters. Use the reader's own process group for helpers. Current adapters cannot execute repository code. Any future adapter that launches an independent session would need containment beyond process-group cleanup.

- Reserve the read attempt before starting snapshot and field note reads. Save completed observations even when the other read fails. Keep the product update timestamp unchanged on measurement writes. Take one database time sample after locking the Inspection for a stage change.
- Retain finished scale steps at the one million path safety cap. Report the target and `pathLimit` for the unbuilt snapshot with unavailable memory and time. Reject an explicitly empty commit.
- Accept internationalized domain suffixes in their ASCII form. Keep only recognized device families and numeric native versions from the app. Count a signed consent redirect or an authorization code callback without forwarding redirect data. Test both search clients through the shared selection handler.

## Local verification

The worktree starts at `43a12527`. The inventory and engineering guide have the same 342 rows. They cover 30 TanStack route files, 28 Expo screens, 30 Starlight pages, 179 explicit API writes plus auth dispatch, 53 MCP tools, 17 MCP views, 26 workflow entry names including the alias and five schedules. The tests check registrations independently of actions. Synthetic successes and refusals cover the 136 entries in the Hono request map. Conditional events such as a Link Click use a different gate. A registered name alone does not prove delivery.

- **Reader.** On Bun 1.4.4 the killed reader and its 64 MiB grandchild produced a simultaneous peak of 92,061,696 bytes on macOS arm64 and 101,269,504 bytes in a network-disabled Linux container. The difference includes runtime overhead. Both platforms passed exact unit checks and invalid reply and timeout tests. A replacement adapter returned the same numeric contract. The watchdog and missing script preserved elapsed time. The public GitHub fixture, pinned and default, matched the local counts. A private response failed before archive access.
- **Storage.** An isolated PostgreSQL server on a worktree-only Unix socket exercised the numeric writes, stage SQL and aggregate query against a small Inspection table. A complete read followed by a killed attempt retained the earlier 22,953,984-byte peak, a separate 92,160,000-byte interrupted peak and the combined 635 ms elapsed time. A stale attempt changed neither. Repeated stage entry preserved the offset. Rendering and completion follow publication. A late ordinary stage cannot reopen succeeded or failed work. The admin test rendered the numeric means, independent sample counts, an empty value and an older response.
- **Repeated and scaled reads.** The local `model-calls` input had 3,140 inspectable bytes, 9 files and 89 lines. Three cold reads gave a median of 11 ms and 25,001,984 resident bytes. The default scaled run finished at 25,000,007 bytes and reached its memory limit at 50,000,413 bytes. A second run with two reads per step and a 125 MB limit finished five steps through 5,000,042 bytes. The sixth step stopped at 6,000,223 input bytes, 147,210,240 peak bytes and 150 ms. The limit is checked on each sample, so the peak can exceed it. These are machine-specific observations. The network-disabled Linux rerun measured 101,244,928 bytes for the grandchild fixture.
- **Release and privacy.** The configured release build checked 350 nonempty maps in the private directory. The public output contained no map files. The unconfigured build needed no credentials. In local Chrome, `bun run smoke:browser-telemetry` intercepted all traffic and exercised startup, router, uncaught and rejected faults, the embed, first-party and external fetches, page leave, a queued empty search and all four web vitals. Only the test enables analytics for the automated browser. The test checked empty browser storage, debug IDs, trace headers and sanitized payloads. Concurrent loopback requests preserved two distinct parent traces, replaced a malformed one and kept each SQL operation under its stage. In-memory transports covered the server senders, workflow and activity traces, error and log fields and the native adapter.
- **Actions and providers.** The tests check route registration, platform implementations, event properties and negative cases separately. The Hono tests exercise accepted and refused handlers. Domain tests cover permissions, repeated transitions, counters and partial writes. Each registered MCP tool ran with a fake caller, including rejected and failed calls. The delivery tests used local Resend and Expo responses for acceptance, rate limits, retries, rejections, partial batches and receipts. No provider account was used.
- **Workers and jobs.** A local Temporal workflow retried an activity and emitted one timeline. Another was hard terminated and recovered from its close metadata. Recovery tests exercised a delayed page, a bounded sweep, expiry, stale progress, cancellation, timeout and a competing live sink. The outcome matrix covered 26 workflow names and six outcomes. The recorded histories replayed without telemetry sends. Local check-in tests paired all five schedules and exercised failed launches and four release jobs.
- **Screens and storage.** The 51 selected Storybook stories passed at 375 and 1280 pixels in light and dark, for 204 renders. They include login, signup, authorization, account controls, search, errors, the widget, share menus, Inspections, Fix Prompts, Notes, posts, playback, the News reel, both Specials windows, four weekly admin states and the Inspection dialog with zero and 51 model calls. Each capture checked the theme, horizontal page overflow, browser errors, fallback error text, story completion and accessibility. The Search story mounts its nested route inside the feed provider and asserts that a fixture result is visible. The built app ran separately against loopback fixtures. A disposable pgvector database applied the migrations and the badge recovery test used its own Redis container. An isolated render test checked rejected and successful clipboard writes and rerenders in both the Fix Prompt and its export. Physical devices, hosted visibility and delivery, live source map resolution and rollout are in the [manual checklist](tasks.md#manual-checklist-for-deployment-and-devices).

## Coverage inventory

This is one table for the feature author and reviewer. Its first four groups come from `apps/web/src/routes`, `apps/mobile/app`, the Hono registrations and `apps/api/mcp`. Cross-checking those sources gives 30 TanStack route files, 28 production Expo screens, 179 explicit POST/PUT/PATCH/DELETE registrations and 53 tool names. Auth dispatch, state-changing GETs, Hono HTML, 30 Starlight pages, deliveries and jobs appear separately. Count each concrete pattern in a grouped row. Ignore layouts, redirects without rendering, dev Storybook, test helpers, polls as a user action and static file variants. An automatic read inherits API measurements but never fakes a product view.

**PostHog key.** `=` keeps an existing signal. `~` extends a known signal or closes a missing adapter. `+` adds one. Several names in a row are conditional on the action or outcome. Template targets expand over the existing social contract unions. Keep legacy wire spellings. All web views include page leave and vitals. A row that also lists an action fires that signal only on the action. Both means each platform that offers the action. MCP tools retain their wrapper and emit any applicable additional product event once. For every Temporal row, `workflow_finished` counts the terminal logical workflow by kind and outcome. Keep this separate from domain events and execution metrics. Repeated appearances of one event in page, action, API or tool rows describe the same emission when the trigger is the same. Registration checks expand grouped entries. Action tests separately exercise trigger and outcome.

**Sentry key.** Each named profile includes sanitized unexpected errors, operation counts by outcome and elapsed milliseconds where the operation is instrumented. The last column names additional measurements or approved dimensions. A label such as version, method, role, position, action or kind means a validated short identifier, enum or count.

- **Web** adds browser errors and sampled route and action traces. **Mobile** keeps Expo crash, navigation and display coverage and adds action detail. **Both** combines those profiles. No client Logs. Server-backed actions also have the API profile.
- **API** keeps route errors and sampled request, query and stage spans and adds structured Logs. **Tool** adds named MCP spans and bounded outcomes to API. **Delivery** adds acceptance, failure and retry spans and Logs. **Asset** keeps server trace exclusions and adds safe error logs and counters.
- **Workflow** adds independent roots, the listed stage spans, attempt metrics, errors and worker Logs. **Cron** keeps existing check-ins and adds job traces and Logs. **New cron** adds check-ins as well. **Stage** includes errors, spans and Logs under the enclosing job. Job times use UTC.

| Page, action or operation | PostHog | Sentry errors, traces and logs | Measures and dimensions beyond defaults |
| --- | --- | --- | --- |
| Web `/` · Mobile `/` | =`$pageview` =`$screen` =`home_view` =`home_card_open` | Both | navigation, display |
| Web `/topics` · Mobile `/topics` | =`$pageview` =`$screen` +`visit_topic_section_selected` | Both | navigation, display |
| Web `/search` · Mobile `/search` | =`$pageview` =`$screen` +`visit_search_result_opened` | Both | navigation, display |
| Web `/plans` · Mobile `/plans` | =`$pageview` =`$screen` =`visit_cta_clicked` | Both | navigation, display |
| Web `/account` · Mobile `/account` | =`$pageview` =`$screen` +`visit_account_section_opened` | Both | navigation, display |
| Web `/activity` · Mobile `/activity` | =`$pageview` =`$screen` +`visit_activity_opened` | Both | navigation, display |
| Web `/teams` · Mobile `/teams` | =`$pageview` =`$screen` +`visit_team_section_selected` | Both | navigation, display |
| Web `/teams/specials` · Mobile `/teams/specials` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/teams/:teamId` · Mobile `/teams/:teamId` | =`$pageview` =`$screen` +`visit_team_section_selected` | Both | navigation, display |
| Web `/teams/:teamId/specials` · Mobile `/teams/:teamId/specials` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/profiles/:userId` · Mobile `/profiles/:userId` | =`$pageview` =`$screen` +`visit_profile_section_selected` | Both | navigation, display |
| Web `/profiles/:userId/specials/topics` · Mobile `/profiles/:userId/specials/topics` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/profiles/:userId/specials/podcasts` · Mobile `/profiles/:userId/specials/podcasts` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/specials` · Mobile `/specials` | =`$pageview` =`$screen` +`visit_platform_dashboard_viewed` | Both | navigation, display |
| Web `/specials/day` · Mobile `/specials/day` | =`$pageview` =`$screen` +`visit_platform_dashboard_viewed` | Both | navigation, display |
| Web `/topics/:topicId` and `/topics/:topicId/:topicSlug` · Mobile `/topics/:topicId` | =`$pageview` =`$screen` =`visit_topic_viewed` | Both | navigation, display |
| Web `/topics/:topicId/:topicSlug/episodes/:season/:episodeNumber` · Mobile `/topics/:topicId/episodes/:season/:episodeNumber` | =`$pageview` =`$screen` =`visit_episode_played` | Both | navigation, display |
| Web `/topics/:topicId/:topicSlug/posts/:topicPostId` and `/topics/:topicId/:topicSlug/posts/:topicPostId/:postSlug` · Mobile `/topics/:topicId/posts/:topicPostId` | =`$pageview` =`$screen` +`visit_topic_post_editor_opened` | Both | navigation, display |
| Web `/invite/:token` · Mobile `/invite/:token` | =`$pageview` =`$screen` +`visit_invite_opened` | Both | navigation, display |
| Web `/login` · Mobile `/sign-in` | =`$pageview` =`$screen` +`visit_sign_in_method_selected` | Both | navigation, display |
| Web `/signup` · Mobile `/sign-up` | =`$pageview` =`$screen` +`visit_sign_up_method_selected` | Both | navigation, display |
| Web `/reset-password` | =`$pageview` | Web | navigation |
| Web `/privacy` | =`$pageview` | Web | navigation |
| Web `/terms` | =`$pageview` | Web | navigation |
| Web `/trust` | =`$pageview` | Web | navigation |
| Web `/admin` | =`$pageview` +`visit_admin_section_opened` | Web | navigation |
| Web `/mcp/consent` | =`$pageview` +`visit_consent_choice` | Web | navigation |
| Web `/embed/topics/:topicId` | =`$pageview` +`topic_widget_rendered` +`visit_topic_widget_subscribe_clicked` | API only, no browser Sentry | public host, request ms |
| Mobile `/settings` | =`$screen` +`visit_account_section_opened` | Mobile | navigation |
| Mobile `/open-web` | =`$screen` +`visit_web_link_opened` | Mobile | navigation |
| Mobile `/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/teams/:teamId/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/topics/:topicId/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/teams/:teamId/notes/:noteId` | =`$screen` +`visit_note_opened` | Mobile | navigation |
| Mobile `/topics/:topicId/notes/:noteId` | =`$screen` +`visit_note_opened` | Mobile | navigation |
| Navigation • unmatched route or error boundary on either client | +`visit_navigation_failed` | Both | route kind, reason |
| Home, Topic, Team, profile • section, filter, sort, related link, next page | +`visit_list_action` | Both | list kind, action, page, count |
| Search • no query text, deliberate submit or settled query, result and pagination | +`visit_search_run` +`visit_search_result_opened` | Both | result count, kind, rank, ready ms |
| Topic and Team • new, edit, schedule, invite, accept, cancel, save, delete confirmation | +`visit_editor_action` | Both | entity, action, outcome |
| Topic • Source, attachment, AI Agent, import, setup instructions, sender summary, entry, annotation | +`visit_source_action` | Both | kind, action, count |
| Account settings • email, notification preference and terms | +`visit_account_section_opened` +`notifications_email_changed` +`terms_accepted` | Both and API | setting kind, enabled |
| User blocks • direct or alongside a report, undo | +`user_blocked` +`user_unblocked` | API and Tool | accepted change |
| Push notifications • preferences, delivery and opens | +`visit_push_enabled` +`visit_push_disabled` +`visit_push_opened` | Mobile and Delivery | kind, accepted and failed counts |
| Account • Add to AI setup, copy, open provider, connect, key controls | +`visit_ai_agent_action` | Both | provider kind, action |
| Account • sign-in failure, verification and reset flow | +`visit_auth_action` | Both | method, step, outcome |
| Topic • Inspection creation and repeat estimates shown | +`visit_inspection_estimate_shown` | Both | kind, mode, ready ms |
| Inspection • report shown in dialog, sheet or info, subject/filter/order change | +`visit_inspection_report_card_viewed` +`visit_inspection_filter_changed` | Both | kind, subject, action |
| Inspection • Audit log, Inspection Finding detail, Binder and Repository Memory opened | +`visit_inspection_detail_opened` | Both | detail kind, count |
| Inspection • Fix Prompt shown, copy single, Rule, Sweep or export, save text on web or share on mobile | +`visit_fix_prompt_opened` +`visit_fix_prompt_copied` +`visit_fix_prompt_exported` | Both | format, part, action, fix group count |
| Inspection • README copy and attributed Topic arrival | +`visit_inspection_badge_copied` +`visit_inspection_badge_clicked` | Both | format, kind |
| Topic Widget • copy selected snippet | +`visit_topic_widget_copied` | Both | format |
| Widget • in-frame Finding, title and player links | ~`visit_finding_clicked` +`visit_topic_widget_link_clicked` | Web | link kind |
| Topic • Journal and Scan history opened | +`visit_journal_opened` +`visit_scan_history_opened` | Both | kind, page, count |
| Finding • open, dismiss, rating note, bookmark and read selection | =`visit_finding_clicked` +`visit_finding_action` | Both | kind, action, public host |
| Podcast Episode • play, complete, switch format, subscribe dialog and chapters | =`visit_episode_played` =`visit_episode_completed` =`visit_episode_format_switched` =`visit_podcast_subscribe_clicked` +`visit_episode_control` | Both | format, action, startup ms, played ms |
| Topic Video • section, dialog, seek, captions, fullscreen and playback error | =`visit_episode_video_section_toggled` =`visit_episode_video_dialog_opened` +`visit_episode_control` | Both | origin, action, stall count and ms |
| Tutorial video • first play | =`visit_video_played` | Both | video and opener kinds |
| Topic Post • edit, link mode, preview, publish and discussion playback | +`visit_topic_post_editor_opened` +`visit_topic_post_action` ~`social_topic_post_discussion_play` +`visit_topic_post_discussion_completed` | Both | kind, action, played ms |
| Chat • private, new Topic, chat room, voice and Topic Post, proposal choice | +`visit_chat_opened` +`visit_chat_action` =`chat_suggested_reply_shown` =`chat_suggested_reply_accepted` | Both | kind, method, first reply ms |
| Notes • list, detail, sharing, comment thread and sync conflict | +`visit_note_opened` +`visit_note_action` | Both | visibility, action, reason |
| Comments, Reactions, mentions and reports | =`social_{target}_hot_takes_view` =`social_mention_badge_open` +`visit_social_action` | Both | target, action, count |
| News • open list, window and page | =`social_news_window_change` =`social_news_page_open` | Both | window, page, result count |
| Brews News reel • open player, first playback, final ended | +`visit_recent_updates_video_opened` +`visit_recent_updates_video_played` +`visit_recent_updates_video_completed` | Both | window, clip count, startup and played ms |
| Subject Dashboards • selections and sharing | ~`social_dashboard_item_kind_change` ~`social_dashboard_format_change` ~`social_dashboard_range_change` ~`social_dashboard_share` | Both | Dashboard kind, selection |
| Site-wide Specials (Platform Dashboard) • day or week, change chart and open ranked entry | +`visit_platform_dashboard_selection_changed` +`visit_platform_dashboard_result_opened` | Both | window, chart kind, rank |
| Share menus • Topic, Team, profile, Podcast Episode, Topic Video, Dashboard, Topic Post, invite and widget | ~`visit_share_clicked` +`visit_share_row_selected` | Both | kind, row, outcome |
| Admin • Inspection week details, counts, reports, model settings and controls | +`visit_admin_action` | Web | section, action, ready ms |
| Email links • invite, verification, reset, Topic, unsubscribe and notifications landing | +`visit_email_link_opened` | Both | link kind |
| Web • /blog, /blog/:slug, /releases, /releases/:tag, /api/unsubscribe landing | +`$pageview` +`$pageleave` | Web | navigation ms, vitals |
| Web • /docs missing page | +`$pageview` +`$pageleave` | Web | navigation ms, vitals |
| Docs • `/docs/account/` `add-to-ai`, `notifications`, `plans-and-limits`, `reporting-and-blocking`, `specials` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/feed/` `chat`, `coffee-break`, `editing-a-topic-in-chat`, `hot-takes`, `making-a-topic-in-chat`, `open-mic`, `reading-your-feed`, `searching`, `tasting-notes` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/` `get-the-app`, `index`, `quickstart` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/teams/` `group-chat`, `teaming-up` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/topics/` `adding-sources`, `attachments`, `brew-diary`, `email-carl`, `health-code-inspections`, `personal-sources`, `security-faq`, `send-ai-chats-to-carlnotes`, `topic-and-podcast-visions`, `topic-widget`, `writing-a-prompt` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| `DELETE /api/admin/fix-prompt-model-recommendations/:id` · `POST /api/admin/fix-prompt-model-recommendations` · `PUT /api/admin/fix-prompt-model-recommendations/:id` | +`fix_prompt_recommendation_changed` | API | operation |
| `POST /api/admin/inspection-models` | +`inspection_models_changed` | API | kind |
| `POST /api/admin/mobile-minimum-versions/:platform` | +`minimum_app_version_changed` | API | platform |
| `POST /api/admin/reports/:id/resolve` | +`report_resolved` | API | kind |
| `POST /api/admin/spend-control-settings` | +`spend_controls_changed` | API | field count |
| `POST /api/admin/users/:id/budget` | +`user_budget_changed` | API | operation |
| `POST /api/admin/users/:id/plan` | +`admin_plan_changed` | API | plan |
| `POST /api/admin/users/:id/role` | +`user_role_changed` | API | role |
| `DELETE /api/admin/users/:id/block` · `POST /api/admin/users/:id/block` | +`admin_block_changed` | API | enabled |
| `POST /api/signup-gate` · `POST /api/signup-gate/app` · `POST /api/signup-gate/app-challenge` | +`signup_gate_checked` =`signup_gate_rejected` | API | kind, outcome |
| `POST /api/avatars/decode-failures` | +`avatar_decode_failed` | API | count |
| `POST /api/avatars` · `POST /api/teams/:id/avatar` | +`avatar_changed` | API | kind, operation |
| `POST /api/billing/checkout` · `POST /api/billing/store/checkout` | =`checkout_started` | API | plan, interval |
| `POST /api/billing/portal` | +`billing_portal_opened` | API | outcome |
| `POST /api/billing/store/sync` | +`store_synced` ~`subscription_started` ~`plan_changed` ~`subscription_canceled` | API | provider |
| `POST /api/webhooks/revenuecat` · `POST /api/webhooks/stripe` | +`billing_webhook_processed` =`subscription_started` =`plan_changed` =`subscription_canceled` | API | provider, outcome |
| `PUT /api/billing/repositories` | +`billing_repositories_changed` | API | count |
| `DELETE /api/chat-attachments/:id` | +`chat_attachment_deleted` | API | kind |
| `DELETE /api/chat/new-topic` · `DELETE /api/teams/:id/chat` · `DELETE /api/topics/:id/chat` | +`chat_cleared` | API | chat kind |
| `POST /api/chat/new-topic` · `POST /api/teams/:id/chat` · `POST /api/topics/:id/chat` | ~`chat_turn_sent` =`chat_budget_reached` =`social_topic_post_chat` +`chat_attachment_added` | API | chat kind, first token ms |
| `POST /api/chat/public-topic-speech` · `POST /api/chat/speech` | +`chat_speech_requested` | API | kind, first audio ms |
| `DELETE /api/teams/:id/room/attachments/:attachmentId` · `DELETE /api/topics/:id/room/attachments/:attachmentId` | +`room_attachment_deleted` | API | room kind |
| `DELETE /api/teams/:id/room/messages` · `DELETE /api/topics/:id/rooms/:teamId/messages` | +`room_cleared` | API | room kind |
| `DELETE /api/teams/:id/room/messages/:messageId` · `DELETE /api/topics/:id/room/messages/:messageId` | +`room_message_deleted` | API | room kind |
| `POST /api/teams/:id/room/mentions-seen` · `POST /api/topics/:id/rooms/:teamId/mentions-seen` | +`room_mentions_seen` | API | room kind |
| `POST /api/teams/:id/room` · `POST /api/topics/:id/rooms/:teamId` | =`room_message_sent` +`room_attachment_added` | API | room kind, count |
| `POST /api/chat/spoken-events` | =`spoken_question_sent` =`spoken_answer_played` | API | recording, transcription, first audio ms |
| `POST /api/chat/transcription` | +`voice_transcribed` | API | duration ms |
| `POST /api/profiles/:userId/view` | +`profile_view_counted` | API | caller kind |
| `POST /api/teams/:id/view` | +`team_view_counted` | API | caller kind |
| `POST /api/topicPosts/:id/link-click` | +`topic_post_link_clicked` | API | caller kind |
| `POST /api/topicPosts/:id/view` | +`topic_post_viewed` | API | caller kind, kind |
| `POST /api/topics/:id/view` | +`topic_view_counted` | API | caller kind |
| `PATCH /api/home-order` | +`home_order_changed` | API | section, applied count |
| `PATCH /api/topics/:id/home-order` | +`topic_home_order_changed` | API | position |
| `POST /api/github-app/connect` | +`github_app_connection_started` | API | outcome |
| `POST /api/webhooks/github-app` | +`github_app_webhook_processed` | API | kind, count |
| `POST /api/inspection-provider` | +`inspection_provider_changed` | API | operation |
| `POST /api/topics/:id/inspection-findings/:findingId/dismiss` | +`inspection_finding_dismissed` | API | kind, reason |
| `POST /api/topics/:id/inspection-findings/:findingId/mark-fixed` | +`inspection_finding_marked_fixed` | API | kind |
| `POST /api/topics/:id/inspection-findings/:findingId/rating` | +`inspection_finding_rated` | API | kind, rating |
| `POST /api/topics/:id/inspection-findings/:findingId/restore` | +`inspection_finding_restored` | API | kind |
| `POST /api/topics/:id/repository/check` | +`inspection_repository_checked` | API | pause reason |
| `PUT /api/topics/:id/repository/module-paths` | +`inspection_modules_changed` | API | module count |
| `POST /api/inspection-topics` | ~`topic_created` +`inspection_requested` | API | kind, creation |
| `POST /api/inspection-topics/preview` | +`inspection_repository_checked` +`inspection_estimate_prepared` | API | kind, mode, outcome |
| `POST /api/topics/:id/inspections` | +`inspection_requested` | API | kind, manual |
| `POST /api/topics/:id/inspections/estimate` | +`inspection_estimate_prepared` | API | kind, mode |
| `POST /api/topics/:id/inspections/stop` | +`inspection_stop_requested` | API | stopped or idle |
| `POST /api/invite/:token` · `POST /api/invites/:id/accept` | =`invite_accepted` =`topic_subscribed` | API | kind, page kind |
| `POST /api/teams/:id/invites` · `POST /api/topics/:id/invites` · `POST /api/teams/:id/invites/user` · `POST /api/topics/:id/invites/user` | ~`invite_created` ~`invite_reused` | API | source, page kind |
| `POST /api/invites/:id/decline` | =`invite_declined` | API | page kind |
| `POST /api/recent-updates-video` | +`recent_updates_video_requested` | API | clip count |
| `POST /api/recent-updates-video/media/:id/played` | +`recent_updates_video_part_played` | API | part kind |
| `DELETE /api/notes/:id/comments/:commentId` | +`note_comment_deleted` | API | count |
| `POST /api/notes/:id/comments` | =`note_comment_added` | API | count |
| `DELETE /api/notes/:id` | +`note_deleted` | API | visibility |
| `PATCH /api/notes/:id` | +`note_updated` | API | field count |
| `POST /api/notes/:id/read` | +`note_read` | API | version |
| `POST /api/teams/:id/notes` · `POST /api/topics/:id/notes` | =`note_created` | API | page kind |
| `PUT /api/notes/:id/body` | +`note_body_saved` | API | version, outcome |
| `DELETE /api/personal-sources/ai-agents/connections/:aiAgentId` | =`ai_agent_disconnected` | API | count |
| `DELETE /api/personal-sources/ai-agents/keys/:keyId` | =`ai_agent_api_key_revoked` | API | count |
| `POST /api/personal-sources/ai-agents/keys` | =`ai_agent_api_key_created` | API | count |
| `POST /api/personal-sources/ai-agents/nudge` | =`personal_sources_nudge_dismissed` | API | count |
| `POST /api/topics/:id/personal-sources/imports` | =`personal_source_entry_received` +`personal_sources_imported` | API | entry count |
| `POST /api/webhooks/resend/inbound` | +`personal_sources_email_received` | API | outcome |
| `DELETE /api/topics/:id/personal-sources/entries/:entryId` | =`personal_source_entry_deleted` | API | origin |
| `DELETE /api/topics/:id/personal-sources/sources/:sourceId` | =`source_removed` | API | kind |
| `POST /api/topics/:id/personal-sources/ai-agents` | =`source_added` | API | kind |
| `POST /api/personal-sources/sends` | =`personal_source_entry_received` =`personal_sources_send_rejected` =`personal_sources_quota_reached` | API | reason, count |
| `PATCH /api/podcast-episodes/:id/home-order` | +`episode_home_order_changed` | API | position |
| `POST /api/episodes/:id/image` · `POST /api/episodes/:id/video/image` · `POST /api/topics/:id/image` | =`topic_image_upload` | API | target kind |
| `POST /api/episodes/:id/image/regenerate` · `POST /api/episodes/:id/video/image/regenerate` · `POST /api/topics/:id/image/regenerate` | +`topic_image_render_requested` | API | target kind |
| `DELETE /api/episodes/:id` | +`episode_removed` | API | kind |
| `PATCH /api/episodes/:id` | +`episode_updated` | API | field count |
| `POST /api/episodes/:id/chapters/:position/rating` | +`episode_chapter_rated` | API | rating |
| `POST /api/episodes/:id/listen` | ~`episode_played` ~`episode_completed` | API | format, played ms |
| `PUT /api/topics/:id/podcast` | =`podcast_toggled` | API | enabled |
| `POST /api/topics/:id/podcast-feed/reset` | =`podcast_feed_reset` | API | count |
| `PATCH /api/podcast-episodes/:id/video/home-order` | =`episode_video_home_order_change` | API | position |
| `PATCH /api/podcast-episodes/:id/profile-order` · `PATCH /api/podcast-episodes/:id/video/profile-order` · `PATCH /api/profile-order` · `PATCH /api/topic-posts/:id/profile-order` · `PATCH /api/topics/:id/profile-order` | ~`social_profile_order_change` | API | kind, position |
| `DELETE /api/push-devices` | +`push_device_unregistered` | API | platform |
| `POST /api/push-devices` | +`push_device_registered` | API | platform |
| `POST /api/users/me/push-preferences` | +`push_preferences_changed` | API | kind, enabled |
| `POST /api/webhooks/github` | +`release_webhook_processed` | API | outcome |
| `DELETE /api/flag-content` | +`content_flag_removed` | API | kind |
| `POST /api/flag-content` | +`user_blocked` =`content_flagged` =`social_{subject}_flag` | API | kind |
| `POST /api/comment-mentions/seen` | =`social_mention_seen` | API | count |
| `DELETE /api/comments/:id` | =`social_hot_take_delete` | API | kind |
| `PATCH /api/comments/:id` | +`social_comment_edited` | API | kind |
| `POST /api/comments` | =`social_{target}_hot_take` | API | kind |
| `PUT /api/comments/:id/share` | =`social_hot_take_share` | API | enabled |
| `PUT /api/reactions` | =`social_{target}_react` =`social_reaction_delete` | API | kind |
| `DELETE /api/teams/:id` | =`team_deleted` | API | count |
| `DELETE /api/teams/:id/invites/:inviteId` | +`team_invite_revoked` | API | kind |
| `DELETE /api/teams/:id/join-requests/me` | +`team_join_cancelled` | API | count |
| `DELETE /api/teams/:id/members/:userId` | =`team_member_removed` | API | self |
| `DELETE /api/teams/:id/topics/:topicId` | =`team_topic_removed` | API | count |
| `PATCH /api/teams/:id` | +`team_updated` | API | field count |
| `PATCH /api/teams/:id/topics` | =`team_topic_added` =`team_topic_removed` | API | count |
| `POST /api/teams` | =`team_created` | API | visibility |
| `POST /api/teams/:id/join-requests` | =`team_join_requested` | API | count |
| `POST /api/teams/:id/join-requests/:userId/approve` | =`team_join_approved` | API | count |
| `POST /api/teams/:id/members/:userId/member-visibility` | +`team_member_visibility_changed` | API | visibility |
| `POST /api/teams/:id/members/:userId/role` | +`team_member_role_changed` | API | role |
| `POST /api/teams/:id/topics` | =`team_topic_added` | API | count |
| `POST /api/users/me/terms-acceptance` | +`terms_accepted` | API | version |
| `DELETE /api/attachments/:id` | +`attachment_deleted` | API | kind |
| `PATCH /api/attachments/:id/context` | +`attachment_context_changed` | API | kind |
| `POST /api/topics/:id/attachments/url` · `POST /api/topics/:id/attachments` | ~`attachment_added` | API | kind, count |
| `POST /api/topic-findings/:id/bookmark` | =`finding_bookmarked` =`finding_unbookmarked` | API | count |
| `POST /api/topic-findings/:id/consume` | =`finding_read` =`finding_unread` | API | count |
| `POST /api/topic-findings/:id/feedback` | =`finding_feedback_sent` | API | count |
| `POST /api/topic-findings/:id/rating` | ~`finding_rated` +`finding_rating_cleared` | API | rating |
| `POST /api/topic-findings/:id/view` | ~`finding_opened` +`finding_view_recorded` | API | view kind |
| `POST /api/topics/:id/scan` | =`scan_requested` =`scan_quota_reached` | API | trigger, reason |
| `POST /api/topics/:id/scan/stop` | =`scan_stopped` | API | outcome |
| `DELETE /api/topics/:id/invite` | +`topic_invite_revoked` | API | kind |
| `DELETE /api/topics/:id/subscription` | =`topic_unsubscribed` | API | source |
| `POST /api/topics/:id/subscription` | =`topic_subscribed` =`topic_unsubscribed` | API | source |
| `POST /api/topics/:id/subscription-email` | =`email_digest_toggled` | API | enabled |
| `PUT /api/topics/:id/inspection-journal/:memoryId/feedback` | +`repository_memory_rated` | API | rating |
| `PUT /api/topics/:id/journal/:memoryId/feedback` | +`topic_memory_rated` +`inspection_field_note_rated` | API | rating |
| `DELETE /api/topics/:id` | =`topic_deleted` | API | owner flag |
| `DELETE /api/topics/:id/sources/:sourceId` | =`source_removed` | API | kind |
| `PATCH /api/topics/:id` | =`topic_updated` ~`source_added` ~`source_removed` | API | field count, Source kind |
| `POST /api/topics` | =`topic_created` ~`source_added` | API | Source count |
| `POST /api/topics/suggest-sources` | =`sources_suggested` | API | count |
| `POST /api/topic-posts/:id/discussion/regenerate` | =`social_topic_post_discussion_regenerate` | API | count |
| `PATCH /api/topic-posts/:id/home-order` | +`topic_post_home_order_changed` | API | position |
| `POST /api/topic-posts/:id/image` | =`social_topic_post_image_upload` | API | kind |
| `POST /api/topic-posts/:id/image/regenerate` | +`topic_post_image_requested` | API | kind |
| `POST /api/topic-posts/:id/body-images` | +`topic_post_body_image_uploaded` | API | count |
| `POST /api/topic-posts/:id/summary/regenerate` | +`topic_post_summary_requested` | API | count |
| `DELETE /api/topic-posts/:id` | =`social_topic_post_delete` | API | kind |
| `POST /api/topics/:id/topic-posts` | +`topic_post_draft_created` | API | count |
| `PUT /api/topic-posts/:id` | +`topic_post_saved` +`link_topic_post_created` | API | kind, version |
| `POST /api/unsubscribe` | =`email_unsubscribed` | API | method |
| `DELETE /api/users/:id/block` | +`user_unblocked` | API | count |
| `POST /api/users/:id/block` | +`user_blocked` | API | count |
| `POST /api/usernames` | +`username_changed` | API | operation |
| `DELETE /api/admin/users/:id` · `DELETE /api/users/me` | +`account_close_requested` | API | admin flag |
| `POST /api/users/me/invite-access` | +`invite_access_changed` | API | kind |
| `POST /api/users/me/notifications-email` | +`notifications_email_changed` | API | enabled |
| `POST /api/topic-posts/:id/publish` | =`social_topic_post_publish` =`social_topic_post_edit` | API | kind |
| GET and POST `/api/auth/*` • email and social sign-up, login, callbacks, verification | =`signup_completed` =`login_completed` +`email_verified` | API | method, CTA kind |
| Auth • sign out, edit account, change password or email, request and confirm reset | +`signed_out` +`account_updated` +`password_changed` +`email_change_requested` +`password_reset_requested` +`password_reset_completed` | API | operation, outcome |
| Auth • OAuth authorize, consent, exchange, refresh, revoke, registration | =`mcp_connected` +`oauth_operation_completed` | API | operation, outcome |
| GET /api/github-app/setup and /api/github-app/callback | +`github_app_setup_completed` +`github_app_connected` | API | grant count |
| GET /api/github-app/repositories and /api/topics/:id/repository/modules | +`inspection_selection_loaded` | API | kind, option count |
| GET /api/search | +`search_run` | API | total and page result counts, kind, page |
| GET /api/topics/:id/inspection-report-card, /inspection-findings, /inspection-findings/by-id and /inspection-findings/:findingId under the same Topic | +`inspection_results_read` | API | read kind, count |
| GET /api/topics/:id/fix-prompt and /api/topics/:id/inspection-findings/:findingId/fix-prompt | +`fix_prompt_read` | API | export or single, fix group count |
| GET /api/topics/:id/podcast-feed • token creation or reuse | +`podcast_feed_requested` | API | format, outcome |
| GET /api/attachments/:id/download, /api/chat-attachments/:id/download and Team or Topic room attachments/:attachmentId/download | +`attachment_downloaded` | API | kind, bytes |
| GET /api/topic-posts/:id/link-preview, /api/topic-findings/:id/link-preview and room link previews | +`link_preview_requested` | API | kind, outcome |
| GET /api/topics/:id/journal and /api/topics/:id/inspection-journal | +`journal_read` | API | kind, count |
| GET /api/topics/:id/personal-sources/email, /personal-sources, entries, context, titles, recommendations and annotation reads | +`personal_sources_read` | API | read kind, count |
| GET /api/updates/opener, /api/updates/recap, /api/topic-updates/recap, /api/profiles/:userId/recap | +`updates_recap_requested` | API | kind, count |
| GET /api/news, /api/home/topic-updates, profile news and topic-updates, Team topic-updates | +`news_requested` | API | window, count |
| GET /api/recent-updates-video and /api/recent-updates-video/media/:id/:part | +`recent_updates_video_read` | API | part, bytes |
| GET /api/episodes/:id/audio.mp3, /video.mp4, /captions.vtt, /transcript.html, /chapters.json, Topic Post discussion audio | +`media_requested` ~`episode_played` | API | format, response kind, bytes |
| GET /api/teams/:id/room/events and /api/topics/:id/rooms/:teamId/events | +`room_connected` | API | room kind, first event ms |
| GET /api/admin/console and subreads, /api/admin/inspections, context, calls, users, Teams, reports and recommendations | +`admin_section_read` | API | section, row count |
| GET /badge/:file • SVG produced at origin | +`inspection_badge_served` | API | kind, pending or graded, bytes |
| GET /topic-widget.js • resize script | +`topic_widget_script_served` | Asset | origin count, bytes |
| GET /feed.xml and /topics/:id/feed.xml | =`feed_fetched` =`crawler_fetched` +`feed_served` | API | RSS kind, count, bytes |
| GET /topics/:id/podcast.xml and /topics/:id/podcast-video.xml | =`feed_fetched` =`crawler_fetched` +`feed_served` | API | format, episode count, bytes |
| GET /podcast-feeds/:tokenFile and /podcast-video-feeds/:tokenFile | =`podcast_feed_added` ~`feed_fetched` +`feed_served` | API | format, episode count, bytes |
| GET /api/podcast-feeds/:token/episodes/:id/:file | =`episode_played` +`media_requested` | API | format, range kind, bytes |
| GET page, preview card, sitemap, llms files • recognized bot | =`crawler_fetched` =`link_unfurled` | API | route kind, status |
| /mcp and /mcp/t/:topicId • transport, resource and session lifecycle | +`mcp_request_completed` | API | method kind, outcome |
| MCP UI resource read • search, topic, findings, suggest-topics, updates, scan, news, topic-posts, topic-post, dashboard, note, team, profile, activity, account, topics, topic-memories | +`mcp_view_served` | Tool | view kind, bytes |
| Email • verification, password-reset, email-change, topic-invite, team-invite | +`email_delivery` | Delivery | kind, accepted count |
| Email • topic-scan, manual-scan, inspection, inspection-notice, notifications, flag-content, personal-sources | +`email_delivery` | Delivery | kind, accepted and rejected counts |
| Push • Expo accepted ticket, receipt and invalid device cleanup | +`push_sent` +`push_receipt_checked` +`push_delivery_failed` | Delivery | kind, ticket and receipt counts |
| Mobile • permission grant or loss, notification response from cold or warm app | +`visit_push_enabled` +`visit_push_disabled` +`visit_push_opened` | Mobile | notification kind, open ms |
| Mobile • store purchase, restore and manage subscription | +`visit_store_action` | Mobile | action, outcome, elapsed ms |
| MCP `add_topic_attachment` | =`mcp_tool_called` ~`attachment_added` | Tool | outcome |
| MCP `block_user` | =`mcp_tool_called` +`user_blocked` +`user_unblocked` | Tool | outcome |
| MCP `bookmark_finding` | =`mcp_tool_called` =`finding_bookmarked` =`finding_unbookmarked` | Tool | outcome |
| MCP `create_inspection` | =`mcp_tool_called` +`inspection_repository_checked` +`inspection_estimate_prepared` ~`topic_created` +`inspection_requested` | Tool | outcome |
| MCP `create_topic` | =`mcp_tool_called` ~`topic_created` ~`source_added` | Tool | outcome |
| MCP `delete_hot_take` | =`mcp_tool_called` =`social_hot_take_delete` | Tool | outcome |
| MCP `delete_note` | =`mcp_tool_called` +`note_deleted` | Tool | outcome |
| MCP `dismiss_inspection_finding` | =`mcp_tool_called` +`inspection_finding_dismissed` | Tool | outcome |
| MCP `edit_topic` | =`mcp_tool_called` =`topic_edited` =`source_added` =`source_removed` =`podcast_toggled` =`team_topic_added` =`team_topic_removed` | Tool | outcome |
| MCP `follow_topic` | =`mcp_tool_called` ~`topic_subscribed` ~`topic_unsubscribed` | Tool | outcome |
| MCP `list_teams` | =`mcp_tool_called` | Tool | result count where available |
| MCP `list_topics` | =`mcp_tool_called` | Tool | result count where available |
| MCP `mark_finding_consumed` | =`mcp_tool_called` ~`finding_read` ~`finding_unread` | Tool | outcome |
| MCP `mark_inspection_finding_fixed` | =`mcp_tool_called` +`inspection_finding_marked_fixed` | Tool | outcome |
| MCP `post_hot_take` | =`mcp_tool_called` =`social_{target}_hot_take` | Tool | outcome |
| MCP `post_to_team_room` | =`mcp_tool_called` ~`room_message_sent` | Tool | outcome |
| MCP `rate_finding` | =`mcp_tool_called` ~`finding_rated` +`finding_rating_cleared` | Tool | outcome |
| MCP `read_account` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_activity` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_dashboard` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_finding_rating_note` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_fix_prompt` | =`mcp_tool_called` +`fix_prompt_read` | Tool | result count where available |
| MCP `read_hot_takes` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_inspection_findings` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_inspection_report_card` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_inspection_upgrades` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_news` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_notes` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_profile` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_scan_status` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_team` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_context` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_feed` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_memories` | =`mcp_tool_called` +`journal_read` | Tool | result count where available |
| MCP `read_topic_post` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_posts` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_updates` | =`mcp_tool_called` =`updates_requested` =`finding_read` | Tool | result count where available |
| MCP `read_upgrade_fix_prompt` | =`mcp_tool_called` +`fix_prompt_read` | Tool | result count where available |
| MCP `report_content` | =`mcp_tool_called` =`content_flagged` =`social_{subject}_flag` +`user_blocked` | Tool | outcome |
| MCP `request_to_join_team` | =`mcp_tool_called` ~`team_join_requested` | Tool | outcome |
| MCP `respond_to_invite` | =`mcp_tool_called` =`invite_accepted` =`invite_declined` =`topic_subscribed` | Tool | outcome |
| MCP `save_note` | =`mcp_tool_called` =`note_created` +`note_updated` +`note_body_saved` | Tool | outcome |
| MCP `save_reaction` | =`mcp_tool_called` =`social_{target}_react` =`social_reaction_delete` | Tool | outcome |
| MCP `search` | =`mcp_tool_called` +`search_run` | Tool | result count |
| MCP `search_topic_findings` | =`mcp_tool_called` +`search_run` | Tool | result count |
| MCP `send_finding_feedback` | =`mcp_tool_called` =`finding_feedback_sent` | Tool | outcome |
| MCP `send_invite` | =`mcp_tool_called` ~`invite_created` ~`invite_reused` | Tool | outcome |
| MCP `send_to_topic` | =`mcp_tool_called` =`personal_source_entry_received` =`personal_sources_send_rejected` =`personal_sources_quota_reached` | Tool | outcome |
| MCP `set_topic_image` | =`mcp_tool_called` =`topic_image_upload` | Tool | outcome |
| MCP `start_scan` | =`mcp_tool_called` =`scan_requested` =`scan_quota_reached` | Tool | outcome |
| MCP `stop_scan` | =`mcp_tool_called` =`scan_stopped` | Tool | outcome |
| MCP `suggest_sources` | =`mcp_tool_called` ~`sources_suggested` | Tool | outcome |
| MCP `suggest_topics` | =`mcp_tool_called` =`topics_suggested` | Tool | outcome |
| Temporal `runTopicScanWorkflow` | +`workflow_finished` ~`scan_completed` =`first_scan_completed` | Workflow • ingest, review, finish, stop or fail, start children | Sources, kept Findings |
| Temporal `updateTopicMemoriesWorkflow` • Takeaways per Scan | +`workflow_finished` +`topic_memories_extracted` +`topic_memories_extraction_failed` | Workflow • read, extract, reconcile, save | extracted count per Scan |
| Temporal `backfillTopicMemoriesWorkflow` | +`workflow_finished` +`topic_memories_backfill_finished` | Workflow • page, update, pause, continue | Scans, failures |
| Temporal `sendScanEmailWorkflow` | +`workflow_finished` +`scan_email_sent` +`scan_email_failed` | Workflow • outline wait, manual report or plan, batches, failure report | accepted, skipped, failed |
| Temporal `sendScanPushWorkflow` | +`workflow_finished` +`scan_push_finished` | Workflow • send, receipt wait, check, report | accepted, invalid, failed |
| Temporal `sendChatMentionPushWorkflow` | +`workflow_finished` +`chat_mention_push_finished` | Workflow • send, receipt wait, check, report | accepted, invalid, failed |
| Temporal `recordPodcastEpisodeWorkflow` | +`workflow_finished` +`episode_recorded` +`episode_recording_failed` | Workflow • plan, outline, segments, script, chapters, encode, publish, image, start Topic Video | chapter counts, audio ms |
| Temporal `recordInspectionPodcastEpisodeWorkflow` | +`workflow_finished` +`inspection_episode_recorded` +`inspection_episode_recording_failed` | Workflow • plan, outline, script, chapters, encode, publish, image, start Topic Video | chapter counts, audio ms |
| Temporal `recordRecentUpdatesVideoWorkflow` | +`workflow_finished` +`recent_updates_video_recorded` +`recent_updates_video_recording_failed` | Workflow • intro, outro, settle each | bookends, fallback count |
| Temporal `renderTopicPodcastEpisodeVideoWorkflow` | +`workflow_finished` +`episode_video_rendered` ~`episode_video_render_failed` | Workflow • mark rendering, render parts, join, store, finalize | shots, frames, video ms, bytes |
| Temporal `rebuildTopicPodcastEpisodeVideoWorkflow` | +`workflow_finished` =`episode_video_rebuilt` +`episode_video_rebuild_failed` | Workflow • read, redraw, join, replace | parts, bytes |
| Temporal `backfillTopicPodcastEpisodeVideosWorkflow` | +`workflow_finished` +`topic_video_backfill_finished` | Workflow • select, page, wait, dispatch, continue | eligible, rendered, failed |
| Temporal `renderTopicImageWorkflow` | +`workflow_finished` +`topic_image_rendered` +`topic_image_render_failed` =`topic_image_generate` =`topic_image_regenerate` =`social_topic_post_image_regenerate` | Workflow • scene, draw, store, publish or fail | kind, bytes |
| Temporal `backfillTopicImagesWorkflow` | +`workflow_finished` +`topic_image_backfill_finished` | Workflow • page, derive or start child, continue | selected, updated, failed |
| Temporal `publishTopicPostWorkflow` | +`workflow_finished` +`topic_post_publication_finished` | Workflow • summary, image start, delay, start discussion | step failure count |
| Temporal `summarizeTopicPostWorkflow` | +`workflow_finished` +`topic_post_summary_finished` | Workflow • quiet wait, rewrite | rewrite count |
| Temporal `recordTopicPostDiscussionWorkflow` | +`workflow_finished` +`topic_post_discussion_recorded` +`topic_post_discussion_failed` | Workflow • script, audio, publish or fail | audio ms, bytes |
| Temporal `receivePersonalSourcesEmail` | +`workflow_finished` +`personal_sources_email_finished` =`personal_sources_email_unregistered` =`personal_sources_email_unfiled` =`personal_source_entry_received` =`personal_sources_quota_reached` | Workflow • receive, match, save, reply, wait, continue | matches, saved entries |
| Temporal `summarizePersonalSourcesContext` and `distillPersonalSourcesContext` | +`workflow_finished` +`personal_sources_summary_finished` =`personal_sources_context_built` | Workflow • read, rebuild, wait for change, continue | summaries, retries |
| Temporal `processAttachment` | +`workflow_finished` +`attachment_processed` +`attachment_processing_failed` | Workflow • extract, verbatim or chunk summaries, finalize or fail | characters, chunks |
| Temporal `screenSourceWorkflow` | +`workflow_finished` +`source_screened` +`source_screening_failed` | Workflow • screen, save status or fail | kind, reason |
| Temporal `buildDashboardSnapshotsWorkflow` | +`workflow_finished` +`dashboard_snapshots_finished` | Workflow • list, build, summaries, share images, expire counts, rebuild or continue | subjects, changed, failed |
| Temporal `buildPlatformDashboardWorkflow` | +`workflow_finished` +`platform_dashboard_finished` | Workflow • build, summarize, rebuild or continue | window, jobs, failures |
| Temporal `closeAccountWorkflow` | +`workflow_finished` =`account_deleted` +`account_close_failed` | Workflow • Topic batches, purge, rebuild, delete, report | Topics, failures |
| Temporal `runInspectionWorkflow` | +`workflow_finished` +`inspection_started` +`inspection_stopped` +`inspection_succeeded` +`inspection_failed` | Workflow • pin, snapshot, context, map, checks, finder, recheck, compare, field notes, titles, ranks, recording, publish, email, rendering | section 6 measurements |
| scan-sweep • `*/15 * * * *` UTC | +`scheduled_job_finished` | Cron | started, skipped, failed |
| Sweep • leases, spend cutoffs, queue checks, undispatched Scans, Reaper, pending Sources, scheduled Scans, Personal sources recovery | +`sweep_stage_finished` | Stage | dispatched, reaped, recovered, skipped |
| Sweep • grant revocations, inventory refresh, resume, schedule Inspections and expire stored objects | +`sweep_stage_finished` +`inspection_requested` | Stage | started, unchanged, paused, expired |
| Sweep • viewer and daily counts, expired reel recordings, object deletions, Unchecked Images | +`sweep_stage_finished` | Stage | rows, retries, failures |
| Sweep • report reminders, notifications emails, Dashboard builds, daily spend check and Firecrawl credit check | +`sweep_stage_finished` | Stage | eligible, accepted, refused |
| reset-monthly-budgets • `5 0 * * *` UTC | +`scheduled_job_finished` | Cron | users reset, failures |
| Scheduled UI tests • `0 9 * * *` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Scheduled CodeQL • `17 6 * * 1` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Scheduled evals • `0 10 * * 1` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Release jobs • migrate, docs-sync, edge-purge, inspections-release | +`release_job_finished` | Stage | elapsed ms, outcome |
