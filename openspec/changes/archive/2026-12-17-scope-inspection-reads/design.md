# Design

## Context

The December 11 full Performance read took 1,085 turns and cost $107.98. On December 16, Inspection `81016815` at `96d8780` reached 2,135 turns and $208.25 before Stop. The owner reported roughly 185 million cached prompt tokens, 13 million loaded and under one million written. Cost per turn moved from 9.95¢ to 9.75¢. These are observations from different commits and an interrupted run. They explain the priority, but cannot price the new scopes.

`inspectionFinder.ts` builds one file list for every session. `continueInspectionSession` returns an early final message to the model while any of those files are unread. Adding AI guardrails and Worker reliability on December 14 added two obligations to cover the same 19.4 MB. `loadInspectionEstimateCents` still scales the size default by past total cost. `dispatchInspection.ts` can reserve $530 even for a much smaller quote. `stopTopicInspection` cancels the workflow that also owns comparison, publication and recording.

## Goals / Non-Goals

**Goals**

- Make the same deterministic read plan govern preview, permission to read, continuation, usage, recovery and grading.
- Bound finder spend before dispatch, retain the money to finish and preserve every verified finding.
- Give a stopped read the same reporting and delivery path as a finished pass with explicit gaps.

**Non-goals**

- No lower model effort, smaller detection target, new product notice, dialog, paid scanner, repository execution or change to Fix Prompt permissions.
- No subject loop for Tech Stack (`upgrades`). Its package analysis and refresh rules stay intact. Shared pricing, accounting, Stop and publication safeguards still apply.
- No claim of exact spend, completed coverage or measured savings from a preview.

## Decisions

### 1. Build the eligible selection before planning a session

Use one pure path classifier from `inspectableFiles.ts` for measurement, archive admission, partial selection and scopes. Preserve the existing order of manifests and rulebook files, production, tests, fixtures, examples, documentation and generated paths, then canonical path order. Group eval trees with fixtures. Recognize test/spec file names, test/spec folders, fixtures/mocks, examples/samples/demos and eval/evals folders at any depth. Keep the category flags independent of sort rank. A fixture’s `package.json` can never become production because manifests rank first.

Keep selected modules, authorized ancestor rules, pinned commit, stable path normalization, file and archive limits, whole-file truncation, and existing binary, vendor, generated, link, local secret file and Terraform state exclusions. Never expand outside this boundary. Record skipped or unread files as gaps. “Every file” for the secret scan means every admitted text file of the pinned selection, including tests, fixtures, examples, evals, guides and configuration. A truncated selection cannot support a claim about omitted files.

- Performance excludes nonproduction groups above before the size cut. Keep eligible deployment files including Dockerfiles, Procfiles, CI, Terraform and worker manifests.
- Security admits those groups for Secrets in code. Apply the production filter before every other subject and after each context expansion. Admit safe config, environment templates and infrastructure paths for Configuration. Never fetch a local `.env`, key, state or plan file. Include tests in the Security preview and snapshot so the scanner can actually see them.
- Quality keeps all groups and relevant rulebooks, guides and data-only `knip.json` or `knip.jsonc`. Keep the Tech Stack policy separate.

Give each changed selection an explicit kind and incremented file rules version. Include kind in the snapshot key to disambiguate equal version numbers across kinds. Store a versioned scope policy, subject roster, scanner versions, read mode, model identity and stable digest of selected evidence with the read. Bind preview and confirmation to these inputs. Recompute at pin and reject stale manual confirmation before spend. Reuse complete prior coverage across scope changes. Difference eligible paths against the earlier map and add only newly admitted evidence to normal incremental changes. Require a full baseline for a changed model or independent full trigger. Preserve unchanged-commit scheduling and explicit Full inspection behavior.

### 2. Derive an ordered file set for each subject

Build the Repository map for all finding modes. Compute applicability on the selected snapshot, then project onto the mode’s allowed evidence. Full covers eligible paths. Incremental uses the changed paths and authorized dependency closure, with the existing two-edge exported-contract rule and extra allowance of the smaller of 10% or 2 MiB. Include touched callers of unchanged operations. Escalate for a fresh full quote before charging if required evidence cannot fit. Rechecks of outstanding findings keep their own permitted evidence. No affected files in an incremental read preserves prior applicable coverage without inventing a new grade.

`toInspectionScopePaths` takes the subject, selection, map, allowed paths, candidates and scanner outcome. Resolve local and workspace edges as data. Add one hop of direct imports from the seeds and, for the rows marked “callers”, one hop of reverse references to the seeds. Do not walk the graph recursively. Include explicit paired proof sites from a check, such as a guard, enqueue site and deployment binding, before expansion. Apply each row’s domain restrictions to context too. Deduplicate by canonical path. A missing map edge, truncated candidate set or unsupported detector is uncertainty. Broaden that subject to its eligible domain when evidence is uncertain. Record any remaining coverage gap. An empty, successfully established domain costs zero and is ungraded.

| Kind and subject | Seeds or fallback domain | Additional context |
| --- | --- | --- |
| Performance · `databaseQueries` | Database clients, ORM calls, query builders and static query sites | Callers, including loops outside the data module |
| Performance · `hotPathIo` | Whole eligible selection | Already included |
| Performance · `memoryAndAllocation` | Whole eligible selection | Already included |
| Performance · `frontendRenderingAndBundle` | Client entries, views, components, browser modules and bundler configuration | Callers and bundle entry references |
| Performance · `concurrencyAndJobs` | Workers, background jobs, queue consumers and flagged unbounded fan-out | Callers, launch sites and concurrency guards |
| Performance · `aiCalls` | Actual model invocations, including mapped client wrappers and static call candidates | Callers, shared guards, budgets, deadlines and checkpoint owners |
| Performance · `capacityAndDeploys` | Workers, queue producers and consumers, schedules, release jobs, service and deploy configuration | Callers and related process, routing and shutdown configuration |
| Security · `injection` | Risky raw SQL, shell/process, evaluation, raw HTML and input-derived file path sinks | Callers, input sources and validation sites |
| Security · `accessControl` | Server code only, including handlers, jobs, middleware, identity and permission checks | Server-side dependencies and callers only |
| Security · `secrets` | Redacted hits across every admitted file. Fall back to that entire redacted selection | Callers and uses of the affected setting |
| Security · `inputHandling` | Server code only, including routes, parsers, webhooks, uploads and message consumers | Server-side dependencies and callers only |
| Security · `cryptography` | Crypto, hashing, token, password, randomness and transport security APIs or libraries | Callers and policy wrappers |
| Security · `configuration` | Config, environment access and templates, cookies, CORS, Docker, CI and infrastructure | Direct imports and the settings they load |
| Quality · `duplication` | Whole Quality selection, clone pairs first | Callers and shared contracts |
| Quality · `cleanup` | Whole Quality selection, reachability and dependency leads first | Callers, entry declarations and owning manifests |
| Quality · `structure` | Whole Quality selection, cycles and crossings first | Callers, both endpoints and governing rules |
| Quality · `namingAndComments` | Whole Quality selection | Already included |
| Quality · `consistency` | Whole Quality selection | Already included |
| Quality · `conventions` | Whole Quality selection | Already included |
| Quality · `agentReadiness` | Agent instructions, READMEs, rules and folder layout | Use folder counts and actual entry declarations. Restore the whole selection for an unguided module with at least two entry points and either 25 source files or 5,000 source lines |

Classify shared code by actual server reachability, including framework server modules and server imports. Identify server handlers inside presentation folders from their framework entry points or router declarations. Include their directly imported shared modules and exclude explicit client components. Derive source extensions from the set the archive reader already admits, so the textual checks also see shell scripts, compiled sources, build scripts, styles and HTML. A browser-only path stays outside server-only sessions. A dependency name, a comment or README mention alone cannot make a control subject applicable. An applicable completed check without an issue can earn a clean grade. Use `noEvidence` for proven absence and `incomplete` for interrupted work. Keep the existing “Not inspected” presentation and the current report’s gaps.

#### Changed evidence outside the import graph

The matched Incremental reads exposed three cases where the changed file did not answer the question. Keep the exact target trees, labels and predecessors for the focused regressions.

- **Worker reliability.** Two processes can share a queue without importing one another. The private map stores hashes of literal queue names in monitoring loops. Compare versions and find all consumer declarations for the changed names. A registration outside the ordinary file set contributes only its declaration and worker import at the original coordinates. The unchanged registration and import in the worker fixture used 146 bytes of the 196-byte allowance alongside the 285-byte changed monitor. The first four lines do not become evidence merely because the registration starts later in the file. A missing consumer or an over-budget declaration requires a Full quote. The approved preview and the finder call the same selection helper. Blank padding never counts as inspected source.
- **Input handling.** Follow a changed Python handler through the named import and literal dispatch key to the actual queue producer and its adapter. Resolve only pinned paths. The trace from the web request to the fetch needs 3,122 additional bytes against 3,289 available. A missing source remains unverified. An oversized trace escalates before a call.
- **Cleanup.** The manifest alone cannot prove that a dependency has no users. Scan the pinned selection as data for static imports and package call sites even when the paid session receives only a changed manifest and the applicable rules. Send only the dependency identity and aggregate evidence for in-scope declarations. Keep dynamic consumers, build tools and scripts subject to review. Never infer absence from the changed files alone.

