# Proposal

## Why

A full Inspection of our own repository reported 279 issues, and 94 of the 255 that needed a second check got none. The
report says "Partial", and 34 of the 94 count as high impact. 192 issues show a long sentence instead of a title.

Two fixed amounts cause this. The architecture read and all checks share $15, however many issues there are. The title
step makes one call for at most 100 issues. The reservation still had several hundred dollars left.

A refused check also ends more than itself. At the end of the allowance the error stopped the whole step, so the stored
issues got no fix guidance and the proof tests did not run.

## What Changes

- Let the allowance grow with the issues to check: $15 as before, and 15 cents more for each issue. The reservation
  stays the upper limit, and the architecture read keeps its $5.
- Raise the allowance of an Inspection that already runs, at its next step.
- Check critical issues first, then the ones that an earlier Inspection left unchecked, then the rest by impact.
- Leave a check that no longer fits the allowance to the next Inspection, and go on with the step.
- Write the titles in batches of 100 until every issue had its turn. Save each batch before the next.
- Include the expected checks in the first estimate of a Topic, and the checks that the last report left undone in the
  next one.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings` covers the allowance, the order of the checks and the title batches.
- `inspection-read-planning` covers the checks in the estimate.

## Impact

The change covers the finding step, the recheck step, the title step and the estimate. No prompt, question, model,
saved field, workflow step or database column changes, so an Inspection that runs during the release keeps its answers.
