# Tasks

## 1. Baseline and controls

- [x] 1.1 Incorporate Evan’s review. Audit the five affected eval areas and available misses. Record trace gaps, prompt versions, case groups and gates in the eval notes.
- [x] 1.2 Pin shared inputs and labels in isolated Postgres fixtures with a local proxy. Test refusal of any unverified destination and document setup in evals/README.md.
- [x] 1.3 Capture original IDs, prompts, ordered calls, answers, citations, scores, queries and costs on the same inputs. Verify replay parity and meter approved calls under one budget.

## 2. Topic Memory selection

- [x] 2.1 Factor scoped Drizzle reads and document permissions. Test revocation, invite activation, wrong Topic, hidden Findings, rater loss, rejected and pending rows, private notes and replacement chains. Check inherited price links, rewrites and conflicting evidence.
- [x] 2.2 Separate ranking from formatting. Test relevant and forbidden IDs, stable ranks, duplicate groups, conflicting dates, distractors and bad vectors. Record frozen thresholds and update module guides.

## 3. Topic chat

- [x] 3.1 Reuse the question vector and register versioned fenced prompts. Test older evidence, current conflicts, missing links, empty and failed reads, injection, spoken replies and exact token boundaries.
- [x] 3.2 Bind searchTopicMemories separately from edits. Test viewer and editor calls, exact terms, dates, explicit history, partial pages, revocation, deduplication, parallel limits and pending previews with no saves. Distinguish first and last observations, exhausted and already delivered results.
- [x] 3.3 Verify ordered records, persistence, replay and spend on success, retries, abort and failure. Revoke during generation and prove delivery, suggestion and history boundaries. Assert unchanged web fees, unrelated chat modes, MCP and public contracts.
- [x] 3.4 Update chat docs, registry fallback, smoke coverage and telemetry coverage. Check emitted counts and sanitized errors on web, mobile and API. The local client suites and server event assertions pass. The iOS simulator and Android emulator rendered isolated signed-in turns, checked the saved history and lost access after revocation. Each delivered four events to a local PostHog receiver. Check production ingestion after release.

## 4. Scan review

- [x] 4.1 Preserve vectors through deduplication and batch selection by Resource ID. Verify both orders, both tiers, rank beyond 20, no carryover, UTF-8 bounds and query counts as batches grow. Measure CPU, memory and p95 at 100, 1,000 and 10,000 rows.
- [x] 4.2 Test labeled repeats and changes, sender isolation, excerpt validation, missing vectors, failed reads, retries and spend. Assert unchanged Topic prompt, gate, cache, discovery and deduplication.
- [x] 4.3 Update Scan guides and telemetry coverage. Check worker traces, PostHog counts, timing, costs and redaction against recorded outcomes. Local stage projection, scoring receipts and redaction checks pass. Captured the actual selection and scoring spans with an in-process Langfuse tracer. Verified the worker’s existing Scan event counts against fixture outcomes. Check production ingestion after release.

## 5. Evaluation

- [x] 5.1 Extend production-path providers and TypeScript checks with pass, fail and boundary controls. Register prompt coverage and fingerprints for writers, dependencies, tools, fixtures and graders. Run bun run check:eval-coverage and bun run eval:status.
- [x] 5.2 Calibrate any changed binary judge against separate human labels. Document examples, held-out rates, sample sizes, disagreements and manual review gaps.
- [x] 5.3 Run approved metered comparisons and document separate original and added gates, paired metrics, first misses, feedback effects, formatting losses, typical and worst spend, holds and unrun work. Verify zero disclosures and limit violations.

## 6. Integration and review

- [x] 6.1 Fetch main and incorporate 68.2-a refinements. Reconcile registry, coverage, fingerprints and docs with c and d. Compare preserved cases, edit safeguards, recordings and grader changes.
- [x] 6.2 Refresh changed baselines and rerun affected checks, coverage, status, OpenSpec validation, comment checks and bun run check. Record client and server QA and unresolved failures.
- [x] 6.3 Verify OpenSpec and run ship through step 12. Review all names. Deliver logs/ship-report.md and logs/ship-for-review.md for Evan before archive, commit or push.

- [x] 6.4 Guard partial history before delivery, exercise alternative questions and unsafe answers, and verify search limits.
- [x] 6.5 Reconcile accumulated requests and agreement holds. Check concurrent admission against the existing monthly limit.
- [x] 6.6 Compare the eight misses with the pinned baseline and the integrated 68.2-a eval changes. Preserve separate gates and retain measured failures.
- [x] 6.7 Separate partial coverage from current answers and planning. Compare streamed, completed and saved replies with empty, small and overflowing backgrounds.
- [x] 6.8 Check ordinary sentences before delivery. Test the first sentence against a delayed writer and protect genuine history and mixed answers.
- [x] 6.9 Isolate replay URLs, verify concurrent histories, and add the seven answer fixtures without changing the held-out comparisons.
