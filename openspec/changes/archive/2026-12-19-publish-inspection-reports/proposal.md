# Publish every Inspection report

**Proposal for Evan’s review · December 18, 2026**

## Why

An Inspection reports what Carl found. Fix Prompts are the product. The episode and film show the evidence. Owners still get their findings, Fix Prompts, report card, episode, film and email. An incomplete report shows coverage and the issue count. A numeric grade appears only when at least one applicable area finishes.

Better Auth Performance `d00927a4` spent **$49.83 against $32.12 estimated** and took **89 minutes**. The owner received 20 issues with guidance, an episode, a film and email. The report card was null and the badge stayed pending. The stored cursor contains 20 accepted findings. Six other private records were excluded and must stay excluded. The current comparison explicitly drops the grade on partial reads. The API also filters out those reads.

The stored file counts show why the report needs coverage next to its score.

| Area | Files read |
| --- | ---: |
| AI guardrails | 11 of 11 |
| Worker reliability | 161 of 161 |
| Database queries | 56 of 532 |
| Hot-path I/O | 51 of 1,124 |
| Memory and allocation | 42 of 1,124 |
| Frontend rendering and bundle | 106 of 448 |
| Concurrency and jobs | 72 of 409 |

Two older failed reads also have recoverable work in R2. Production Performance `1c0a9130` has 16 findings. Development Quality `3c204701` has 40 and cost $121.31. These are inventory counts before recovery.

## What Changes

### Group 1 · Recover and publish reports, steps 0–2

**Recover historical work first.** Start with Better Auth. Look back to December 1, 2026 on production and dev across Performance, Quality, Security and Tech Stack. Include succeeded Inspections missing a card and failed or stopped Inspections that never published. Match evidence to its original Inspection, Topic and commit. Check stored findings, private reported findings, finding steps, the Postgres cursor and encrypted R2 checkpoints. Honor exclusions and owner decisions. Never recreate a deleted Topic or overwrite a newer judgment.

Use the same Topic lock and grade calculation as live publication. Insert missing findings once, preserve charges and timestamps, and assemble Fix Prompts from stored fields. Invalidate Topic and badge caches after commit. Retry missing production recordings and films independently under stable workflow IDs. Skip dev media and all backfill mail. Run during deployment and verify a second pass adds no findings, charges, deliveries or recordings. List each result by ID, previous status, kind, cost, score and delivered items. Give a reason for every paid read with no recoverable work.

**Publish through interruptions.** Retry failures with backoff, try a compatible fallback, then pause and resume automatically. Continue independent work throughout. Record a gap for the part that remains unavailable. Stop ends new finding calls and lets publication finish. An optional cache, archive or checkpoint failure cannot discard a paid finding. Keep evidence and the corresponding charge together. If comparison fails, insert accepted findings without inferring fixes.

**Keep provider choices private.** On platform funds try the next model the kind allows or another compatible route. An owner’s key stays with that provider. Never send code to an unchosen provider. Retain unsettled receipts to avoid paying twice. Name the model that actually did the work. If all routes fail, keep the checkpoint, send one actionable notice, and publish an interim report with Fix Prompts and media within minutes. Resume automatically on the same Inspection and replace the interim publication in place. If access never returns, retain the partial report.

**Explain the score.** Grade finished applicable areas only. Mark each unfinished area incomplete and keep its findings available. Exclude areas with no applicable evidence from the denominator. Show the partial score on the badge and report, for example **Partial: 2 of 7 areas**. Compare scores only when the same areas were graded under comparable coverage. Keep the last complete read for incremental planning. If no area finished, store the card without a score or trend. Show **20 issues · partial** on the badge and **0 of 7 areas finished** on the report with its findings and Fix Prompts.

Use one heading, **Areas Carl didn't finish**, followed by rows such as **Database queries: 56 of 532 files**. Use the shared display names across web, mobile, email, MCP and the Audit log. Mark unchecked current issues unverified and say **Some issues weren't double-checked**. Reserve **Earlier issues awaiting verification** for previous findings. Keep private paths out of public summaries.

Keep existing components, layouts and spacing. Change only copy, labels and values. Add no controls or additional steps.

**Allow starts.** Use kind defaults on estimate failure. Show a single overage line and keep one Run button for the full read. Finish the report even after the Budget is crossed. Queue work when slots are busy and show the wait. Preserve repository access, billing identity and privacy checks.

**Acceptance gate.** Exercise all four kinds against subject, recheck, budget, stopped, outage, error, static, size, package, guidance and provider gaps. Each of the 44 cases checks the seven outputs. Exercise a rejected key followed by a successful permitted route, and all routes failing followed by interim publication and automatic recovery. Verify mail deduplication, retry safety and cross-client copy. Run the full preflight.

