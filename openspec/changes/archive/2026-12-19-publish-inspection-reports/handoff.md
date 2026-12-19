# Inspection report handoff

**Ready for review on `codex/add-security-inspection` at base `a3b23736`.** The worktree has the changes. No commit, push, deployment or real-repository Inspection ran. The only production and dev writes to Inspection data were the requested historical recoveries. The cost study used read-only queries.

The report card now survives a partial read. A numeric grade appears only after at least one applicable area finishes. The existing issue list and Fix Prompts stay available. The same controls, layout and spacing show coverage, the estimated amount and one overage line. A monthly Budget shortfall leaves Run available. A customer’s own model authorization and limits still apply.

## Historical recovery

The December pass wrote nine cards, starting with Better Auth. Every row below now has a partial card, available issues and Fix Prompts from the stored fields. No new finding calls, emails or dev recordings ran. A second pass read all nine as already published. Production Redis closed the connection, so the deploy job retries cache invalidation. The current production UI still needs the new reader.

| Environment | Inspection | Kind | Prior status | Stored cost | Finished | Score | Issues | Episode and film |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Production | d00927a4 | Performance | Succeeded | $49.833356 | 2/7 | 88.97% | 20 | Both ready |
| Production | ed6d51a0 | Security | Succeeded | $22.201347 | 0/6 | — | 4 | Both ready |
| Production | 82191827 | Quality | Succeeded | $25.674727 | 0/7 | — | 23 | Retry failed episode and build film on deploy |
| Production | 7ccce35a | Tech Stack | Succeeded | $2.608224 | 1/1 | 99.64% | 3 | Both ready |
| Production | 81016815 | Performance | Succeeded | $208.254766 | 2/5 | 100% | 59 | Both due on deploy |
| Production | 1c0a9130 | Performance | Failed | $32.073961 | 0/5 | — | 16 | Both due on deploy |
| Dev | 347cc1b4 | Tech Stack | Succeeded | $0.001 | 1/1 | 98.30% | 1 | Skipped |
| Dev | 1bc7c6b1 | Performance | Succeeded | $0.448496 | 1/7 | 100% | 0 | Skipped |
| Dev | 3c204701 | Quality | Failed | $121.306281 | 7/7 | 0% | 40 | Skipped |

R2 supplied 16 issues for 1c0a9130. Four needed new rows. Twelve already had later records, which kept their current status. Dev 3c204701 recovered 40 rows. Its seven completed areas had 1,238 counted lines. The normal penalty formula rounded that grade down to zero. A dash means no area was graded. An open issue outside the finished areas cannot reduce the score.

The first production transaction for each of 81016815 and 1c0a9130 rolled back on a foreign key. Filtering events alongside their parent inserts fixed the retry. Better Auth kept its 20 accepted findings and excluded six rejected private reports.

### Unrecoverable dev records

No matching stored finding, finding step or checkpoint survived for Security 0f9271f1 and 9b1cae32 ($0.001 each), Quality 3ce7a9b0 ($0.003) or Performance c5ee1bfd ($6.429289) and 05738d5d ($0). The $104.12 `dev-inspection-fixture-1` Performance record lacked a live Topic or pinned commit. No records were borrowed from another Inspection.

## Verification

The 44-case matrix ran all four kinds against 11 interruptions under Temporal with fixture evidence and local delivery stubs. It exercises comparison, grading, Fix Prompt assembly, episode planning, film handoff and email content. It does not deliver real mail or render a production film. The cases cover subject, recheck, budget, stopped, outage, error, static, size, package, guidance and provider gaps. Each fixture passes its gap into publication. Separate tests exercise the actual retry and failure paths.

- A simulated HTTP 401 exhausted primary retries, used the permitted platform route and completed the workflow with one successful receipt and one delivery of each output. An own-key test rejected every verified model without leaving the owner’s provider.
- A ten-minute simulated outage published at the first failed attempt. The sixth attempt completed the pending step once. The recording child received the interim and replacement requests in order, and one report email went out. The one-hour timeout test kept the partial publication. The pause notice has a separate delivery key.
- The isolated database suite passed 86 tests on disposable Postgres and a local Neon proxy. It verified the interim card stayed readable, the final cursor replaced it on the same Inspection and a repeated fingerprint and its $1 charge remained single. Another interrupted fixture retained one issue and showed **0 of 3 areas finished** with a null score.
- The episode swap preserves the original URL, season and episode number. A new script waits in encrypted storage. A conditional update replaces the chapters and audio. A render test verified the previous film remains ready until the new files replace it and a repeat render skips the new film.
- The published 0.1.0 mobile contract requires a number when a card exists. For that client alone the response omits the unscored card via its existing nullable field and supplies coverage. Current web, mobile and MCP reads and the stored record retain the card with a nullable score. Upgrade the app for the unscored card. No physical mobile device or live inbox was used.