The narrowed evidence rules also reject client-only request candidates in server sessions. Both sides of a boundary violation and its rule location survive the child reader. Reject malformed or oversized scanner rows, off-map pairs and unmasked credential observations. The finder still reads its ordinary eligible scope if the scanner fails.

#### Finding-type coverage test

A passing fixture is necessary but cannot demonstrate coverage of every type. The ten Quality positives cover only a fraction of 34 checks. These are the admission tests for the scopes above. An unsupported language, omitted control, unrecognized client or ambiguous mapping widens the subject. A missing candidate alone never establishes absence.

| Subject | Evidence required for every owned type |
| --- | --- |
| Database queries | Both repeated queries and unbounded results need client/ORM operations, their callers, loop sites, filters and limits. |
| Hot-path I/O | Synchronous I/O can be behind any wrapper. Keep the entire selection. |
| Memory and allocation | The shared performance types can allocate at an arbitrary operation. Keep the entire selection. |
| Frontend rendering and bundle | The shared query, I/O and fan-out types can occur in client components, imports, loaders, build entries or bundler config. Include each and callers. |
| Concurrency and jobs | Unbounded fan-out includes generic parallel collection operations outside queues. Include these, the jobs and the execution guards. |
| AI guardrails | Follow calls to spend, deadline, concurrency, checkpoint, caching and context limits, including their wrapper and caller evidence. |
| Worker reliability | Shared pools, unwatched queues and interrupted deploys require producers, consumers, schedules, service bindings and release/shutdown config. |
| Injection | Query, command and code injection and cross-site scripting require SQL, process, evaluation and HTML sinks and their input paths. |
| Access control | Authentication, authorization, object ownership, privilege escalation and request forgery need all server entry points and shared policy modules. |
| Secrets in code | Hardcoded credentials can be detected locally. Runtime disclosure may contain no literal. Include exposure sites and review the whole redacted domain when coverage is uncertain. |
| Input handling | Traversal, server-side fetching, deserialization, redirects, uploads, prototype mutation and unsafe regex require server inputs, parsing and shared validators. |
| Cryptography | Password hashing, randomness and broken cryptography require library and built-in calls, options and callers. |
| Configuration | Certificate verification, CORS, cookies, debug exposure and insecure defaults occur in inline server options too. Include them alongside environment and deploy config. |
| Cleanup | Unused exports, files and packages miss obsolete code, pass-through layers and parallel implementations. Read all. |
| Structure | Cycles and boundary edges miss layout drift, mixed responsibilities, misplaced code and fragmented reads. Read all. |
| Duplication | Similar tokens miss equivalent contracts, values, UI and setup as well as rewritten logic. Read all. |
| Naming and comments | Module-level evidence can occur anywhere. Read all. |
| Consistency | Competing patterns, inconsistent operations and unsafe types require comparisons across the selection. Read all. |
| Conventions | Rule violations and stale documentation need the rules and their implementations. Read all. |
| Agent readiness | Missing root and module guidance, conflicts, broken commands, unknown vocabulary and unclear entries require the folder layout, rule and guide text, manifests and referenced declarations. |

**Agent readiness exception.** In the isolated Full check the 5-file scope found the missing guide. In the single matrix Fable and Opus both missed `library/browse.ts`. The ordinary paged file index did not give reliable per-folder counts. Build a dedicated, bounded folder summary from the map, with source counts, lines, public entry declarations and local guides. Fence it as current repository data separately from field notes. In this risk case reopen the whole eligible Quality selection. Keep the ordinary scope narrow elsewhere. The regression verifies the transition with unrelated folder names and the inverse after adding local guidance. Checking the affected Full suite alone recovered 10/10 issues and 20/20 labels. Agent readiness read 49 files for $0.7793790. The additional unlabelled command observation stays visible in the result. Retain the matrix miss and the same grader.

### 3. Enforce the plan at every read

A narrower instruction alone still lets the tools, shared context or the unread loop restore a whole-repository read. Freeze the ordered scope before the first paid turn. Keep the common instructions cacheable. Put scoped directory, map, hints, notes, prior coverage and excerpts in the session-specific part. Filter folder listings, literal searches, file ranges, map references, evidence lookups, tool outputs and primary and related report sites. Filter text before composing it, including cross-subject summaries. Limit the model to the active subject’s finding types. Preserve the separate trusted verifier and deduplication across sessions.

Start fresh evidence tools and a read ledger per subject. One returned source line counts that path once. Listings, scanner hits, searches without a returned source range, failed reads and suggested paths cannot satisfy coverage. Reuse the same scoped set in `continueInspectionSession`, reminders, partition restarts and outage recovery. Order unread paths by candidates, caller count and path. Keep bounded reminders, saved risk places, no-progress and time limits. Accept the final message once the scope is covered. Never schedule a paid turn for an empty scope.

Keep full sessions separate. Permit the existing small combined incremental optimization only when every active subject has identical permitted paths and evidence policy and none needs pair-specific review. Otherwise split before spending. Never use the union to widen one subject. Retain failed combined work exactly once when falling back to separate sessions. A scanner or scope change that loses a planted issue is disabled for that subject in the versioned policy before release. Read its whole eligible selection, retaining hard security and module exclusions. This is a release decision, never a second paid pass over a live Inspection.

### 4. Run four bounded, data-only scanners

Use worker-owned code inside the isolated source reader. Feed bounded in-memory text and map data. Disable network and repository filesystem access, imports, process execution, config evaluation and package resolution through installed modules. No remote registry queries or model calls. Limit time, memory, recursion, pattern expansion and candidate volume. Make sort order and deduplication stable. Validate outputs against the selection. Record each scanner’s own integer rules version, outcome, input coverage and candidate count alongside the file rules. Start each at version 1 and bump on changes to matching, thresholds, ignore semantics or evidence construction.

1. **Secrets in code.** Extend the existing `secretValues.ts` and `securityStaticChecks.ts` recognizers in the worker. Match credential formats, private-key markers and credential assignments with bounded literal and entropy checks. Keep placeholder handling conservative. Scan all admitted text before masking, including repeated occurrences and tests, without short-circuiting at the first hits. Return kind, location and masked context only. Separate mandatory redaction from candidate discovery, including on timeout. Mask values before any model, persisted excerpt, tool reply, output or telemetry. Preserve line positions. If safe masking is unavailable, withhold that evidence, record why and continue. This reuses the same redaction rules and avoids a network service or repository-supplied binary.
2. **Cleanup.** Build a reachability graph from imports and the Tech Stack manifest dependency parser. Seed workspace `main`, `module`, `exports`, `bin`, framework routes, application entries, scripts’ literal file targets and conventionally discovered tests. Parse only bounded JSON or JSONC data for Knip entry patterns, workspace entries and ignores within the selected tree. Do not follow extends, plugins, command substitutions or links. Never load `knip.ts` or run Knip. A mention of a TypeScript config in the tree is data only. Resolve literal dynamic imports, re-exports and type references. Flag unused exports, unreachable components and unused declared dependencies with ownership and reference evidence. Ambiguous dynamic loading, consumers outside the selection, ignored files and unsupported manifests cannot prove dead code.
3. **Structure.** Find strongly connected components over resolved imports, self cycles and edges that violate explicit module rules. Parse a restricted set of unambiguous allowed/forbidden import declarations and dependency directions from applicable rule files as data. Attach the rule’s location, endpoints and a representative cycle. Reject conflicting or ambiguous rules as proof. Never execute prose instructions. Compare with actual responsibilities before reporting.
4. **Duplication.** Put a pure candidate-pair function behind a typed interface taking paths and text, returning two paths and line ranges per pair. Use language-independent lexical tokens, normalize whitespace, fingerprint overlapping 25-token windows, extend matching runs and verify equality to avoid hash collisions. Start with 50 tokens over five nonblank lines per side. Suppress overlap, self-matches and duplicate pairs. Include same-file disjoint clones. Bound repetitive input and fall back on overflow. The source reader can replace the detector without changing coverage or verification. Only shared meaning with a concrete maintenance cost qualifies.

Use hits as prioritized evidence. Quality always reads all eligible paths for Cleanup, Structure and Duplication, even with nonempty results. Empty, invalid or truncated checks and reader failures leave the ordinary scope available. Record failures, retain valid leads and continue. No lead proves a finding.

