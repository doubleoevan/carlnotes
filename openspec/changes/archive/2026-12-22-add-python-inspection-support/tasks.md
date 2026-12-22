# Tasks

## 1. Selection and workspace eligibility

- [x] 1.1 Add Python exclusions to the shared policy and stored evidence filter. Test every directory at root and nested depths, near misses, Git attributes and ignored module paths.
- [x] 1.2 Unify Python test classification and Tech Stack metadata exceptions. Compare measured, quoted, pinned, archived and expanded paths across all four kinds, including test-only dependencies.
- [x] 1.3 Support multiple governing Python declarations in manifest lookup, root inheritance, measurement and pinning. Exercise Python-only, mixed, sibling, malformed, oversized and lock-only workspaces through the existing picker.
- [x] 1.4 Raise all four affected file-rule versions. Test that a stale confirmation stops before spend, same-policy retries reuse paid work and unrelated Topics retain eligibility for incremental reads. Document the selection matrix in the Inspection guide.

## 2. Python syntax and dependency edges

- [x] 2.1 Add the Python grammar in the crate and register syntax support in the contract. Build with `bun run build:source-reader`. Update the mixed-language test, retain a line-only control and run the no-network test.
- [x] 2.2 Implement Python scopes and ranges. Verify class-qualified methods, decorators, nested functions, async handlers, malformed files and binding shadows in Rust and through the real binary in Bun.
- [x] 2.3 Resolve package roots, relative imports, `src/` and static project layouts. Check declaration and import locations against fixture expectations, including collisions and missing roots.
- [x] 2.4 Emit references, calls, signals and initializer re-exports. Assert identical results after a forced batch split for aliases, literal `__all__`, wildcard imports, cycles and missing targets. Document the crate layout and resolver inputs.

## 3. Checks for each kind

- [x] 3.1 Add the Performance rules and versioned rule digest. Exercise Django, SQLAlchemy, file and HTTP reads, gather, all four model clients and all three worker systems with positive and clean controls. Check subjects after candidate filtering.
- [x] 3.2 Add Python Quality structure rules, entry points and dependency use. Cover nesting, long functions, clones, cycles, re-exports and uncertain loaders. Confirm no lost checks or false unused-code claims.
- [x] 3.3 Add Python Security rules under all applicable existing names. Verify variable and constant controls, parameter binding, test isolation and redaction with synthetic inputs.
- [x] 3.4 Emit line-addressed declaration and call-site facts for Quality and Tech Stack. Check aliased and shadowed imports, actual APIs and use counts. Verify other kinds return no package rows.
- [x] 3.5 Repin the final digest, synchronize reader versions and update affected scanner versions. Run Rust format, Clippy, locked tests, existing goldens and the Bun contract suite. Document the new-language checklist in `packages/pipeline/inspections/AGENTS.md`.

## 4. Incremental planning and recovery

- [x] 4.1 Mark Python-capable completed evidence and check compatibility during preview, execution and rechecks. Cover old baselines, skipped or empty files, first reads, non-Python controls, a partial refresh and subsequent incremental eligibility. Assert map version 2.
- [x] 4.2 Verify direct, renamed, removed and re-exported callers across both maps. Assert exact selected paths, bounded walks, current-only eligibility and compact persisted calls without lines or duplicates.
- [x] 4.3 Exercise an interrupted full read and incremental reads with and without a pinned selection. Re-plan an unpinned read as full with reason `baseline` and continue. Verify stable charges, preserved findings and the baseline gap. Update the planning notes and telemetry coverage with the measured reasons.

## 5. Python Tech Stack

- [x] 5.1 Extend the ecosystem contract, workspace paths and package dispatch. Run frozen contract and legacy npm tests. Check distinct npm, Go and PyPI identities in one report.
- [x] 5.2 Parse standard project and Poetry declarations, requirements includes and constraints, and paired Pipfile metadata. Test original declaration lines, groups, markers, local replacements, unsafe sources and cycles.
- [x] 5.3 Join uv, Poetry and Pipfile locks with their own declarations. Verify pins, conflicts, multiple Python versions, transitive-only packages, unsupported expressions and metadata limits. Test Python-specific ordering and compatibility.
- [x] 5.4 Add the PyPI client through the shared retries. Use recorded index, project, release and changelog responses. Assert safe private-name handling, no redirects, bounded reads, retries, missing packages, yanked files and cancellation.
- [x] 5.5 Join verified uses to release evidence and rank adoption, replacement and review actions. Check aliases, distributions with different import names, false matches, deprecations, prior status and both Fix Prompt formats. Verify no patch operations.
- [x] 5.6 Simulate a persistent PyPI outage in mixed and Python-only runs with stubbed delivery. Verify previous evidence, safe gaps, issue counts, card, score visibility, episode, film and one email. Run the 44-case publication matrix.
- [x] 5.7 Move Python to full support in the Health Code Inspections docs. Verify links, limits, package examples and incomplete checks against web, mobile, email and agent responses. Update package and telemetry guides without recording private evidence.

