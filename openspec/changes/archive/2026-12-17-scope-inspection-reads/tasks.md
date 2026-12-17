# Tasks

## 1. Capture the baseline and make the comparison reproducible

- [x] 1.1 Enforce a cumulative spend limit strictly below $200, including pending calls and calibration. Before editing the finder, its prompts or model routing, run `bun run eval:inspection-findings`. Preserve the unflagged result, pinned identities, prompt version 19, actual models, effort, receipt costs and scores. Reconcile all six suites against the reference in `design.md` and retain the result with this change.
- [x] 1.2 Before changing workflow code, record the current partial-reports path through publication, recording and email on a local Temporal server using synthetic data. Register the recorded history beside the older history in `workflowReplays.test.ts`. Verify both pass on the original worker.
- [x] 1.3 Extend `inspectionFindingsEval.ts` and the paired fixture helpers with explicit full and incremental modes and model binding. Check dry runs for all four combinations, both source modes, Opus-only Security, real effective modes and separate result names. Verify old unflagged and model-only commands still work.
- [x] 1.4 Add pinned predecessors, fresh target decisions and committed baseline state for every fixture. Prove the incremental planner follows changed callers, repairs and untouched controls and rejects stale baselines or relabeled full runs. Keep setup costs separate.
- [x] 1.5 Replace the full-only Tech Stack fixture path with paired frozen package evidence, usage changes, prior snapshot and ranking invalidation. Verify all ten actions and ten controls in both modes, with no live registry lookup or model cache reuse across arms.
- [x] 1.6 Record disjoint suite scores, served models, receipt costs, misses and baseline identities in `evals/results`. Test exact reconciliation, a 20% increase without a warning, a greater rise with a warning, zero and missing references, split mode files and unchanged badge counts. Document commands and result fields in `evals/README.md`.
- [x] 1.7 Add the 39/39 and 97/97 release gate over the existing independent checks. Test a single misplaced worker deployment finding, a missed clean label, refusal, incomplete read and wrong model. Verify each blocks a switch despite any lower historical pass threshold.

## 2. Persist the read policy and usage

- [x] 2.1 Extend the shared contracts, Drizzle schema and retention readers with optional policy, scanner versions, per-subject usage and a durable Stop request. Generate an additive migration. Test an old row and a new interrupted read on disposable Postgres.
- [x] 2.2 Persist the actual subject before it advances, its counters, distinct reads, receipt, accepted fingerprints, merged source ranges and private cursor together. Test a duplicated fingerprint, repeated range, lost acknowledgement, stale writer, missing checkpoint and late settlement against the committed totals.
- [x] 2.3 Separate inherited progress from current charges and allocate any permitted combined turn deterministically. Verify totals for odd token and dollar splits, a skipped subject, failed combined work and a resumed rerun without decrypting step content.
- [x] 2.4 Update `apps/docs/telemetry-coverage.md` and module guides for usage, pricing, Stop, scanner outcomes and recovery. Test sanitized numeric diagnostics across metrics, traces, analytics, logs, Sentry and Temporal history with private canaries.

## 3. Select and version each subject’s evidence

- [x] 3.1 Share the path grouping and eval classification between measurement, preview, archive and partial selection. Test nested test, fixture, mock, example, demo and eval paths including high-priority manifests. Verify identical byte limits, deterministic ordering and exclusions under reordered archives.
- [x] 3.2 Admit Security’s secret-scan inputs and safe deployment settings, preserve Quality guides and data configs, and apply production exclusions to Performance. Test test-only credentials, safe environment templates, local secret exclusions and out-of-module files across preview and pinned snapshots.
- [x] 3.3 Version changed file policies, subject sets and all four scanners. Include kind in snapshot identity and bind policy to quote, pin, baseline and resume. Verify stale confirmations cannot spend, complete baselines survive scope changes, only additions need review, and compatible retries preserve their ceiling and steps.
- [x] 3.4 Build the ordered scope for each subject using the matrix in `design.md`. Test each of the seven Performance, six Security and seven Quality subjects against expected and forbidden paths, relevant direct imports, cross-file callers and control evidence. Include missing and incomplete maps.
- [x] 3.5 Intersect with full or incremental evidence while retaining existing rechecks and escalation limits. Test unchanged callers of changed operations, server-only boundaries, cycles, empty applicable diffs and escalation before extra spend.
- [x] 3.6 Extend ungraded coverage to every applicable kind. Verify genuinely empty scopes consume zero turns or shares, incomplete subjects retain their issues and the existing web, mobile, API and MCP views distinguish both states. Document the selection and version rules in the Inspection module guide.

