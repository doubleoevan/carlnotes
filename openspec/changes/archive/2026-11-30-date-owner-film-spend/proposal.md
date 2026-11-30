# Date owner-billed film spend

## Why

A November rebuild of an October film adds to the October film row. The owner's November budget and the free-plan cutoff on the day of the rebuild both miss that charge.

## What Changes

- Record each owner-billed first render, replacement render, bookend rebuild, film image, chapter image, and picture animation or planning call in a dated `spends` row. Save the Podcast Episode and its billed owner alongside the amount added to the film.
- Count those rows once as Podcast Episode spend in the UTC month and day of payment. Continue counting costs already on a film at release in its original creation period, including when the same film later incurs another charge.
- Keep the film's running owner cost for display and the Reaper's zero-cost check. Platform-billed renders, images, and animations keep their existing spend writer and attribution.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-video-rendering` records each owner charge alongside the corresponding addition to the film's cost.
- `monthly-budget-cutoffs` counts dated film charges and the pre-release cost of older films in the owner's Podcast Episode spend.
- `daily-spend-cutoffs` applies the same attribution to each UTC day's eligible free-plan spend.
- `scheduled-scans` reports each owner charge under Podcast Episodes and each platform charge under platform spend in the sweep's daily total.

## Impact

The change affects the film cost writers in `packages/pipeline/topicVideo/`, the film schema and spend reads in `packages/db/`, and their tests. An additive database migration preserves existing film costs without a backfill. The implementation updates `packages/db/AGENTS.md` to document the write and the cutoff sums.