## File selection

The production selector ran on complete tree metadata. CarlNotes was at 8399b004 and Better Auth at 5ba8bb2c3c7aa3797bc0f443ba81eb6b538ee65c. Neither tree had Linguist exclusions. No real Inspection ran.

| Repository | Kind | Files before | Bytes before | Files after | Bytes after |
| --- | --- | ---: | ---: | ---: | ---: |
| CarlNotes | Performance | 4,676 | 20,089,029 | 4,182 | 19,184,599 |
| CarlNotes | Quality | 9,027 | 51,577,092 | 5,691 | 29,577,181 |
| CarlNotes | Security | 9,017 | 51,452,751 | 5,441 | 27,382,908 |
| CarlNotes | Tech Stack | 6,110 | 29,514,177 | 3,778 | 17,933,547 |
| Better Auth | Performance | 1,124 | 6,565,648 | 1,123 | 6,564,934 |
| Better Auth | Quality | 2,361 | 18,787,331 | 1,654 | 14,605,820 |
| Better Auth | Security | 2,358 | 18,779,154 | 1,652 | 14,586,052 |
| Better Auth | Tech Stack | 2,030 | 15,382,818 | 1,073 | 6,310,748 |

Counts reflect the full repository before the per-run size limit. Intentional exclusions appear as grouped counts and do not reduce coverage.

## Cost and elapsed time

The stored Better Auth record contains 485 model attempts and 595 steps. The seven finding sessions ran sequentially. Five broad areas spent $6.91–$6.97 each from a $48.18 guard, despite scopes from 409 to 1,124 files. One tool call opened one path. A turn could contain several calls. Callers already influenced order. The new ordering brings scanner leads forward from the first turn.

| Better Auth stage | Minutes from start | Cost | After deploy |
| --- | --- | ---: | --- |
| Context and snapshot | 0–0.21 | $0.0010 | Pending Evan’s run |
| Seven finding sessions | 0.21–45.47 | $39.9561 | Pending |
| Architecture | 45.48–48.54 | $1.7278 | Pending |
| Verification and guidance, 26 calls | 48.57–73.33 | $7.7136 | Pending |
| Report written | 73.34 | Included | Pending |
| Notes, titles and ranks | 73.36–74.89 | $0.4348 | Pending |
| Episode outline and chapters | 74.91–76.47 | $5.1454 | Pending |
| Speech | 76.48–77.19 | $0.6284 | Pending |
| Film and completion | About 10 minutes for film, 89 minutes overall | Separate media | Pending |

The 30 result receipts totaling $9.8763 include architecture and three enrichment calls. Better Auth had no earlier findings to recheck. Its 26 guidance calls included verification of current findings. The episode has separate receipts. The Inspection ledger totals $49.83, 55% above the $32.12 estimate.

Quality `82191827` recorded 486 attempts and 679 steps, including 17 earlier checks and 33 guidance calls. Security `ed6d51a0` recorded 575 attempts and 709 steps, including one earlier check and four guidance calls. Both show sequential spending and broad areas stopping at similar shares. Tech Stack `7ccce35a` recorded four attempts and 80 steps. Its package shortlist runs locally. It has one area and no independent file sessions to parallelize.

New scoped reads warm the shared instructions with one actual turn, share architecture and the large repository directory, and run up to three areas. A tool call can request up to 12 paths within 200 lines and 16 KiB. Shares follow scoped bytes, and unused money goes back to unfinished areas. Four checks or guidance calls can run at once. The pass guard is twice the quote up to $500. Up to $15 is held for architecture and verification and another $15 for recording. The report email goes out at publication. The film signals completion.

### Cache dollars