## 4. Run the offline scanners safely

- [x] 4.1 Add isolated, versioned scanner outcomes and bounded candidate payloads to the source reader. For each scanner simulate a hit, empty result, timeout, overflow, malformed path and worker error. Verify Quality leads never restrict the remaining scope and each failure preserves independent work.
- [x] 4.2 Extend the existing credential recognizers across every admitted text input. Test masked leads in tests and evals, repeated occurrences, placeholder handling and secret-free fallback. Verify fake secrets never reach a model, stored excerpt, report or telemetry.
- [x] 4.3 Derive Cleanup leads from map reachability, package and framework entries, Tech Stack dependencies and bounded Knip JSON or JSONC. Test unused exports, unreachable files, unused dependencies, workspaces, ignores, re-exports and unknown dynamic consumers.
- [x] 4.4 Detect import cycles and explicit boundary crossings from applicable rules. Test both endpoints and rule locations, a permitted exception and an ambiguous rule with no unsupported finding.
- [x] 4.5 Place the clone detector behind a replaceable pair interface. Test verified disjoint spans, cross-language candidates, overlaps, collision checks, output limits and unrelated look-alikes. Confirm both sites reach review.
- [x] 4.6 Add hostile fixtures for all scope builders and scanners. Assert zero process, module, tool or network execution, including `knip.ts`, plugin config, linked paths and command-like strings. Document the four data-only policies and when to bump each version.

## 5. Enforce scoped sessions and prompts

- [x] 5.1 Give every session its projected directory, map, notes, candidates and tools. Test list, search, range, map, evidence, related sites, verification and cross-session context against out-of-scope paths. Verify coverage of every owned type before narrowing and complete map isolation even on single-session and retry paths.
- [x] 5.2 Use the same scope for reminders, partition restarts, outage resume and final messages. Test four assigned paths in a 2,400-file tree, failed or truncated reads, risk places, three stalled continuations and immediate completion when assigned files are read.
- [x] 5.3 Permit small combined reads only with identical paths and compatible evidence policies. Test split Security sessions, pair-specific review, fallback after combined failure, stable remaining shares and no duplicate spend.
- [x] 5.4 Update the six versioned Langfuse templates in `design.md` and their thin builders. Keep the main finding prompt at version 19. Test fenced evidence, bounded reminders, stopped episode wording and previous production labels. Verify the deployment path uploads candidates only.
- [x] 5.5 Check each cut using only affected suites at matched effort. Compare expected sites and cost by subject, restore the whole eligible selection for any lost finding, preserve the regression fixture and record each final scope and exception in `design.md`.

## 6. Choose the default from measured reads

- [x] 6.1 Run the two `anthropicPremium` commands in `design.md` on the final scoped policy. Record Fable full and incremental scores and receipt dollars per suite, separate setup costs, effective modes and integrity checks. Verify 39/39 and 97/97 in each mode with all existing paired and clean-control checks.
- [x] 6.2 Run the two matching `anthropicStandard` commands. Populate both Opus columns in `design.md` with scores and costs for Performance core, Model calls, Worker deploys, Quality, Security and Tech Stack. Reconcile the 39 source issues, 97 labels and independent package actions for each mode. Record every missed expected site or label and preserve the results.
- [x] 6.3 Apply the decision for Performance, Quality and Tech Stack together. Select Opus in both modes only if both Opus results retain all required issues and labels with valid evidence. Otherwise keep Fable in both and record why. Test both decisions including an incremental-only miss. Continue the remaining work in either case.
- [x] 6.4 Resolve defaults consistently in shared contracts, web and mobile picker, API preview and create, automatic starts, persistence and worker execution. Test omitted versus saved choices, explicit Fable, Security, connected keys, mode switches and model-bound baselines. If Opus wins, move existing platform Fable Topics of these three kinds once, excluding customer keys. Verify the next read requires a full baseline. Assert the current finding-title routes remain unchanged for every kind.
- [x] 6.5 Verify both rendered pickers and accessibility labels against the effective default and retained selections. Update the model and script descriptions in `apps/docs/src/content/docs/topics/health-code-inspections.md` and the domain vocabulary where it specifies defaults. Check actual routed aliases against the documentation.

## 7. Calibrate and bind estimates