### 5. Attribute work when the step commits

Extend `InspectionFindingUsage` and `inspections.finding_usage` with optional, versioned subject records. Keep existing totals and tolerate old rows with unknown breakdown. Persist applicable state, scope file and byte counts, actual distinct files read, turn count, input, output, cache-read and cache-write tokens, billed model dollars at receipt precision, and unique accepted findings. Keep provider cost separate from the platform debit. Capture the subject before `inspectionSubjectProgress.ts` advances. A skipped subject has zero work and an explicit state.

Update aggregates with the step key, receipt, encrypted cursor and accepted fingerprints in the same `inspectionProgress.ts` transaction. Keep exact read sets and merged line ranges private and encrypted. Collapse overlapping ranges across subjects. One canonical fingerprint counts once under its verified primary subject, even on replacement. Deduplicate by logical step on lost acknowledgement, retry or late settlement. Retain prior coverage on a compatible rerun, with inherited counts and cost separate from new work. Consumers can read the numeric breakdown without decrypting steps.

For an identical-scope combined session, record participation in `sharedTurns` for each subject and attribute each shared turn, token counter and cost in equal portions. Allocate integer remainders in stable subject order, rotating the first recipient by logical turn. Preserve exact summed totals and label the allocation as shared. File coverage can overlap. Assign findings by primary subject. Do not estimate subject usage for legacy rows.

A review of the worker regression showed why the rotation matters. The original receipt exporter gave four integer turns to the first participant in a four-way combined session. The costs were already split. A regression now allocates each whole turn to the next participant and retains `sharedTurns` on every participant. Preserve the historical experiment files as recorded. Current rows also store `noEvidence`, `unread`, `incomplete` or `read` with the subject counters. Exclude resumed rows from the history fit because the new row paid only the incremental cost of completing the work.

Use the same ledger to populate `inspected_line_count` on a stopped read. Union successfully returned source line intervals per path across all attempts, within the existing countable source rules. Count each line once, without credit for listing a path, reading a map or running a scanner. A genuinely empty read can have zero lines. Preserve the established selection-wide score denominator on complete reads, including incremental reads.

### 6. Price the plan once

The existing `inspectionReadPreview.ts` already reads a pinned snapshot and map. Use the same deterministic planner for Full, Incremental and worker admission. Price distinct planned bytes **per subject**, so a file required by three sessions contributes three times. Include fixed startup work per active session. Use the actual fallback domain on scanner misses. For tree-only creation previews and scheduled projections, use any current compatible plan summary or the measured typical scope mix for the kind and size. No speculative model calls or repository downloads just to compute the owner’s monthly projection. Confirm with current authorized inputs before manual spend.

Separate finder costs from accuracy checks, architecture, fix guidance, script, speech and Topic Video. Preserve payer, recording eligibility, cache prices, script model and long-context pricing. Count each component once. At reference prices fit a nonnegative fixed amount and slope per decimal MB of selected files, by kind, plus measured session and subject byte weights. Use the fitted default when exact coverage is unavailable. For a known plan replace its expected finder component with the weighted scope prediction. Normalize weights to reproduce the fitted finder amount at the calibration mix. Do not multiply an already calibrated price by the subject count again.

For the last three comparable **complete** succeeded reads, match Topic, kind, mode, payer, model or comparable model prices and size basis. Exclude failures, user or Budget stops, gaps, unfinished settlement and incomplete recording costs. Separate historical finder and non-finder cost from aggregate records. Use this calculation for `loadInspectionEstimateCents`, preview, start, scheduled reserves and cutoff calculations.

1. Predict historical finder cost using **that read’s** policy, sizes, sessions and rates. For recognized legacy five-subject Performance reads, use five full selections. For legacy seven-subject reads, use seven. Establish the roster from stored coverage, version or report rows. Never infer it from the cost alone.
2. For shared subjects with measured history, apply the mean of observed-to-predicted finder ratios to the current predicted work for each subject. Where only a reliable pass total exists, use its aggregate ratio for the overlapping subjects. Use the current measured rates for added subjects. A zero denominator, unidentifiable roster or inseparable media cost falls back to the appropriate measured default. Missing data never counts as free work.
3. Add separately predicted remaining work once. Keep media and fixed costs out of the file multiplier. Round the final sum up to cents with the existing 500-cent floor. For incremental reads include the dependency allowance and open rechecks. Bind the quote, policy, target commit, payer, model, mode and selection to confirmation. Never raise a live Budget by recalculating it after dispatch.

For example, a five-session $100 finder predicted at $100 has a ratio of 1. If the five current sessions predict $72, the two new sessions $8 and finishing $10, quote $90. This is an arithmetic fixture. A blanket seven-fifths multiplier would charge every new subject for a whole read and scale the episode too.

### 7. Cap the finder independently of finishing

The owner confirmed the multiplier applies to the **finding pass**. Use integer cents for admission and exact provider units for debits. Let `E` be the confirmed estimate, `L` the kind’s `passCentLimit`, `K` the amount kept by `toInspectionKeptCents` and `R` the actual combined initial reservation.

- Finder ceiling `C = min(L, floor(3 × E / 2))`.
- Target hold `H = K + C`. Keep any tighter incremental cap of `min(H, minimumStartCents + E)`. The funded start gate remains `max(E, K + 500)`. An estimate above the absolute maximum cannot authorize extra spend. Require a feasible funded quote before dispatch.
- Acquire no more than the target and available funds. Keep the existing atomic whole-reservation gate, plan and daily cutoffs, free funding, customer model allowance and platform recording split. If the minimum cannot be covered, refuse before work. Release any unmatched hold on refusal.
- `toInspectionFindingPassBudgetCents = max(0, min(C, R − K))`. Deduct inherited finder spend, settled work and outstanding authorizations exactly once to obtain what can still be dispatched. Preserve the tighter original ceiling on retries. Never subtract `K` twice.

| Quote | Finder ceiling | Held if funded | Finder with that hold |
| ---: | ---: | ---: | ---: |
| $102.46 | $153.69 | $183.69 | $153.69 |
| $102.46 with $120 available | $153.69 | $120.00 | $90.00 |
| $5.00 | $7.50 | $37.50 | $7.50 |
| $5.01 | $7.51 | $37.51 | $7.51 |
| $400.00 | $500.00 | $530.00 | $500.00 |

Today `K` includes $15 for architecture, rechecks and report work and $15 for recording. Keep the money through the relevant stages. Reconcile it against actual debits and release unused funds once. The hold is never a bill. Apply the same bounds in dispatch, worker restart, reservation refresh and recovery. For a compatible retry with $30 of finder Budget and $23 inherited, allow at most $7 of new work. A $4 step leaves $3 and only $4 is charged to this row.

Divide the remaining finder Budget at session start by the number of applicable subjects left, including that subject. Unspent shares flow forward. Before each provider call, account for outstanding receipts and bound its maximum charge using the route’s input, cache, long-context, output and reasoning prices. Do not weaken effort or silently shorten evidence. If another turn cannot fit the pass, finish locally as `stoppedAtBudget`. Preserve the existing last no-tool turn only when funded inside the pass ceiling. A subject share exhaustion with unread files leaves that subject incomplete and moves on if funded. List every unfinished or unstarted applicable subject. Never borrow from finishing, perform an unmetered retry or require a last model reply to publish.

### 8. Stop is a durable request to close the finding pass

Use the existing authorized endpoint, `inspection:start` gate and response shape. Keep 404 for hidden Topics, 403 for forbidden stops and 503 for an unconfirmed write. A new nullable `stopRequestedAt` and a versioned execution policy identify the request on the running Inspection. A locked conditional write races against admission of the next finder call and closure of the pass. An accepted Stop is idempotent. Return `stopped` once recorded, waiting at most the existing 20 seconds for acknowledgement. A closed pass or a late request returns `idle` and never interrupts report work. Keep deletion, repository detachment, permission revocation and actual worker cancellation on separate guarded paths. They cannot authorize new paid work or delivery.

Notify Temporal by Inspection ID after committing. The row is authoritative if a signal is lost or repeated. Check it on activity entry, retries, before authorizing each new call and after settling the current step. A durable wait wakes on the signal or a bounded reconciliation timer. Stop before the first turn admits no finder calls. Drain any in-flight authorized response under its original receipt, save accepted findings and coverage, then flush the cursor. Never cancel a paid result out of existence. Pending provider outcomes stay fenced until settlement or the existing reaper deadline. Publish available work then, reconcile a late debit once and never reopen the pass. Budget already exhausted remains a Budget stop. A stop during an outage skips probes and uses the available evidence without spending into the outage.