## 6. Resource limits and fixture evaluations

- [x] 6.1 Add offline scaled Python coverage to the read benchmark. Test isolated copies, real call counts and incomplete measurements. Document the exact repeatable command and preserve the existing output fields.
- [x] 6.2 Measure clean Linux build disk and run the two-slot 345 MB benchmark for each kind in worker conditions. Record counts, maxima and limiting process. Fix any missed threshold and repeat at the same limit. Verify current image publication and copy paths without adding Dockerfile steps.
- [x] 6.3 Add static candidate assertions to the existing inventory suite. Check all four planted operations and all three clean symbols before paid evaluation. Preserve existing fingerprints, effort labels and version 19 gates.
- [x] 6.4 Add the frozen Python Tech Stack fixture and its separate suite. Test all three actions, zero unsupported actions, rank, evidence and prompts. Verify offline planning and refusal of external requests. Document the suite.
- [x] 6.5 Test the shared ledger and partial result writer with synthetic charges, concurrent processes, a restart and a pending charge at the cap. Check completed results survive and the reference scores remain untouched.
- [x] 6.6 Estimate each suite from recorded ledger prices before paid calls. Run `inventory-service` with static checks first, then `python-upgrades`, then paired incremental reads, then the other release suites. At the cap, report every unrun suite with its estimated remaining cost. A capped run never passes. Run only fixture evaluations with `INSPECTION_EVAL_LIMIT_DOLLARS=60` and the one ledger in the design. Record the 39/39 and 97/97 gates, separate Go and Python scores, incremental parity and spend. Retain partial results and list unrun cases at the cap. Never restart the allowance.

## 7. Integration verification

- [x] 7.1 Verify the implementation against all seven spec deltas, run the isolated integration suites, `bash scripts/check-comment-groups.sh --all`, `bun run check` and strict OpenSpec validation. Report any remaining acceptance gaps.
- [x] 7.2 Rebase on main without losing concurrent work. Confirm a clean diff check, repeat checks affected by incoming changes and hand off measured results with suggested Conventional Commit messages. Leave real-repository Inspections to Evan. Never commit or push.

## Recorded results

**Release gate passed.** Full and incremental reads each found 39/39 planted issues and passed 97/97 labels.
All 21 fixtures have finished results. The same 16 passing results remain in place. The gate used each
rerun’s latest result, including its fresh predecessor for an incremental read. All original bars remain in place.

- Inventory passed its four static operations, three clean controls and 7/7 labels in both modes.
  Python Tech Stack passed 5/5 with all three actions and zero extras.
- The first pass returned 38/39 and 96/97 full, 35/39 and 93/97 incremental. Go Quality returned 11/12.
  AI controls now cite the verified model dispatch. Worker checks trace the handlers sharing finite slots.
  Cleanup uses complete import evidence and distinguishes unreachable functions from obsolete behavior.
- The five reruns passed both model-call reads at 12/12 and worker deployments at 5/5 with zero extras.
  Quality identified the unused dependency, then cited a different entry for the same missing module guide.
  Go Quality found all labels but reported two repairs under multiple subjects. Order equivalent entry points
  consistently and assign each repair to one subject. The next incremental pair passed 20/20 with one extra.
  The Go read classified a whole-file split as a misplaced helper, scoring 11/12. After clarifying the
  distinction, Go Quality found 12/12 but exceeded the two-extra limit with three. Require contradictory
  evidence before calling existing root instructions stale. The final Go Quality read passed 12/12 with
  2 extra findings. Independent Go Performance, Security and Tech Stack passed 10/10, 12/12 and 13/13.