| Better Auth area | Files read | Write | Read |
| --- | ---: | ---: | ---: |
| Database queries | 56/532 | $3.8091 | $1.1457 |
| Hot-path I/O | 51/1,124 | $3.5297 | $1.4793 |
| Memory and allocation | 42/1,124 | $3.9701 | $1.3668 |
| Frontend rendering and bundle | 106/448 | $4.2523 | $1.1409 |
| Concurrency and jobs | 72/409 | $3.7770 | $1.1491 |
| AI guardrails | 11/11 | $0.7000 | $0.0551 |
| Worker reliability | 161/161 | $3.2454 | $0.1766 |

The following pairs show cache write and read dollars on fixtures. The first run used the narrower selection before concurrency. The second used the shared prompt and concurrent readers. The final move of the architecture call ahead of the first turn came later. These figures measure fixture behavior only. The calibration command sums cache charges from each Inspection’s model receipts.

| Fixture | Area | Before write / read | After write / read |
| --- | --- | ---: | ---: |
| orders-api | Database queries | 0.1492 / 0.0039 | 0.1399 / 0.0059 |
| orders-api | Hot-path I/O | 0.1556 / 0.0045 | 0.0846 / 0.0076 |
| orders-api | Memory and allocation | 0.1675 / 0.0044 | 0.0873 / 0.0075 |
| orders-api | Frontend rendering and bundle | 0.0796 / 0.0014 | 0.0206 / 0.0026 |
| worker-deploys | Hot-path I/O | 0.1116 / 0.0015 | 0.0935 / 0.0015 |
| worker-deploys | Memory and allocation | 0.1118 / 0.0015 | 0.0353 / 0.0027 |
| worker-deploys | Concurrency and jobs | 0.0984 / 0.0015 | 0.0293 / 0.0027 |
| worker-deploys | Worker reliability | 0.1663 / 0.0039 | 0.1026 / 0.0077 |
| quality-store | Duplication | 0.2578 / 0.0104 | 0.1730 / 0.0050 |
| quality-store | Cleanup | 0.2723 / 0.0107 | 0.1429 / 0.0093 |
| quality-store | Structure | 0.2714 / 0.0106 | 0.1443 / 0.0059 |
| quality-store | Naming and comments | 0.2950 / 0.0160 | 0.1878 / 0.0177 |
| quality-store | Consistency | 0.2541 / 0.0103 | 0.1243 / 0.0058 |
| quality-store | Conventions | 0.2752 / 0.0107 | 0.1336 / 0.0058 |
| quality-store | Agent readiness | 0.3123 / 0.0190 | 0.2010 / 0.0147 |

### Calibration from stored usage

| Inspection | Kind | Original quote | Actual | Scaled full read | Weight | Minutes to report |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| d00927a4 | Performance | $32.12 | $49.83 | $338.96 | 0.25 | 73.34 |
| 82191827 | Quality | $13.97 | $25.67 | $1854.12 | 0.25 | 57.00 |
| 9aa6d799 | Quality | $268.82 | $15.18 | $15.18 | 1 | 34.82 |
| e558d6fc | Quality | $190.53 | $55.51 | $55.51 | 1 | 102.65 |
| ed6d51a0 | Security | $15.53 | $22.20 | $584.29 | 0.25 | 35.29 |
| 664007c3 | Security | $117.68 | $12.92 | $12.92 | 1 | 18.26 |
| 7ccce35a | Tech Stack | $5.00 | $2.61 | $2.61 | 0.25 | 10.39 |
| 43d01e8d | Tech Stack | $302.01 | $2.18 | $2.18 | 1 | 13.76 |
| e88a2428 | Tech Stack | $40.57 | $1.05 | $1.05 | 1 | 3.16 |
| 069918e0 | Tech Stack | $5.00 | $1.12 | $1.12 | 1 | 3.11 |

For each unfinished area the script averages two projections. One multiplies cost per file opened by eligible files. The other multiplies cost per byte opened by eligible bytes. It keeps the higher of that average and the actual cost. Bytes describe whole files opened, including files read in part. Older records without byte evidence use file counts. An entirely unread area borrows the projected byte rate of other areas on that run. An unsupported projection gets zero weight. Tech Stack’s bounded package work counts as fixed.

The fit counts the initial cache write once per area and separates fixed charges from area spending, normalizes variable spend to the reference model and gives a completed read four times a projection’s weight. The command prints suggestions and never writes configuration. Pass multiple IDs to fit a cohort. It reads saved snapshots, usage, steps, checkpoints and model receipts. It never requests a checkout.