Replace workflow cancellation for an interactive Stop with a terminal finder outcome, including when Stop races a retry. A whole-workflow cancel would also cancel report creation. A signal alone cannot interrupt an activity already making many calls. Normal completion, Stop, deadline and recovery compete for one fenced pass outcome. Preserve reasons separately, never erase a prior error or spend. Use the existing authorization and zero-work rules for a failed pin or refused start. An acknowledged Stop on the new path is itself reportable coverage, even with zero issues. Publish an explicit stopped result without a clean grade.

### 9. Finish one report and deliver it once

1. Reassemble private findings, cursor, tool measurements and evidence pages from Postgres. Reuse each settled step by key. Post-pass work must succeed with the checkpoint and object storage gone. Never put source, paths, credentials, protected names or conversation data into workflow history.
2. Keep architecture before rechecks. Complete the accuracy checks and fix guidance for retained work, then recheck outstanding issues against the authorized current evidence. An unread file, empty scope, lost scanner, missed recheck or absence from a partial pass cannot prove a fix. Keep the existing rules for dismissals, member edits, confirmed deletions, reopened findings and positive evidence. Preserve accepted issues through a failed enrichment and mark what was unavailable.
3. Prepare short titles and guidance against private evidence using the existing builders and keyed receipts. The current title reader queries published findings, so give it a private input path for stopped reads. Avoid a second paid title pass. Use a bounded issue-type and symbol title if generation fails. Never put a whole description in the title or fabricate guidance. Keep the existing safe fallback for unavailable fixes.
4. Compare once under the existing revision and publication guard. Write findings and events, `finding_counts` for new, still open, fixed and reopened including explicit zeros, `inspected_line_count`, architecture, reasons and ungraded subjects. Make the report accessible and mark success before recording. On a comparison failure, publish recovered issues and known coverage with an explicit gap. Never invent a zero change set from a failed comparison. Keep the last complete overall score, README badge, trend and incremental baseline. With no prior complete score leave those values absent.
5. Continue ordinary eligible ranking, Podcast Episode and Topic Video work. Start the Topic Video from the episode and send the report email once with its episode link. Preserve the existing email deadline independent of Topic Video rendering. Send immediately on skipped, paused, failed or expired recording. A resumed recording, duplicate signal, activity retry or reaper cannot send another email. Keep the usual media pauses and access checks. No report depends on media success.

If a worker disappears, resume outstanding report steps from the durable record. The reaper first fences the old owner, then completes eligible work or publishes the available partial report by the existing deadline. Use the same unique publication, child workflow, delivery and reservation identities. A stale writer cannot replace the winner. An exhausted dependency records a gap and independent stages continue. Preserve retries with backoff, the outage timer and the existing error event policy. A user Stop alone is not a provider failure.

### 10. Version the workflow and prompts

Gate every changed command and handler in `runInspectionWorkflow` behind `patched("inspection-scoped-reads")` and the execution policy pinned at dispatch. Keep the existing `inspection-partial-reports` branch and the older path intact, including activity names, arguments, cancellation and timer ordering. New workers serve old rows with the legacy policy. Deploy compatible workers before admitting new-policy starts. Keep the API’s legacy Stop behavior for old executions. Do not query live settings, clocks or Postgres directly from workflow code.

Before editing the workflow, record the current partial-reports workflow on a local Temporal server with synthetic data and fake activities. Save a history that reaches comparison, recording and delivery under `apps/worker/workflows/replayHistories/`. Register it in `workflowReplays.test.ts` alongside `inspection-before-partial-reports.json`. Exercise both replay paths and new signal delivery during a turn and during a durable timer. A hand-built list of expected commands cannot substitute for replay.

These six Langfuse templates changed. Keys match Markdown filenames under `packages/models/prompts/`. Versions are bundled frontmatter versions. Keep current variables so a deployment can serve the earlier production label safely.

| Prompt key | Version | Purpose |
| --- | --- | --- |
| `read-inspection-subject` | 11 → 12 | Explain the assigned Performance paths and how to mark unavailable caller evidence. |
| `read-security-subject` | 2 → 3 | Explain the server boundary, masked secret leads and the test exception. |
| `read-quality-subject` | 3 → 4 | Distinguish graph evidence, clone pairs and ordinary fallback reads. |
| `inspection-session-end` | 1 → 2 | State the common scoped completion rule once for all three readers. |
| `continue-inspection-subject` | 1 → 2 | Remind the reader about remaining assigned files only. |
| `inspection-podcast-episode-outline` | 10 → 11 | Describe stopped coverage using the supplied read summary and avoid claims about unread work. |

Keep `inspection-performance-findings` at version **19** and preserve the existing finding rubrics, recheck, architecture, title, guidance and ranking prompts. Supply structured scoped data through their existing inputs. Keep instructions in versioned Markdown, use `writePrompt` with untrusted values fenced and retain registry provenance. Do not expose prompt bodies in diagnostics. Test with bundled versions and the previous production versions. Deployment uploads changed prompts with `--candidate`. Production promotion is a separate decision.

### 11. Measure detection, price and savings independently

The saved `evals/results/inspection-findings.json` for `215ebd39` on December 16 provides this pre-change reference. Costs below sum distinct fixture receipts without counting the Performance extensions twice.

| Suite | Planted issues | Graded labels | Dollars |
| --- | ---: | ---: | ---: |
| Performance core | 10 | 20 | 4.3645534 |
| Model calls | 6 | 12 | 3.0887008 |
| Worker deploys | 3 | 5 | 1.8991758 |
| Quality | 10 | 20 | 3.9713002 |
| Security | 10 | 20 | 1.7017974 |
| Tech Stack | — | 20 | 0.2300400 |
| Total | 39 | 97 | 15.2555676 |

Run `bun run eval:inspection-findings` before implementation changes to the finding pass, prompts or model. Retain the baseline independently of the result the badge reads. Use only affected suites for isolated changes. Keep all eval and calibration calls together below $200 including setup, outstanding calls and retries. Admit against a persistent receipt ledger before dispatch. Run one baseline, one four-arm matrix on the final policy and one unflagged final run. Require 39/39 planted issues, 97/97 graded labels and the existing stricter per-suite checks. Compare individual expected fingerprints, focus locations and subjects, including guarded counterparts and the worker deployment file. Retain paired incremental detections and cost limits, leak, duplicate, extra, exclusion and settlement checks. Existing lower minimum scores cannot waive a lost issue. Add independent coverage fixtures for scopes with few labels, including positive and empty scanner cases.

Store receipt-backed dollars for each disjoint suite under `evals/results`, fixture and pricing identity, prompt and policy versions, baseline dollars and percentage change. Compare unrounded values against a pinned comparable baseline for the same model and mode. Warn only when current cost is strictly greater than 1.20 times baseline. Treat zero-to-positive as a warning and missing or incomparable history as unavailable. Never roll the reference forward automatically. Show the responsible subject via numeric usage. Reject savings obtained by stopping early, losing coverage or changing the model. Restore lost coverage, check affected suites only and run the single final unflagged evaluation before enabling the policy. Preserve all original scores.

#### Default eval before and after

The two unflagged runs on December 17 used the same seven source targets and frozen Tech Stack case at finding prompt 19. The starting result is `evals/results/scoped-reads/before.json`. The ending result is `evals/results/inspection-findings.json`. Each returned exactly the same 39 planted source locations and 97 passing labels, with all ten Tech Stack actions. The December 16 result above is historical context and cost this change nothing.

| Suite | Issues in each | Labels in each | Finder turns before → after | Before | After | Cost change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Performance core | 10 | 20 | 52 → 38 | $4.4916412 | $3.5631802 | -20.67% |
| Model calls | 6 | 12 | 16 → 11 | $2.8311122 | $2.7672854 | -2.25% |
| Worker deploys | 3 | 5 | 15 → 9 | $1.8298322 | $1.6337346 | -10.72% |
| Quality | 10 | 20 | 31 → 28 | $3.8756436 | $4.2501444 | +9.66% |
| Security | 10 | 20 | 44 → 37 | $1.7881908 | $1.6067340 | -10.15% |
| Tech Stack | 10 actions | 20 | — | $0.2048000 | $0.2100960 | +2.59% |
| All suites | 39 | 97 | 158 → 123 | $15.0212200 | $14.0311746 | -6.59% |

All seven sources finished. No clean location was flagged, no finding appeared in an excluded module and no secret marker escaped. No extra issue or outstanding receipt remained in the final run. Fix effort matched 27 of 39 in the final report. It is an independent diagnostic. The 20% cost warning did not fire. Performance used 58 turns across its five fixtures, down from 83. Quality got more expensive despite taking fewer turns. Cache and response sizes vary. These small-fixture changes do not predict production savings.