### Group 2 · Select relevant files, step 3

Use one selection policy before quoting, limits, snapshots, mapping and subject reads. Skip design and spec trees, evals, benchmarks and results, examples, prose, generated or vendored files, excluded Git attributes, media, dumps, snapshots and editor or agent worktrees. Count intentional exclusions by group in the report and Audit log. They never reduce coverage.

| Kind | Evidence to keep and why |
| --- | --- |
| Performance | Runtime paths and configuration that affect the existing performance checks. |
| Quality | Source, rulebooks, root and selected-module READMEs, Knip configuration and tests for areas that grade them. |
| Security | Source, templates, configuration and tests where existing checks require them. Keep delivery private. |
| Tech Stack | Manifests, resolution lockfiles, tool configuration and production call sites. Assess test-only dependencies from declarations and configuration. |

Bump the affected file rule versions. Count files and bytes before and after using offline trees for CarlNotes at HEAD and Better Auth at `5ba8bb2c3c7aa3797bc0f443ba81eb6b538ee65c`. Verify planted recall for every kind and rerun preflight.

### Group 3 · Improve cost, delivery time and estimates, steps 4–7

1. Check stored model calls, steps and subject usage against the reported bottlenecks. Allocate by scope bytes, carry unused funds forward, reserve rechecks separately, batch paths within a line limit and read likely evidence first. Keep the quote soft. Derive a runaway limit from historical costs, at least twice the estimate subject to the kind’s pass limit. Always publish at that limit.
2. Warm a shared cached prefix once for instructions, architecture and the map. Place area-specific text after the breakpoint. Use bounded concurrency with per-area checkpoints, usage, settlement and resume. Share broad reads only if measured recall holds. Keep Tech Stack’s package workflow where there are no independent subject sessions.
3. Publish the report immediately after comparison. Send one report email linking Fix Prompts, episode and film page. Publish the episode before the film and signal completion instead of polling every two minutes. Keep the single pause notice separate.
4. Retain Fable as first choice for finding work and Opus for Security. Compare cheaper verification, guidance, title, field-note and script routes on fixtures. Change a route only where verification accuracy and Fix Prompt quality hold.
5. Calibrate from stored usage only. Use Better Auth’s recorded steps and usage plus recent Quality, Security and Tech Stack records. Separate fixed work. Scale unfinished areas by cost per file and byte read and weight complete reads more heavily. Show the original quote, actual spend and scaled complete-read cost together. Show one price labeled **Estimated**. Provide a read-only command to compare a finished Inspection’s quote with actual spend and print suggested constants. Rerun preflight.

### Group 4 · Remove obsolete assumptions, step 8

Check production code, tests, fixtures, copy, docs, rules and active specs. Remove obsolete patch verification, sandbox, version bump, outcome and download assumptions. Keep legitimate finding lifecycle statuses and active costs. Move fixture-only exceptions out of production. Tech Stack recommends adopting features, replacing packages and reviewing package changes through Fix Prompts. List each correction and rerun preflight.

## Capabilities

### New Capabilities

- `inspection-recovery` restores paid evidence and delivers reports across interruptions.

### Modified Capabilities

- `inspection-report-cards` grades comparable areas and explains gaps.
- `inspection-read-planning` selects relevant evidence and estimates the complete read.
- `repository-inspections` and `monthly-budget-cutoffs` keep starts available over Budget.
- `email-delivery` releases report mail before recording.

## Impact

The change covers the worker, pipeline, Drizzle reads and writes, release job, API, MCP, shared web and mobile components, badges, email, telemetry and agent instructions. Keep existing Temporal histories replayable. Log counts, durations, route identifiers and cost without exposing source or credentials.

**Execution limits.** No real-repository Inspection starts on production or dev. Evan owns the post-deploy Better Auth run. No Tech Stack production run is required. All fixture evaluations share one ledger with `INSPECTION_EVAL_LIMIT_DOLLARS=60`. No commits or pushes. Report measured historical, fixture and post-deploy results separately. Leave post-deploy comparisons unmeasured until Evan runs the Inspection.

## Evan’s Better Auth checklist after deploy

- [ ] Check the score, badge and coverage match. Each unfinished area appears once with the correct file counts. Open a Fix Prompt from an unchecked issue.
- [ ] Confirm one report email arrives, its links work, the episode plays and the film appears without holding up the report.
- [ ] Compare actual cost with **Estimated**. Target an absolute difference of 25% or less.
- [ ] Compare elapsed time with 89 minutes and check the stage and cache costs.
- [ ] Replace `INSPECTION_ID` with the new ID and run the read-only command.

```sh
doppler run --project carlnotes --config prd -- bun run inspections:calibrate INSPECTION_ID
```