- The initial estimate was $53.81 and the first run settled $21.121370. The five reruns were quoted at $8.45
  and settled $7.430938. The two Quality reruns were quoted at $5.20 and settled $4.983137.
  The Go-only retries were quoted at $2.50 and $2.43 and settled $2.422094 and $2.500673.
  The one $60 ledger settled
  $38.458212 across 1186 charges with no outstanding holds, refusals, unpriced target calls or calls
  outside the expected route. No suite needs a top-up.
- A final unpaid plan returned $0.00 with no fixtures left. The rerun retained all 16 first-pass successes
  and all five original fixture revisions and model routes. The two extras on Go Quality concern duplicate
  tracking queries and a rounding rule missing from the guide. The incremental Quality extra concerns a lint
  command with no project or source inputs. The separate effort comparison reported 28 differences across reads.
- The final prompt edits passed 129 focused checks. Prompt publication remains a release step.
- Two simultaneous 345 MB reads completed three runs per kind in an 8 GiB Linux worker container with 450 MB
  idle allowance. The final limiting shares were 41.9% for Performance, 34.2% for Quality, 35.3% for Security and
  43.1% for Tech Stack. Every required process had a measurement. The largest final reader tree used 331.2 MiB.
  A clean Linux build used 216,634,303 bytes of output and 87,455,996 bytes of registry storage.
  The release binary was 9,357,352 bytes. CI image publication remains unchanged.
- Strict validation covered seven capability deltas. Repository preflight passed, with 8,657 passing tests and
  148 skips in the general suite, 140 MCP view checks and one browser telemetry check. The separate isolated
  database run passed all 98 integration tests. The 44 publication cases ran with delivery stubs.
- HEAD matched refreshed `origin/main` at `6d92898f`. No commits needed replay. The staged diff passed
  `git diff --cached --check`. No hosted Inspection, deployment, commit or push ran.

## 8. Release reliability

- [x] 8.1 Verify one finding, related subjects and recovery for duplicate cross-subject evidence.
- [x] 8.2 Verify both worker registrations and the dispatch evidence in full and incremental reads.
- [x] 8.3 Price three independent rounds on the existing ledger and document the two-of-three rule.
- [x] 8.4 Record the nine attempts and apply the release decision without changing prompts.

**Gate failed.** The two-of-three rule failed for the incremental worker read. All nine attempts ran with
Performance v20, Quality v9 and the Quality subject read v6. Each entry below gives labels passed and extras.
The full worker and incremental worker limits were zero extras. Go Quality allowed two.

| Suite | Run 1 | Run 2 | Run 3 | Passes |
| --- | --- | --- | --- | --- |
| Full worker-deploys | 5/5, 0 | 3/5, 0 | 5/5, 0 | 2/3 |
| Incremental worker-deploys | 4/5, 0 | 4/5, 0 | 5/5, 0, partial | 0/3 |
| Full freight-gateway/quality | 12/12, 2 | 12/12, 2 | 12/12, 2 | 3/3 |

The second full worker attempt missed the shared pool and the release interruption. The first two incremental
attempts missed the shared pool at `startJobs`. The third ended partial. All three Go reads reported
`ListRecentEvents` and the rounding omission once each. None reported both subjects for the omission.
The regression test directly exercises that merge.

The nine runs cost $10.767561 against a $9.96 estimate. The original ledger settled at $69.426525 of $85.
No calls were refused or unresolved. The worker failure blocked that release attempt. No real repository Inspection ran.

## 9. Worker evidence and partial reads

- [x] 9.1 Trace each earlier worker attempt from stored usage and frozen inputs before dispatch.
- [x] 9.2 Verify worker evidence in both modes, including static dispatches missing from a predecessor.
- [x] 9.3 Retain a reason on every partial read and test the saved fixture and published report.
- [x] 9.4 Quote and run three attempts per worker mode on the same ledger, retaining every label and extra.

## Worker confirmation

Full **1/3** · Incremental **3/3**. Each mode needs at least two complete passes out of three. Each attempt requires all five labels and zero extras.

| Run | Pool | Archive | Rollout | fast | slow | Extras | Result | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: |
| Full 1 | miss | found | found | clear | clear | 0 | 4/5 fail | $0.451319 |
| Incremental 1 | found | found | found | clear | clear | 0 | 5/5 pass | $0.726302 |
| Full 2 | found | found | found | clear | clear | 0 | 5/5 pass | $0.556812 |
| Incremental 2 | found | found | found | clear | clear | 0 | 5/5 pass | $0.711877 |
| Full 3 | miss | found | found | clear | clear | 0 | 4/5 fail | $0.542846 |
| Incremental 3 | found | found | found | clear | clear | 0 | 5/5 pass | $0.722069 |