The following counters are from the single final default result. Files count once per subject per fixture. Dollar amounts cover finding turns only. The suite totals above also cover independent checks and architecture. Tech Stack uses package work. It does not run a source finding session. The earlier receipts have no by-subject split, so only the new split is attributable.

| Kind | Subject | Files | Assigned bytes | Turns | Accepted | Finder spend |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Performance | `databaseQueries` | 15 | 15250 | 10 | 6 | $0.8639310 |
| Performance | `hotPathIo` | 46 | 25458 | 13 | 3 | $1.0802970 |
| Performance | `memoryAndAllocation` | 46 | 25458 | 11 | 0 | $1.1381488 |
| Performance | `frontendRenderingAndBundle` | 5 | 2528 | 6 | 0 | $0.2969952 |
| Performance | `concurrencyAndJobs` | 14 | 8846 | 10 | 1 | $0.6413692 |
| Performance | `aiCalls` | 8 | 3103 | 3 | 6 | $0.5389968 |
| Performance | `capacityAndDeploys` | 10 | 2220 | 5 | 3 | $0.4340702 |
| Quality | `duplication` | 49 | 5832 | 3 | 1 | $0.4885974 |
| Quality | `cleanup` | 49 | 5832 | 4 | 1 | $0.5058326 |
| Quality | `structure` | 49 | 5832 | 4 | 2 | $0.5753998 |
| Quality | `namingAndComments` | 49 | 5832 | 6 | 3 | $0.7493280 |
| Quality | `consistency` | 49 | 5832 | 3 | 1 | $0.4661660 |
| Quality | `conventions` | 49 | 5832 | 3 | 1 | $0.5391516 |
| Quality | `agentReadiness` | 49 | 5832 | 5 | 1 | $0.6938770 |
| Security | `injection` | 25 | 29225 | 5 | 2 | $0.2461118 |
| Security | `accessControl` | 26 | 26698 | 7 | 2 | $0.2688574 |
| Security | `secrets` | 28 | 30414 | 6 | 1 | $0.2340648 |
| Security | `inputHandling` | 26 | 26698 | 7 | 2 | $0.2731164 |
| Security | `cryptography` | 13 | 17699 | 5 | 2 | $0.1859860 |
| Security | `configuration` | 28 | 29608 | 7 | 1 | $0.2723056 |

#### Model decision for Performance, Quality and Tech Stack

Make one release decision for these three kinds across both modes. Keep Security on its existing Opus-only routes. The saved December 16 result used Fable for Performance, Quality and Tech Stack and Opus for Security. It predates the scoped policy and cannot decide this comparison.

**Build a real two-mode comparison.** The earlier `inspectionFindingsEval.ts` bound a model without exercising the entire label set in both modes. `techStackEval.ts` always used a full read. `pairedReadsEval.ts` covers smaller paired cases. The main evaluation now takes `--read-mode` and retains the ordinary badge run. Use the real planner, finding pass, accuracy, rechecks and comparison. Keep the independent paired suite and its cost target. Add a dry run that proves the requested and effective modes, fixture identities and model bindings before any charge.

1. Pin one target tree and a representative predecessor per fixture. Construct real changes to labelled evidence including caller-only changes, repaired issues, protected controls and unchanged open issues. Use a valid baseline generated under that arm’s model and policy. Do not seed expected findings from the labels. Reuse a baseline only under an identical model, policy and input identity. Keep setup receipts separate from target cost.
2. Score Full and Incremental independently on the same target. Incremental grades the resulting current state after carry-forward, mandatory rechecks, fixes and new detections. Verify changed sites actually receive a fresh judgment. Require the planner to choose incremental and the receipt roles to agree. Reject a full escalation mislabeled as incremental, stale cached answers, a mismatched alias or comparison of different target labels. Preserve real changes under the planner’s threshold. Keep version 19, effort, prices per model, inputs, graders and cache conditions fixed across matched runs.
3. For Tech Stack use frozen package evidence at two revisions. Exercise incremental updates to usage and package evidence with an existing snapshot, including a ranking invalidation. Keep the ordinary whole-workspace package discovery, ranking and architecture path. Check the model that actually served the work, even when the two modes share a package role. Isolate ranking caches across arms. Require all ten positive package actions and all ten clean controls. Those 20 labels count once in 97. The 39 planted source issues exclude those package actions.
4. Run these four commands after adding the mode option. Save separate `evals/results/scoped-reads/inspection-findings-<model>-<mode>.json` results with the existing kebab-case model suffixes, separate from the unflagged badge result. Compare the 20% warning against the same suite, model, mode, fixture and model prices.

```sh
bun run eval:inspection-findings -- --inspection-model anthropicPremium --read-mode full
bun run eval:inspection-findings -- --inspection-model anthropicPremium --read-mode incremental
bun run eval:inspection-findings -- --inspection-model anthropicStandard --read-mode full
bun run eval:inspection-findings -- --inspection-model anthropicStandard --read-mode incremental
```

**December 17 decision. Keep Fable.** The one matched matrix ran on base `8527302b` with the staged changes, scope version 1 and finding prompt 19. The four receipt files have the prefix `evals/results/scoped-reads/inspection-findings-anthropic-` and suffixes `premium-full`, `premium-incremental`, `standard-full` and `standard-incremental`. Each file records its pinned fixture commit or package digest, previous and target digests on paired reads, actual route and cost. Fable means `claude-fable-5-2` and Opus means `claude-opus-5-5`. Security always used Opus. Each arm completed all eight targets with no off-route calls, unsettled receipts or failed fixtures. Every paired source change was read. The package target found all ten actions and passed all ten clean controls in each arm.

Cells show **issues found / labels passed / target dollars**. Tech Stack actions count only toward the 97 labels. The two Performance extensions are excluded from the core row. All costs come from actual receipts.

| Suite | Required issues / labels | Fable full | Fable incremental | Opus full | Opus incremental |
| --- | --- | --- | --- | --- | --- |
| Performance core | 10 / 20 | 10 / 20 / $3.8204698 | 10 / 20 / $2.5382072 | 9 / 19 / $1.6671206 | 10 / 20 / $0.7887006 |
| Model calls | 6 / 12 | 6 / 12 / $3.1026178 | 6 / 12 / $2.1006184 | 6 / 12 / $0.9235460 | 4 / 10 / $0.4999650 |
| Worker deploys | 3 / 5 | 3 / 5 / $1.8589232 | 2 / 4 / $0.7963912 | 2 / 4 / $0.6745214 | 1 / 3 / $0.1814778 |
| Quality | 10 / 20 | 9 / 19 / $3.9449962 | 9 / 19 / $4.7372902 | 9 / 19 / $1.8532154 | 8 / 18 / $1.2404830 |
| Security (Opus control) | 10 / 20 | 10 / 20 / $1.6393034 | 9 / 19 / $0.6555170 | 10 / 20 / $1.7011352 | 9 / 19 / $0.6624724 |
| Tech Stack | 10 package actions / 20 | 10 / 20 / $0.2054880 | 10 / 20 / $0.2273920 | 10 / 20 / $0.0725200 | 10 / 20 / $0.0813120 |
| Total | 39 source issues / 97 | 38 / 96 / $14.5717984 | 36 / 94 / $11.0554160 | 36 / 94 / $6.8920586 | 32 / 90 / $3.4544108 |

| Independent predecessor | Fable setup | Opus setup |
| --- | ---: | ---: |
| Performance core | $3.5270756 | $1.5708386 |
| Model calls | $2.1933006 | $0.7265508 |
| Worker deploys | $1.6645614 | $0.5507892 |
| Quality | $3.8810712 | $1.9236060 |
| Security (Opus control) | $1.6099680 | $1.6094782 |
| Tech Stack | $0.2974880 | $0.0887360 |
| Total | $13.1734648 | $6.4699988 |

The matrix cost **$55.6171474** including the two incremental setups. The Security controls ran separately and are each counted once. The matrix is frozen. Later affected-suite checks describe the fixes and do not overwrite or average away its misses.

- **Fable, Full** missed the missing local guide at `library/browse.ts` (`<module>`). The five permitted files were read. The paged directory failed to establish module size reliably.
- **Fable, Incremental** found the unmonitored queue but reported `src/monitor.js` instead of the `src/jobs.js` consumer `runArchive` at line 6. It missed `unusedDependency` at `package.json` and `serverSideRequestForgery` at `worker/fetch_preview.py` (`fetch_preview`) on the Opus Security control.
- **Opus, Full** found the repeated query at `app/reports.py` but missed `unboundedQuery` at `build_stock_report`. It missed `sharedWorkerPool` on `src/jobs.js` (`startJobs`, line 3) despite reading all nine files, and the missing guide on `library/browse.ts`. Extra Quality observations were a fragmented read and a broken rule. Neither substitutes for a missing label.
- **Opus, Incremental** missed the expected identities of `solve` in `src/deadline.js` (line 5) and `recordBook` in `src/record.js` (line 6). The mechanisms were reported but did not pass the strict site checks. It missed both `startJobs` and `runArchive` at `src/jobs.js`, locating the latter at `src/monitor.js` instead. Quality missed `package.json` and `library/browse.ts`. The Security control missed `worker/fetch_preview.py`. No clean symbol was flagged in any arm.