- [x] 7.1 Calibrate only from complete fixture receipts and existing complete history. Record measured sizes and costs in `design.md`, identifying remaining observations to collect after deploy.
- [x] 7.2 Refit `defaultEstimateFixedCents` and `defaultEstimateCentsPerMegabyte` for every kind. Record old and new values and supporting observations in `design.md`. Verify the Tech Stack slope, model-specific fixed costs, script default, unchanged title route, cache prices, long-context threshold and 500-cent floor with exact arithmetic tests.
- [x] 7.3 Normalize up to three comparable complete successes in `loadInspectionEstimateCents` by historical and current scopes. Test five versus seven subjects, unchanged count with smaller scopes, missing metadata, partial results, incompatible mode, payer and model, and single-counted media. Verify fixture arithmetic and document the post-deploy 15% estimate check on the owner’s first full CarlNotes Performance read.
- [x] 7.4 Share pricing between create, edit, Full, Incremental, schedule, cutoff, pin and confirmation. Test exact planned work versus tree-only projections, stale quotes and price agreement for each payer. Update guide examples using the measured coefficients and selected default.

## 8. Enforce the finding Budget and reservation

- [x] 8.1 Compute the rounded-down 1.5× finder ceiling, kept amount, minimum start, tighter incremental bound and actual hold once. Test the full table in `design.md`, including $102.46 → $153.69 plus $30, limited funds, odd cents and the $500 maximum.
- [x] 8.2 Apply the same bounds through dispatch, stage renewal, pending liabilities, retries, reruns and recovery. Test concurrent starts, free and paid limits, split payers, failed reservation cleanup, missing acknowledgement and $23 carried against $30 with $4 of new work.
- [x] 8.3 Bound each model authorization including cache, reasoning and maximum output. Preserve subject shares and avoid unfunded final turns. Prove an end-to-end 1.5× Budget stop records `stoppedAtBudget`, lists all unread applicable subjects, publishes every issue once and retains finishing funds.
- [x] 8.4 Document the quote, maximum hold, actual charges and separate report allowance in the guide and Inspection module rules. Verify examples against the pricing tests.

## 9. Stop only the finder and finish the report

- [x] 9.1 Add the durable, authorized Stop transition and idempotent signal. Test hidden, forbidden, accepted, repeated, failed-write and late requests within the existing response bound. Verify access loss and deletion still use their own cancellation rules.
- [x] 9.2 Gate every new workflow command and signal handler behind the pinned execution policy and `patched("inspection-scoped-reads")`. Exercise mixed deployments, both recorded histories and a signal during a durable timer in `bun test apps/worker/workflows/workflowReplays.test.ts` and workflow integration tests.
- [x] 9.3 Fence new finder dispatches and settle the in-flight turn before closing. Test Stop before the first turn, during an outage, at Budget exhaustion and with an unknown provider outcome. Verify the reaper deadline bounds settlement and a delayed receipt cannot reopen work.
- [x] 9.4 Finish architecture, confirmation, fix guidance, short titles and rechecks from private Postgres evidence. Test with storage offline and a lost checkpoint, including failed title generation, inaccessible evidence, retry reuse and no prepublication leak through API, MCP, shared copies, mail or media.
- [x] 9.5 Publish one comparison with `finding_counts`, deduplicated `inspected_line_count` and explicit gaps. Test all four statuses, incomplete rechecks, concurrent edits, no findings, comparison failure and overlapping ranges. Verify no partial result changes the last complete grade, badge, trend or baseline.
- [x] 9.6 Complete a healthy mid-pass Stop through report success, episode, Topic Video and one report email. Test pause, skipped recording, failure, deadline, slow Topic Video, duplicate signal and reaper races. Verify publication precedes recording, the email links the episode when available and unused holds release once.
- [x] 9.7 Document all subject reads, scanner fallback, Stop, finishing charges, delivery and partial coverage in the existing guide and update worker recovery guidance. Check web and mobile states and guide copy with no new notices or dialogs.

## 10. Verify the integrated release

- [x] 10.1 Run the isolated Postgres recovery, settlement, publication and media suites and the worker chaos suite with fake providers. Exercise two concurrent Inspections, process loss, retries and reaper races. Assert every accepted fingerprint publishes once, every step settles once and no paid read ends failed.
- [x] 10.2 Run the final unflagged findings eval exactly once and verify the recorded four-arm matrix and paired coverage checks without another paid matrix. Reconcile all receipts with the sub-$200 limit and `design.md`.
- [x] 10.3 Run both replay generations, `bash scripts/check-comment-groups.sh --all`, `bun run check` and `openspec validate scope-inspection-reads --strict`. Verify no outstanding scope, cost, privacy, documentation or model decision gaps before declaring the change implemented.