Pool means `sharedWorkerPool` at `src/jobs.js:3` in `startJobs`. Archive means `unwatchedQueue` at `src/jobs.js:6` in `runArchive`. Rollout means `deployInterruptsLongWork` at `src/release.yaml:8`. Both clean controls live in `src/isolated.js`.

- **Full 1** `sharedWorkerPool` passed local verification and was absent after guidance.
- **Incremental 1** The predecessor retained the pool. The saved recheck decision was `present`.
- **Incremental 2** The predecessor retained the pool. The saved recheck decision was `present`.
- **Full 3** `sharedWorkerPool` passed local verification and was absent after guidance.
- **Incremental 3** The predecessor retained the pool. The saved recheck decision was `present`.

The quote was $4.05, including the three predecessor reads. The six attempts cost **$3.711225**. The same ledger went from $69.426525 to **$73.137750 of $85**, leaving $11.862250.

Full mode failed the two-of-three rule. Incremental mode passed all three attempts. Release and prompt publication stopped. All six attempts used the same prompts, labels and thresholds. No real repository Inspection ran.

## 10. Evidence for rejected findings

- [x] 10.1 Identify the guidance model on all six worker reads and record the limits of the old receipts.
- [x] 10.2 Store verification, guidance and recheck reasons with locations in private results and fixture output.
- [x] 10.3 Bind model judgments to the kind's finding model and check the serving ID.
- [x] 10.4 Require pinned counterevidence and test both rejection outcomes and the worker controls offline.
- [x] 10.5 Price three full worker reads and a separate 21-suite pass on the existing ledger.
- [x] 10.6 Record the three attempts, every gate result, decision evidence and final ledger balance.

### Initial guidance gate at $100

The three full worker reads passed 5/5 each, with zero extras. The first seven release suites passed.
Incremental Quality scored 20/20 with one allowed extra. A refused reservation blocked the gate. Thirteen
suites did not run. The design records each attempted result, the stored rejection reasons and the
remaining quotes. Release and prompt publication stopped. The ledger settled at $90.901681 of $100.

## 11. Continue the same release gate

- [x] 11.1 Check the three worker results, admitted suites, pinned inputs and spend against the original ledger.
- [x] 11.2 Test that active reservations can settle before the next admission, and that a scored but blocked read still needs a new attempt.
- [x] 11.3 Record the continuation results and apply every existing release bar under the $130 limit.

### Completed guidance gate

The three worker attempts passed. The continuation kept all seven completed results, repeated the blocked
incremental Quality pair and ran the other 13 suites once. Nineteen of 21 suites passed. Full Quality lost
the receipt module in local verification. Go Quality crossed the two-extra limit with three extras. All
clean controls stayed clear. The design records each stage and its refusals. No release or prompt
publication followed. The same ledger settled at $119.240873 of $130.

## 12. Verify the cited evidence before release

- [x] 12.1 Normalize eligible naming groups and identify missing or out-of-module evidence.
- [x] 12.2 Clamp a trailing overrun only against matching pinned text and record the correction.
- [x] 12.3 Match overlapping reports across primary files and explain each separate pair in the private results.
- [x] 12.4 Prove the three cases and their rejection boundaries offline.
- [x] 12.5 Quote and run all 21 suites once from the existing ledger at $160. Preserve all prompts and bars.
- [x] 12.6 Record each verdict and the release decision.

### Fresh evidence gate

All 21 new suites passed on the same ledger, with 39/39 planted issues and 97/97 labels in each main
group. The design records all scores, allowed extras and the difference between live and offline evidence.
The ledger settled at $156.162939. Proceed to the release review. Keep prompt publication after deployment.

## 13. Confirm Opus 5.6
- [x] 13.1 Check prices and add receipt-backed schema, refusal and customer retention recovery.
- [x] 13.2 Prove routing, report notes, safe failures and per-attempt accounting offline.
- [x] 13.3 Price and run the fresh 21-suite gate and the reliability sample. Report fallback frequency.
- [x] 13.4 Complete pre-push checks through manual review and audit names.