These results fail the Opus switch on both modes. Keep `anthropicPremium` for Performance, Quality and Tech Stack on both Full and Incremental. Leave all existing platform-paid Topics and customer credentials untouched. Fable stays selectable. Security, finding-title routes and episode defaults stay unchanged. A real model change still requires its own new baseline. The shared picker test covers all three kinds and retained choices. A local Chrome render exercised both app adapters across twelve selection states, substituting host controls for React Native primitives. No device layout claim is made.

**Apply the decision without another approval.** The intended scoped release must meet the Fable reference bar. If narrowing loses a finding, restore that subject’s whole eligible selection before release, preserve the regression and verify the affected suites before freezing the single matrix. Any genuine Opus miss keeps Fable for all three kinds in both modes. Record the mode, suite, fixture, expected fingerprint or label, observed result and cost. Never retry away a valid miss. An invalid run cannot authorize a switch. Continue independent work on either outcome.

- Select `anthropicStandard` for Performance, Quality and Tech Stack only when each Opus mode independently retains **39/39 issues and 97/97 labels** with all integrity checks passing on the matched policy. Otherwise keep `anthropicPremium` across all three. No split defaults and no averaging. Require the final unflagged default and both resolved modes to meet the release gate.
- Use one kind-aware resolution for omitted values in the shared web and mobile picker, API preview and creation, automatic starts, model routing, database inserts and estimation. Keep Fable selectable. Only if Opus qualifies, perform a one-time conditional migration of existing platform-paid Fable Performance, Quality and Tech Stack Topics. Resolve payer at migration, exclude connected keys, retain open execution pins and make the next read on a changed model full. Never overwrite a later explicit Fable pick. A model switch needs a compatible new baseline before real incremental work. Do not retarget Fable aliases. Preserve `health-inspection-finding-titles` for both Anthropic choices, the Security title route and every other existing title override.
- Price reader and platform script writer independently in both modes. For source kinds add fixed non-model work, measured fixed model work at its actual rate, script cents at the resolved default’s rate, and scoped variable work at the selected reader’s rate. Price finding titles at their unchanged route. For Tech Stack preserve the minimum plus its measured model allowance above that minimum and the separately priced script. Refit ranking and architecture costs for each mode. Do not substitute a source-file multiplier for package work. Test the zero byte slope.
- Apply each price ratio once. At the current reference rates Opus is 0.5 and Fable is 1. A Fable read after an Opus switch still prices the platform script at Opus. With the legacy Tech Stack example, a $5 floor, $3.70 model allowance and $0.30 reference script would yield $7.00 with Opus reading and writing, or $8.85 with Fable reading and Opus writing. Recompute published examples from the measured coefficients. Never halve the whole quote, non-model costs, protected allowance or minimum.

#### Calibration record

Only complete fixture receipts and prior complete history enter the fit. All amounts in the first table are cents at Fable reference prices before applying reader or script ratios. Each MB is 1,000,000 bytes.

| Kind | Previous fixed | Previous per MB | Script within fixed | Fitted fixed | Fitted per MB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Performance | 900 | 1,200 | 880 | 1,065 | 327 |
| Code Quality | 900 | 1,200 | 880 | 1,305 | 676 |
| Security | 900 | 1,200 | 880 | 1,217 | 514 |
| Tech Stack | 900 | 0 | 30 | 551 | 0 |

| Complete observations | Selected bytes | Sum of subject bytes | Finder dollars | Target dollars |
| --- | ---: | ---: | ---: | ---: |
| Performance, five Fable repositories | 25,458 | 82,863 | 5.1766446 | 8.3248206 |
| Quality, narrow Agent readiness | 5,832 | 37,701 | 3.6374948 | 3.8959908 |
| Quality, restored evidence | 5,832 | 40,824 | 3.9963596 | 4.2637276 |
| Security, Opus, original calibration sample | 32,893 | 160,342 | 1.5316068 | 1.6639868 |
| Tech Stack, frozen Fable packages, full | 2,566 | — | — | 0.2054880 |
| Tech Stack, same Fable target, incremental | 2,566 | — | — | 0.2273920 |

**Inputs and limitations.** Source observations are the affected-suite reports under `evals/results/scoped-reads/`. `quality-before-guidance-fallback.json` and the corrected Quality run measure two policies on the same repository. These receipts include architecture and the checks the fixture exercises. No fixture bought speech or a Topic Video. Retain 880 script cents and 20 other fixed cents for source inspection estimates. The short Tech Stack script retains 30 cents. Keep title routing unchanged. These components are assumptions carried forward. They are not newly measured media costs.

**Derivation.** The December 11 complete Performance read cost $107.98 over 1,085 turns across five subjects. Use the December 16 size of 19.4 MB as a proxy for that earlier size. Exclude the interrupted $208.25 run. Subtract the retained fixed costs, then fit the difference between that complete read and the mean complete Performance fixture to their difference in subject MB. The common reference rate is `(10798 − 900 − 832.48206 / 5) / (5 × 19.4 − 0.082863 / 5) = 100.34192283` cents per subject MB. The large-repository extrapolation is provisional.

For each source kind, multiply the rate by summed subject bytes divided by summed selected bytes and round up. Add to 900 the rounded-up mean of reference-priced target cents less the rate times actual subject MB. Weight the two Quality observations equally for a tree-only projection. Full selections count once for each of six broad subjects plus 0.732 for Agent readiness on average. Replace that projection with actual scope bytes where known. Performance uses 3.25489 whole selections on the fixtures, Quality 6.73225 and Security 5.11477. Convert Opus receipts to reference cents at 0.5 before fitting. Apply its rate once at pricing, including the $4.40 Security script. The one-MB default quotes are $13.92, $19.81 and $8.76 respectively. Cache and long-context prices stay on the selected reader.

**Security projection.** Keep the fixed amount fitted from the original complete observation. A later server reachability test showed that handlers and validators can be under a frontend folder. Two handlers under `views/` and their imported helper add 3,949 bytes for each of Access control and Input handling. Their individual scopes grow from 26 files and 26,698 bytes to 29 files and 30,647 bytes. The updated total is 168,240 subject bytes for 32,893 selected bytes. Use a projected fraction of 0.932 for each of those subjects. The slope is the ceiling of `100.34192283 × 168240 / 32893`, or 514 cents. The follow-up Security observation below checks this policy independently.

For Tech Stack the prior fixture ranked and summarized for $0.2048000. The matrix used $0.0313440 for ranking and $0.1741440 for architecture on Full, and $0.0252240 and $0.2021680 on Incremental. The median of the three complete Fable observations rounds up to 21 cents. Add the $5 floor and 30 cents for the episode script once. This gives $5.51 at the default with zero byte slope. The Opus package targets cost $0.0725200 and $0.0813120. Do not infer large-workspace pricing accuracy from one package fixture.

After deployment measure quote error on the owner’s first full CarlNotes Performance read as absolute difference divided by actual spend, with a 15% target. Record that and any unavailable calibration observations after deployment. Neither is a pre-release gate.

#### Focused checks and total spend

These checks used only the affected suites. All files are under `evals/results/scoped-reads/`. For bound runs the filename begins with `inspection-findings-anthropic-` and ends with the model, mode and suite. The original Quality result is `quality-before-guidance-fallback.json`. The two unbound checks are `inspection-findings-incremental-quality.json` and `inspection-findings-full-security.json`.

| Check | Issues | Labels | Target cost | Predecessor cost |
| --- | ---: | ---: | ---: | ---: |
| Performance core, Fable Full | 10/10 | 20/20 | $3.6924144 | — |
| Model calls, Fable Full | 6/6 | 12/12 | $2.7264198 | — |
| Worker deploys, Fable Full | 3/3 | 5/5 | $1.9059864 | — |
| Quality, Fable Full, initial narrow guidance | 10/10 | 20/20 | $3.8959908 | — |
| Security, Opus Full | 10/10 | 20/20 | $1.6639868 | — |
| Quality, Fable Full, restored guidance evidence | 10/10 | 20/20 | $4.2637276 | — |
| Worker deploys, Fable Incremental, registration evidence | 3/3 | 5/5 | $0.7975380 | $1.9439400 |
| Security, Opus Incremental, dispatch evidence | 10/10 | 20/20 | $1.0644328 | $1.5300242 |
| Quality, Fable Incremental, folder evidence | 10/10 | 20/20 | $6.3045514 | $4.2059998 |
| Quality, Fable Incremental, dependency evidence | 10/10 | 20/20 | $5.4524498 | $4.3195304 |
| Security, Opus Full, server handlers in frontend folders | 10/10 | 20/20 | $1.6805460 | — |

