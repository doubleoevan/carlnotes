# Tasks

## 1. Approval and baseline

- [x] 1.1 Record design approval before applying. Confirm the parser, rule precedence, thresholds, ranking, model roles, plan copy, admission for free inspections and conversion behavior in apply-notes.md.
- [x] 1.2 Start `bun run eval:inspection-findings` before changing an inspection prompt, finder or model. Record the baseline commit, score, call costs and settings. Verify the original Performance labels remain unchanged.
- [x] 1.3 Add Quality fixtures and labels to the existing harness. Verify manifest hashes, fingerprints, fix effort, excluded modules and per-kind summaries with the offline fixture tests. Update evals/README.md.

## 2. Contracts, storage and scheduling

- [x] 2.1 Update the domain vocabulary, kind registry, subjects, closed types and fix shapes. Test all 34 check mappings and rejection of cross-kind reports. Keep unbuilt kinds disabled.
- [x] 2.2 Extend Drizzle storage for kind, funding, pooled tags, grouped evidence, guidance and rank. Generate migrations with `bun run db:generate`. Verify existing rows, unique free slots and owner/repository/kind uniqueness on an isolated database.
- [x] 2.3 Add paid Quality to the frequency matrix and a shared monthly rule for free public Quality and future Tech Stack. Test UTC scheduling, changed and unchanged commits, failed retries, plan changes and the absence of free push starts.
- [x] 2.4 Update the plan cards, Feature windows and `apps/docs/src/content/docs/account/plans-and-limits.md`. Compare the exact lines, six plan columns, generated suffixes and both billing intervals with the catalog.

## 3. Admission and spend

- [ ] 3.1 Extend the central gate, preview, locked creation and quota queries. Test all plans at the Topic limit, independent Tech Stack slots, concurrent confirmations, duplicate repositories, pause, deletion and paid conversion.
- [ ] 3.2 Reserve free inspection work against daily allowances across plans. Test concurrent starts, insufficient budget, retry and settlement, UTC rollover, no monthly deductions and no double-counted media.
- [ ] 3.3 Verify the public URL path refuses private or installed repositories and pauses after loss of access. Test signed checkout returns, account mismatch, cancellation and eligible GitHub App selection. Confirm no checkout path on iOS or Android.

## 4. Snapshot, rulebook and pre-pass

- [x] 4.1 Extend the versioned file policy and measure, archive and cache paths. Test selected tests, nested and inherited guidance, unfamiliar languages, byte limits, generated files, excluded siblings and cache separation.
- [ ] 4.2 Build the scoped rulebook. Test precedence, explicit exceptions, conflicting rules, command evidence, untrusted text, truncated documents and incremental invalidation. Verify written exceptions suppress compliant code.
- [x] 4.3 Pin the parser in the production workspace and implement the isolated JS/TS adapter. Test duplicate candidates, import cycles, counts, unresolved references, mixed languages and parse fallback. Verify a marker-writing config never runs on cold, cached or resumed reads.
- [x] 4.4 Update the affected workspace guides and root routing table for new reader entry points. Check that each documented path exists.

## 5. Reading and verification

- [ ] 5.1 Register Quality aliases and rates, kind-aware own-key evidence and supported efforts. Test proxy routing, unsupported xhigh fallback, missing keys, stale evaluations, retries and per-call attribution without logging prompt text.
- [x] 5.2 Share the subject session and checkpoint logic. Add versioned Quality prompts and thin builders, fallback registration and smoke coverage. Verify nonce fencing, interpolation, all seven subjects and unchanged Performance sessions.
- [x] 5.3 Read authorized non-Security Repository Memories and publish cited Quality facts on success. Test tag filters, ownership, visibility, corrections, revoked access and private script exclusions.
- [x] 5.4 Verify each mechanism and its related sites. Test genuine copies versus lookalikes, short multi-export JSX versus private helpers, cohesive sections versus mixed roles, and large modules versus small folders.
- [ ] 5.5 Group Naming and comments evidence by module. Test ordinary and explicit thresholds, restatements, contradictions, unexplained workarounds, anchor changes, dismissal and reopening. Verify severity ceilings on first reports and rechecks.
- [ ] 5.6 Exercise full and incremental reads against changed rules, removed copies, unchanged callers and incomplete evidence. Verify fallback reasons, success-only baselines and no false fixes.

## 6. Ranking, report card and Fix Prompts

- [x] 6.1 Rank all open and reopened Quality issues. Test ties and more than 400 candidates, ten-row pagination, the first 30, filter stability, Recent and consistent chapter order.
- [x] 6.2 Reuse report card scoring and trend. Test overall and seven subject rows, whole-selection line counts, reopened multipliers and previously uninspected work.
- [ ] 6.3 Prepare encrypted guidance and assemble both formats locally. Test plain repairs, OpenSpec moves, splits with named files and consumers, Rule and Sweep copies, cited guide drafts and live recommendation rows. Assert zero new calls or cost on read.
- [x] 6.4 Verify the existing Fix all dialog, 500-issue limit, exclusion of unread issues, authorization, subject subsets and Quality order. Count each pair once.

## 7. Reader experience

- [ ] 7.1 Extend shared creation, filtering, report and prompt components with web and mobile adapters. Exercise loading, errors, empty results, permissions and accessible copy controls. Compare rendered states and document platform differences.
- [ ] 7.2 Extend existing MCP tools and typed clients. Test preview confirmation, subject and sort cursors, bound Topics, paired output, denied reads and writes, and visibility changes on every call.
- [ ] 7.3 Record Carl and Vienna’s Quality episode and film through the current workflow. Verify changed-first openings, ranked chapters, one cited good pattern, product context, quiet weeks, audience filtering, transcript and film alignment.
- [x] 7.4 Update `apps/docs/src/content/docs/topics/health-code-inspections.md` with scope, rule precedence, scoring, prompts, module drafts and schedules. Verify both docs pages render and run `bun run docs:embed` during apply.

## 8. Release evidence

- [ ] 8.1 Run the extended evaluation. Require at least 9/10 planted hits per kind, zero clean or excluded hits and at most two extras per suite. Have a person classify every extra. Include `evals/results/inspection-findings.json` in the implementation change with commit approval.
- [x] 8.2 Measure a full and a genuine incremental CarlNotes read. In apply-notes.md reconcile per-call tokens, attempts, cost, duration and fixture scores. Verify the incremental mode and report the existing paired comparison against half the full cost.
- [x] 8.3 Model Enterprise, Growth and Scale at 60%, 70% and 80% gross margins. Include platform and own-key costs, annual billing, free usage and sensitivity assumptions. Record a recommendation per tier and verify Stripe is unchanged.
- [ ] 8.4 Run `openspec validate add-quality-inspection --strict` and `bun run check`. Verify disabled and enabled states, rollback, existing Performance Topics and the prelaunch mobile contract before release.
