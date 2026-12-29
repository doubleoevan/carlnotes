# Proposal

## Why

A grader treated its own label as part of a Dashboard note. Recent results also show unsupported explanations, unreadable Sources and suggestions that reverse a reader’s choice. Listeners can hear an invented time as advice they should act on.

## What Changes

- Isolate the exact answer for grading and replay the labeled examples and two saved CI runs.
- Improve the seven writers and their checks. Keep existing cases, model separation, rubrics and thresholds. Start with instructions and deterministic checks.
- Verify public Sources through the production read path and distinguish an unreachable test network from a bad suggestion.
- Allow explicit budgets up to $200, keeping the $15 default. Use one $100 record for this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `eval-harness` — Separate answers from the grader's instructions and track paid runs on one ledger.
- `specials-dashboards` — Tell the reader what stood out in the correct time window.
- `topic-post-links` — Ground a shared article's takeaway in the author's claims.
- `topic-chat` — Preserve the reader's intent in suggested replies.
- `source-suggestion` — Return verified suggestions that a reader can use.
- `topic-attachments` — Keep attachment notes within the provided evidence.
- `podcast-episode-rendering` — Check spoken details against each Finding.
- `source-ingestion` — Preserve complete search terms at query limits.

## Impact

The pipeline, its versioned prompts, the shared eval harness and their tests change together. No change to Topic Memory search, database schema or live Inspections is planned.