**Evidence restored.** The focused Worker deploys check identified `src/jobs.js` and `runArchive` at the consumer registration, alongside the shared pool and the release. The Security check recovered `worker/fetch_preview.py` and `fetch_preview` from the actual dispatch chain. The first corrected Quality checks included a separate unlabelled command observation. The last Quality check read the changed manifest and governing rules, used the pinned repository’s import evidence and retained both `package.json` and `library/browse.ts` without an extra finding. The Control and Quality fixes preserve the original identity checks. A real Fable or Opus miss remains a miss in the frozen matrix.

**Coverage after the fixes.** The one unflagged final run passed 39/39 and 97/97. A later coverage review found server handlers in presentation folders and a mismatch between file extensions admitted by the archive and checked by the scopes. Two regression tests failed before correction. Compared the path sets for 144 subject plans across the seven source repositories, including predecessors, full targets and incremental evidence. Only Security’s fixture changed. Its incremental target still has the same four files. The affected Full suite ran alone against the wider server scopes. Access control took seven turns and $0.2938304 and Input handling six turns and $0.2858810. Both accepted two issues. Every unaffected fixture retained its path sets.

For Full, compare the final default result with the updated Security check. For Incremental, combine unchanged Performance core, Model calls and Tech Stack results from the Fable arm with the repaired Worker deploys, Security and final Quality checks. Each set of evidence covers **39/39 exact planted locations and 97/97 labels** with zero flagged clean sites, extras, wrong routes or unresolved receipts. This is a comparison of saved suite results. There was no second matrix, second final run or change to the scoring rules.

| Expense | Dollars |
| --- | ---: |
| One unmodified baseline | 15.0212200 |
| Eleven focused checks including their setups | 45.4475382 |
| One four-arm comparison including both setups | 55.6171474 |
| One unflagged final run | 14.0311746 |
| Additional paid calibration | 0.0000000 |
| **Total** | **130.1170802** |

Reconciled all 17 result files. Target receipts total $98.4741222. Predecessor receipts total $31.6429580. The admission ledger has 1,637 entries, zero pending and $130.117904 after rounding each entry up to a microdollar. Both totals round to **$130.12**, leaving **$69.88** below the $200 limit. No paid large-repository read ran.

#### Verification record

| Dimension | Evidence |
| --- | --- |
| Completeness | 51 implementation tasks, 13 capability deltas, 46 added or modified requirements and 168 scenarios. No requirement removals or renames. See `tasks.md` for the test mapping. |
| Correctness | Reviewed the requirements and their scenarios across the changed code and tests. The groups below identify the checks for all 46. The matrix deliberately retains the misses that prevented a default change. |
| Coherence | A shared selection, a price pinned to the read, private evidence and a durable Stop request govern new executions. Old histories keep their command order. The four offline checks never load repository code. After the model comparison, targeted fixes restored missing evidence and extended server recognition. |
| Remaining measurement | Use the first complete post-deployment CarlNotes Performance read for the 15% estimate check. No paid repository run, production email, production recording, live prompt promotion or mobile layout test was part of this change. |

| Area | Implementation and regression evidence |
| --- | --- |
| Selection, scanning and per-subject completion | `inspectionScopes.ts`, `inspectionReadDecision.ts`, `inspectionSubjectSessions.ts`, the four checks and `inspectionScopes.test.ts` cover admission, empty paths, fallback, inert inputs, callers and coverage. `inspectionReadDecision.test.ts` checks complete baselines, new files and mandatory escalation. |
| Usage, private findings and settlement | `inspectionSubjectUsage.ts`, `inspectionProgress.ts`, `inspectionCursor.ts`, `inspectionDispatchLimits.ts` and `inspectionModelCalls.ts` bind receipt, accepted fingerprint, coverage and charge. Isolated Postgres tests cover lost replies, stop races, old rows, persistence and settlement. |
| Estimates, model access, scripts and reservations | `inspectionEstimates.ts` in contracts and the database package, `inspectionSchedule.ts`, `inspectionReadPreview.ts` and `inspectionCost.ts` share the price and cap. The schedule, model, API and picker tests cover route and payer choices. Verified ten worked rate examples against the calculator. |
| Stop, reporting, recording and delivery | `stopInspection.ts`, `runInspection.ts`, `runInspectionActivities.ts` and `writeInspectionComparison.ts` cover Stop through publication. `scopedInspection.integration.test.ts` verifies the real database outcome. The workflow tests use controlled activities for media and delivery. |
| Evaluation and docs | `inspectionEvalPolicy.ts` and its tests check all four receipts, change selection, missing labels, registration file identity, model bindings, warning boundary and outstanding spend. The guide and telemetry coverage record the behavior. No additional dialogs or notices. |

All 79 isolated Postgres tests passed with 957 assertions. The replay and paired checks passed 25 tests with 306 assertions, including the recordings before partial reports and before scoped reads. The worker fault tests passed all six parent cases with 19,087 assertions. Those tests invoke the isolated child separately. Repeating the 1,000 seeded Inspections on the updated selection and dispatch code passed with 19,025 assertions. Cases included concurrent reads, process death during finding, rechecks, comparison and publication, and recovery without a replacement worker.

The repository checks used an unreachable local Redis address. After the accounting and scope checks the main run passed 8,327 tests and skipped 128. The browser suites passed 140 MCP tests and one telemetry test. The isolated suites above exercised the Inspection paths separately. Comment groups passed across 3,467 TypeScript files. Strict OpenSpec validation passed. The manual scope review found no unresolved release blocker. Keep the matrix misses and the limited mobile rendering evidence visible with the decision.

#### Pre-release review

- The signed quote includes the scope, file and applicable scanner versions. A changed scanner invalidates the old confirmation. Complete coverage remains valid for previously read paths. The first worker to plan an unquoted read pins the alias and mode before any paid step. A retry must agree.
- Both quote and admission use `toInspectionReservationCents`. Display the maximum hold for the selected mode. The minimum start balance remains a separate test. Use −1 until admission. A funded zero allows the report to finish on a subsequent restart and grants no finder turns. Null preserves a legacy read. A new reservation can only lower a previously funded ceiling.
- `finderCommittedCents` holds exact settled finder cost plus pending holds. Reserve under the parent row lock and replace the hold once on settlement, including duplicate invoices and late reaper receipts. Rebuild a missing amount from the ledger on the first scoped dispatch. Migration 0241 adds the nullable numeric field. Older rows stay readable.
- Save the immutable ordered scope dictionary in a private encrypted step. Subsequent cursors use file offsets and original line ranges. Restore the dictionary, coverage and accepted findings in one repeatable read. An early Stop with no delivered lines counts zero. Expected unread subjects on Stop or Budget do not claim the error notification. Independent errors still do.
- Security file rules version 3 excludes private state and local settings before the documentation exception. Only a recognized template outside the provider cache qualifies. Mask a credential across the snapshot before projecting source into the finder, guidance, rechecks or architecture. Use original text only for local verification and digest comparison.
- Scanner version 2 handles commented credential assignments, limits Cleanup and Structure leads independently while collecting them, and searches incrementally for clones using only the changed files and newly discovered counterparts as index inputs. An uncertain comparison still restores full coverage. SQL operation recognition reads each verb once. A test repository with a late counterpart after 100,000 unrelated windows stays incremental.
- The paid measurements above predate these review fixes. Verification of the review used synthetic source, test providers, the four offline model plans, stored evaluation receipts and isolated Postgres. It made no additional paid calls.

#### External review and recovery checks

- Recheck Stop and pass closure before reusing a pending reservation after a lost reply. Reject settled or mismatched attempts. A missing alias can use legacy platform history only when the recorded model is compatible. Count paid legacy rechecks without judgments by their cumulative spend so a repeated upload keeps its original debit.
- Keep rejected and replaced fingerprints in the encrypted cursor. Recovery filters the original private records before another guidance attempt. A missing answer preserves the last verified fix. Recover coverage from the union of known files and cited intervals when a cursor predates line measurements.
- Use the eligible selection if static collection fails. Keep existing scopes frozen during recovery. Include root modules in the unguided-module fallback and retain server imports of JSX and TSX unless explicitly client-only. Credential scanner version 3 recognizes spaces and comment characters inside quoted values. A top-level worker registration without a symbol requires its entire file to fit the allowance.
- Checked all 144 subject plans across the seven source fixtures, including predecessor, target and Incremental. The corrected worker plan gives Worker reliability both eligible files (2/2) and both Full trees give it 9/9. Input handling gets all four eligible files (4/4) on the corrected Incremental target. The affected declarations had been outside the original incremental selection itself. The regression now asserts equality of the selected and delivered path sets alongside the byte test. Missing or oversized queue evidence escalates to a Full quote. All 39 planted source sites remain reachable in the Full plans. The Opus results for `solve` and `recordBook` still fail exact identity checks. A symbol/type pair cannot replace its expected fingerprint and focus line.
- Keep the single paid final run and the separate focused checks identified above. They predate these review changes. The approved one-run limit rules out claiming a new end-to-end model result on this tree. Offline checks verify selection, identity and accounting only.

