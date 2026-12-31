# Proposal

## Why

Carl may give a valuable Resource a low first score and never explain it to the reader. Before launch we should test what actually reaches the Topic, while we still have a choice between one full judgment and two passes.

**Approved cumulative limit — $390.** The initial $290 approval was extended by $100 for the matched Memory replay, reversed judgments, suite refresh, retries and reservations. Plan for $252 of measurements plus $38 for retries, disputed charges, fixes and checks after taking in main. One private `EVAL_BUDGET_NAME=improve-fireworks-model-selection` record covers the entire change. Phase 1 costs $0. The extra $190 above $100 buys independent labels, three repeats across more Topics, blind review of the explanations, end-to-end tests, serving comparisons and room to verify the winner. The [cost table](design.md#paid-evaluation-budget) gives the counts and rates. This approval covers no change to a production limit or plan.

## What Changes

- Measure the current MiniMax M3 → GLM 5.3 pair, the strongest tested pair and GLM 5.3, GLM 5.4 and MiniMax M4 each scoring alone. Screen all first passes and every pair on the same inputs. Take all three single passes through confirmation.
- Separate missing a full review from losing a Finding. The current eval uses 0.6 as a keep decision. Production can save a lower score and later prune by rank. Count both outcomes, including safety, duplicates, top results, corrections, cost limits and deferrals.
- Keep the 108 original labels. Add a private, read-only sample from Evan's public Topics, blind independent model labels, and separate stress cases. Pin and calibrate graders before comparisons. Compare each workload to its own incumbent.
- Verify provider settings and charges through an isolated proxy. Measure Standard and Priority under matched load and investigate the reported December 28 overloads.
- Choose quality first. Prefer one pass within two points on both delivered F2 and precision, including a tie up to $0.15 more per full Scan. Resolve uncertain pair leads once on fresh Topics. Deliver only the selected path. Keep inexpensive routes where they serve readers well.
- Retire the three unused OpenCode aliases after checking dependencies. Keep MCP, project tooling and history intact.

## Capabilities

### New Capabilities

- `model-routing` — Assign a verified deployment, settings, payer and cost to each workload, with one release, first-day checks and tested recovery.

### Modified Capabilities

- `curation` — Select one scoring policy by delivered Finding quality and preserve ranking, state and accounting.
- `resource-safety` — Require safety in the relevance decision even without a first pass. Keep link publication screening.
- `eval-harness` — Pin graders, label independently, replay all stages and compare quality, reliability and spend.
- `prompt-authoring` — Request the explanation according to the scoring task.
- `topic-memories` — Use identical selected evidence in every pass and preserve Memory eligibility.
- `source-suggestion`, `topic-images`, `personal-source-summaries`, `topic-chat` and `podcast-episode-rendering` — Specify each writer's job independently of a fixed price tier. Retain its permissions, constraints and checks.
- `user-auth` — Resolve conflicting search billing instructions in favor of the Scan owner's existing key.

## Impact

The change reaches LiteLLM, OpenCode, model factories and prompts, review, search, chat, worker and API cost records, evals, tests, documentation and telemetry. No public API change or migration is planned. Keep Qwen3 Embedding 8B and normalized 1,024-wide vectors, Inspection choices and routes, Security chat, customer connections, speech, image and video providers and existing limits. No production experiment, purchase or deploy. After approval, stop at ship step 12 before archive, commit or push.
