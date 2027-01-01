# Proposal

## Why

The Performance Inspection of December 31 judged all 1,658 leads of the CarlNotes repository for $636. Then an error
ended its double-checks: the rechecks of earlier issues and the second checks of new ones. The release of that morning
kept a finished read only if no check was missing. So the Topic has no baseline of its current model, and the next start
would read the whole repository again for $450 to $480.

Every verdict and issue of that Inspection is saved, and a new start can use it until January 7. But the branch has
newer commits, and only an interrupted read is continued on its own commit. A finished read with missed checks doesn't
count as interrupted.

A test of this case showed three more faults in an Inspection that continues another one:

- It reopens an issue that was marked fixed after the first one started, although it reads code from before the fix.
- It keeps the gap for missing fix guidance even if it made every missing double-check, so its report can't become
  complete.
- It gives areas without files a score of 100% if the read before it was finished.

## What Changes

- A finished read that stored no baseline and misses only double-checks is continued on its commit, for seven days after
  its start. No lead is judged again. The missing double-checks are made, and the read becomes the baseline.
- An issue that was marked fixed after the first Inspection of such a chain started stays marked. The next Inspection of
  a newer commit judges it.
- The report names missing fix guidance only if a double-check still gives none. A saved answer is used again without
  a charge.
- Areas without files stay without a score.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings` covers which reads are continued, which double-checks are still made and which marks stay.

## Impact

One stored report fits the first rule, the one above. Since 3:30 PM on December 31 a finished read is kept as the
baseline even if double-checks are missing, so new reports don't need this rule.

| The next Performance start | Before | After |
|---|---|---|
| Cost | $450 to $480 | about $18 |
| Commit of the report | the newest one | `aeca30da` of December 31 |

The start after it is a small one in both cases. After this change it reads what changed since `aeca30da`.

No prompt, model, price, schema, database column or workflow step changes, and every saved verdict stays valid.