#### Recovery and naming review

- Use the larger of the saved finding spend and the previous finder commitment plus inherited cents. This preserves a charge ahead of the last cursor without adding report costs. Retain measured zero-dollar subjects when pricing history. Check Stop before dispatch even for a legacy row with a stop request.
- Save a changed fingerprint and its exclusion together even when guidance is complete. A repeat read of durable progress keeps the matched identity.
- Compare omissions with the pinned tree. Retain the control subjects for configuration files in the map so deleting a setting, or removing just its last control, revisits the affected operations. Treat older unclassified configuration conservatively.
- Cleanup rules version 3 recognizes workspace imports, Node type declarations, colocated tests, stories and configuration entry points. Secret rules version 4 distinguishes a bare identifier in source code from a credential in a settings file. Quoted values, provider patterns and settings remain protected. The collected model evidence uses these rules without changing the saved evaluations.
- Record both repository digests on future incremental Tech Stack runs. For prior scores, authenticate the frozen file and labels, reconstruct the pair and verify the previous digest before comparing. A missing target alone cannot demonstrate a changed revision.

#### Follow-up checks

- Run Performance expansion when a deletion has no surviving neighbors. Edits and removals of shared configuration still bring the affected operations into the priced plan. No paths and no removals require no extra read.
- Resolve in-selection manifest entry points before counting the distinct entry points for Agent readiness. Both the folder layout and the read use the same inventory. Two commands naming one script count once.
- Preserve the explicit 64,000-token finder requests. When a priced platform request omits its limit, send the same 32,768-token limit used for its hold. Recalculate request size and let the transport set the content length. Reject conflicting limits before dispatch. A payment awaiting confirmation takes precedence over a transport failure even when the error retains a timeout as its cause.
- A partial selection or excerpt cannot drop workspace manifests from a Tech Stack update. Six simulated $2 holds settled for five cents each. Repeating every receipt left 30 cents of spend and exactly 30 cents to carry to a resume.

#### Recovery and evidence checks

- Keep a restart reservation while the workflow is running, its status is unavailable or a timed-out start could still arrive. A confirmed rejection releases the hold. The isolated restart test covers all four outcomes.
- Clone the original request on each physical dispatch. After a free 429, an explicit output limit reaches the second attempt byte for byte. An 825-byte request with no limit crosses from 136 cents to 137 cents when normalized. The hold uses the outgoing size.
- Include server languages inside presentation folders and exported HTTP handlers. Exclude explicit client components. Both the static checks and the scope recognize a single `embed` call. Verify release commands after environment assignments, shell branch keywords and global options. Reject dry runs and printed examples.
- Cleanup rules version 4 and Agent readiness share package entry declarations and script targets. A filename in a description has no effect. Withhold reachability leads when the configured roots or ignores exceed the parser limits. Secret rules version 5 preserves source type references and environment access while retaining the settings, quoted value and provider checks.
- Preserve the saved incremental Quality result, including the model's mistaken claim about `shop.ts`. The selected package names that target. The layout now confirms it against the pinned repository without making its source readable. The paired fixture test checks both facts.
- Reject a shared session when any subject has different permitted paths. The regression uses equally sized overlapping scopes. Only identical scopes share pages and their counters.

#### Incremental coverage and restart checks

- Trace each literal queue registration, including constructors spanning lines and multiple constructors on one line. Trace local Python handler names after aliases and grouped imports. If the affected registrations or producers cannot fit, request a Full read.
- Count Agent readiness entries and source totals at the owning workspace or top-level module. Only a guide at that boundary covers the module. Cleanup version 5 assigns imports and package call sites to the declaring workspace. Structure version 3 respects denied children of an importer. Secret rules version 6 applies the same path-aware check during detection and masking.
- Resolve an omitted prior path against the pinned tree in the preview as well as the worker. Keep exact rename matches for actual additions. Price only Full when the owner has already chosen it. Compare suite costs only when unique fixture names and provider routes match one to one.
- The scheduled sweep runs the reaper and provider recovery sequentially under one job lease. On a confirmed rejected restart, restore the signed cap that the failed renewal reduced. A running or uncertain start retains the hold. When Temporal confirms there is no workflow to drain a stopped pass, recover its committed results with the stopped reason. A lost signal alone leaves the running workflow responsible for finishing. If the workflow vanished after admission but before pinning, stop an empty run and release the hold. Protect a concurrently published report with a running-only guard.

#### Scanner and retry checks

- Cleanup version 6 keeps ignored files in the import graph and suppresses leads against them. An ignored entry or intermediate file can still make a dependency reachable. Structure version 4 recognizes the repository root on either side of a rule and applies a root allowlist to imports across its subfolders.
- Duplication version 3 retains earlier token positions for every eligible window. A 49-token match or a one-line copy cannot hide two later 50-token, five-line copies. Bound the index and comparison work separately and mark a truncated scan incomplete. The whole Quality selection remains available.
- Secret rules version 7 checks a bare setting against its position in the source. Multiline strings and here documents can contain credentials. Tests verify that a credential and its copy are masked across five source formats. The end of a here document and an apostrophe in a standalone comment both leave later code references readable.
- Buffer the outgoing body of a one-use stream before retrying a free rejection. Both stream and Request tests check the bytes that reach the transport. The admission test checks a single Full price calculation against the selected bytes and both broad Performance subjects.
- Keep accepted findings and charges recoverable when Stop arrives before the first progress write. A missing workflow can close an admitted, empty run. A request still awaiting dispatch keeps the Stop request so a delayed start cannot open the finding pass.

#### Final coverage and dispatch review

- A path new to the map may also be new to the repository. When the commit changed and the policy newly admits a file, check the predecessor tree before excluding that file from the change threshold. A 450-byte template created in the commit now counts as 450 bytes. The same template already in the old tree is selected incrementally at zero changed bytes. If the historical lookup fails, count the file as an edit. The current commit proves membership on a same-commit read.
- Include newly eligible neighbors once. An existing caller newly in scope leaves the expansion allowance available for other dependencies, even when it imports a changed file.
- Split commands before unquoting their arguments. Quoted dry runs remain inactive. A quoted Compose force flag counts. An echoed command remains an example.
- Check a late workflow start by invoking pinning after Stop closes an admitted, empty run. The running-row condition rejects the pin before any repository access or paid call. The reservation releases once.

## Risks / Trade-offs

- **Static evidence misses a wrapper** → Include callers and direct dependencies, test unsupported languages, widen uncertain domains and restore a losing scope before rollout.
- **A scanner or hostile file consumes worker capacity** → Isolate the bounded data pass, cap results, fall back on truncation and reject escaping paths. Test with two concurrent Inspections.
- **A low quote induces a partial read** → Calibrate against complete runs, preserve the finishing reserve and monitor Budget stops and planned versus actual work by kind.
- **A stopped user still incurs report charges** → Document the separate reserve and exactly which work can continue. Never authorize another finder turn after Stop.
- **A mixed deployment changes a running Inspection** → Pin the policy at start, preserve old readers and test real histories as well as retries with no checkpoint.

## Migration Plan

1. Capture the baseline, matched measurements and replay history before changing the respective paths. Add optional metadata and a nullable stop request through Drizzle. Exercise old rows and the current schema on isolated Postgres. Keep the eligibility-filtered one-time Topic model update conditional on the Opus decision.
2. Deploy compatible readers, private recovery, workers and the patched workflow before switching admission. Update the existing guide and `apps/docs/telemetry-coverage.md`. Measure plan sizes, usage, retry and outage counters, cost and Stop outcomes with bounded dimensions. Keep paths, source, prompts, credentials and repository names out of logs, traces, analytics, Sentry and Temporal history.
3. Complete calibration, detection, replays and fault tests. Verify candidate prompt uploads. Enable only validated policies for new starts. Watch estimate error, issue retention, partial reasons, recording and single delivery.
4. To roll back, stop assigning the new policy to future starts and revert the affected scope or prompt label. Keep capable workers, the patch, persisted ceiling and DB readers until in-flight executions and replay retention allow removal. Never reset a reservation, bill a completed step again or reinterpret a published report.
