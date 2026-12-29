# Design

## Context

The first push scored 3/10 on Dashboard notes, 21/22 on chat tools and 6/7 on podcast scripts. The saved CI answers identify an empty note, a made-up save and copied speech.

## Goals / Non-Goals

Fix these three failures in the paths users receive. Keep the Dashboard wording, the rubrics, all existing cases and every target. Leave unrelated misses alone. No deploy or production data access is needed.

## Decisions

- Reject empty output inside a paid attempt. Check the allowance before retry and preserve valid fields from a partial batch. Share the same daily spending limit across writers.
- Compare the same ten inputs three times per writer under the existing rubric. Record case groups, times, errors, blanks and actual writing cost. Prefer the cheapest writer that meets both 90% thresholds. If none clears, compare total passes, then costs. Keep trial outputs local and save the chosen result. Compare the same saved outputs with one independent grader. Leave the 90% thresholds unchanged. Store the regrade separately from live measurements. Reserve a bounded cost for each in-flight request and release the unused amount on verified usage. Keep the full reservation when usage is unknown. Count retries within the same $2 UTC day and six-attempt subject limit. Run scheduled public windows first. Start snapshots and retention 15 minutes after midnight UTC even if the public build is delayed. Keep subject spending closed until the public build finishes. A daily job lease protects the Redis balance from reinitialization after data loss.
- Use current tool results for claims of a new save. Respect previous saves and current settings when answering follow-ups. Ignore passive language, product reports and lists. Check what reaches the reader as well as what gets stored. Freeze an unrelated example before changing delivery.
- Compare a draft with the stored text of the Finding’s Resource before accepting speech. Ignore punctuation and case, keep attributed quotes and names, and use the existing rejection and repair limits. Flag 12 consecutive words and report all affected chapters in one rewrite request. Keep the existing last-draft repair limits.
- A direct build-tool dependency pins the vulnerable transitive version. Use the smallest override fixing both advisories. Inspect the exact run in both themes and sizes before approving only the two requested stories.

## Risks / Trade-offs

False positives could censor honest discussion or quotations. Test negatives, failed saves, and ordinary factual matches. Stochastic misses remain visible. Stop paid work at $8 including reservations. Local UI comparisons use the downloaded CI images.

## Migration Plan

No schema migration. Production prompt bodies remain unchanged. Deployment and any later registry sync require a separate decision. Revert the affected code, metadata and dependency pin together if needed.