| Kind | Fixed | Per MB | Script share of fixed work |
| --- | ---: | ---: | ---: |
| Performance | $10.64 | $50.01 | $5.15 |
| Quality | $9.55 | $15.85 | $0.70 |
| Security | $1.98 | $9.25 | $0.09 |
| Tech Stack | $1.54 | $0.00 | $0.02 |

The minimum is $5. Performance has just one scaled sample. The corrected preview at the saved Better Auth sizes is **$338.96**. The first prompt cache fill counts once per area. The default price already covers overlap between areas, so the preview applies it once to the selection. The fit uses stored Inspections only. On two small Performance fixtures, finding costs fell by 29.6%. If that saving carries over to all variable work here, the full read would cost about $242 ($10.64 fixed plus 70.4% of $328.32). The estimate keeps the measured rates until a new large run can confirm the saving. Quality and Security have large outliers.

## Fixture evidence and routing

The shared ledger recorded **$49.855466 of $60** with `INSPECTION_EVAL_LIMIT_DOLLARS=60`. All model evaluations used fixtures. The full suite measured file selection before concurrency. The later comparisons sampled three fixtures with concurrency and batched reads. They did not repeat the entire suite or measure the final architecture ordering.

| Fixture | Standard | Primary routes |
| --- | ---: | ---: |
| orders-api | 6/6 | 6/6 |
| inventory-service | 6/7 | 7/7 |
| shop-monorepo | 7/7 | 7/7 |
| model-calls | 12/12 | 12/12 |
| worker-deploys | 3/5 | 5/5 |
| quality-store | 20/20 | 20/20 |
| security-portal | 20/20 | 20/20 |
| Tech Stack npm | 20/20 | 20/20 |
| Release checks | 94/97 | 97/97 |
| Go Performance | 10/10 | 10/10 |
| Go Quality | 11/12 | 12/12 |
| Go Security | 12/12 | 12/12 |
| Go Tech Stack | 13/13 | 13/13 |

The standard suite cost $13.12 and recovered 36 of 39 planted issues. Primary routes cost $25.83 and recovered 39 of 39. None of the release findings were flagged or unlabelled. Fix effort matched 27 of 39. Go Quality returned one duplicate. Security stayed on Opus. Tech Stack shortlisted packages locally. The broad areas kept independent reads.

### Same saved evidence, different verification and guidance routes

| Fixture | Read cost and seconds | Fable cost, seconds, planted | Opus cost, seconds, planted |
| --- | ---: | ---: | ---: |
| orders-api | $0.6222, 53.20 | $0.5658, 50.17, 3/3 | $0.1631, 32.06, 3/3 |
| worker-deploys | $0.6313, 200.65 | $0.4843, 45.52, 3/3 | $0.2314, 37.89, 3/3 |
| quality-store | $2.2568, 164.39 | $3.6055, 316.41, 10/10 | $0.7214, 105.30, 9/10 |

Both routes guided every accepted issue. Each missed two effort labels on worker-deploys and five on quality-store. Opus lost one Quality finding. The earlier fixture times were about 118, 276 and 458 seconds. The later read plus Fable guidance took 103, 246 and 481 seconds. The stages and outputs differ. Quality took longer on this sample.

On the shop fixture, the existing Haiku title route supplied two of two titles for $0.000146. Fable and Opus each added three field notes and retired none for $0.07344 and $0.02762. Both produced two outline titles for $0.06154 and $0.02169. Both produced a valid chapter suggesting batching for $0.31471 and $0.10536. These comparisons lack a separate semantic evaluation of Fix Prompt quality across all kinds. The existing routes remain in place. Fable leads finding work where allowed, and Opus leads Security.

## Corrections from the final review

