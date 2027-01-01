# Proposal

## Why

One changed guide cost a whole Code Quality Inspection. In the CarlNotes repository 42 of the last 59 pushes changed a
guide, and a full read asks all 5,565 leads again, for about $450.

Two rules caused it. The identity of the read included the text of every guide, so any changed guide turned the next
small Inspection into a full read. And a verdict depended on every guide that applies to the judged file, 245 files on
average, although its judge is shown the first lines of a few. So even a small Inspection would have asked every lead
again.

## What Changes

- The identity of a Code Quality read names each guide with its folder, not its text. A changed guide asks for a small
  Inspection. An added, moved or removed guide still asks for a full read.
- A verdict depends on a guide up to the last line that its judge was shown. It no longer depends on a guide without a
  shown line.
- The evidence of a second check covers the 12 guides that its request shows, and no other guide.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `quality-inspections` covers which guide lines a verdict and a second check depend on, and the read after a changed
  guide.
- `inspection-findings` names the hash that a verdict keeps for a guide that was shown in part.

## Impact

A verdict depends on 9 files on average instead of 245. After an average push, 1% of the verdicts are outdated because
of a guide instead of 58%. After a week of pushes it is about half instead of all, because the first lines of a module's
guide change too. A small Inspection still asks every lead about a guide itself, because it always selects the guides,
and its quote still counts nearly every lead.

No message to the judge and no request of a second check changes by a byte. Verdicts from before the change keep all
their guides, so the first small Inspection after a changed guide asks their leads once more. A Code Quality Topic with
a finished read from before the change gets one more full read.