| Finding | Change |
| --- | --- |
| Succeeded reads with no grade, interrupted reads with no output, stale badge and trend | Publish each read’s own card, grade only finished applicable areas, and compare matching coverage. Keep the complete baseline for incremental planning. |
| Repeated subject headings, internal keys and misleading first-read rechecks | Use one heading, display names, measured file counts, and separate current unverified issues from earlier checks. Retain the name Audit log. |
| Monthly cutoffs at 80% and 100%, scheduled funding checks, missing prices and high quotes could block starts | Show a reminder across manual, first and scheduled starts. Fall back to the kind estimate. Apply the pass guard during execution. Leave other product cutoffs and customer-key safeguards intact. |
| Performance script amounts copied to other kinds and an outdated 1.5× guard | Set separate stored rates for all four kinds and a 2× guard within the pass limit. Keep recording charges for work still performed. |
| Paths treated as evidence just for evals, test verification or documentation | Remove `isPackageEvalFixturePath`. Filter by relevance and Git attributes before measuring, using file rules 5 for Performance, Quality and Security, and 8 for Tech Stack. Count intentional exclusions separately. |
| Tech Stack scope confused with updating dependencies | Keep adoption, replacement and package review Fix Prompts. Keep production call-site searches, manifests, lockfiles and configuration. No active patch download, sandbox execution, patch testing, version bump, Runta, Renovate or sandbox charge was needed. |
| Similar words with live uses | Retain Fixed for issue history, version comparisons for package ordering, Git change metadata for incremental reads and Temporal patch identifiers for replay. Found no active “Fixed with test changes” or “Can't fix” delivery path. |
| Earlier policy still described in rules, help text and specs | Update agent guidance, domain terms, limits and Inspection help, telemetry, and six active OpenSpec deltas. Leave archived changes untouched. |
| Email waited for media and public issue lists stopped at five | Link every available Fix Prompt from its existing row. Use the existing permission-checked endpoint, which returns JSON. The Topic links point to the players while recording is pending. Pinned source links remain on the report and as email fallbacks. |
| Old film polling and replacement races | Signal completion on new workflows. Retain replay behavior on earlier histories. Publish a replacement recording on the original episode and conditionally replace the film. |

## OpenSpec verification

All four groups passed `bun run check` in sequence. The main suite passed 8,524 tests after recovery, 8,526 after file selection, 8,531 after the cost changes and 8,536 on the final run. The last run skipped 135 tests and had zero failures. Each preflight also passed 140 MCP browser checks and one browser telemetry check. Strict OpenSpec validation, comment groups and the edit checks passed. The isolated 86-test database run was separate. The longer chaos suite was outside this run.

| Area | Implementation and evidence |
| --- | --- |
| Recovery | `backfillInspectionReports.ts` and `recoverInspectionEvidence.ts` restored six production and three dev reports. Repeating the pass found all nine already published. Missing production media and cache refresh await deployment. |
| Partial and stopped cards | `compareInspectionFindings.ts`, `inspectionReportCardRead.ts` and the shared card and badge apply comparable coverage and omit unearned grades. The 44 publication cases and database tests cover delivery and replacement. |
| File selection, estimates and limits | `inspectableFiles.ts`, `inspectionEstimates.ts` and `inspectionSubjectPool.ts` establish selection, rates and scope allocation. Tree counts, read fixtures and projection tests check behavior. |
| Starts and monthly Budget | API, worker and plan checks retain access and payer validation. Tests cover low funds, quotes over the pass limit and queued execution. |
| Mail and media | `runInspection.ts`, `inspectionEmailContent.ts` and `inspectionRevision.ts` implement early delivery and replacement. Workflow tests cover provider recovery, one report email and separate recording. A two-chapter fixture film rendered and played with chapter markers. |

## Release boundary

The deployment migration runs `inspection-reports:backfill --apply --media`. In production, confirm the Topic and badge caches refresh and the episode and film finish for `82191827`, `81016815` and `1c0a9130`. The updated worker submits pending production media from stored evidence on its next sweep. No dev recording or backfill mail should be sent. A production release is outside this worktree change.

## Suggested commits

1. `fix(inspections): recover paid findings and publish partial reports through interruptions`
2. `fix(inspections): select relevant files before estimating and reading`
3. `perf(inspections): share read costs and calibrate estimates from stored usage`
4. `docs(inspections): align reporting and Budget guidance across clients`

## Evan’s Better Auth Performance run after deployment

- [ ] Save **Estimated** and the start time. Run the full read once. Check the report card, badge, issues and Fix Prompts. Expect a score only if an area finished.
- [ ] Check **Areas Carl didn't finish** appears once with each area's name and file counts. Check current unverified findings separately from earlier ones.
- [ ] Verify one report email links the Fix Prompts, episode and film. Confirm the episode plays before the film finishes and the film plays afterward.
- [ ] Compare actual spend with the estimate, targeting a difference of 25% or less. Compare elapsed time through film readiness with 89 minutes. Record stage times and cache costs.
- [ ] Substitute the new ID and compare the original quote, actual spend, scaled complete read and suggested constants.

```sh
doppler run --project carlnotes --config prd -- bun run inspections:calibrate INSPECTION_ID
```
