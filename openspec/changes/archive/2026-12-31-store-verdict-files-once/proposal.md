# Proposal

## Why

An Inspection saves its position after every paid answer, and the position holds every verdict made so far. Each verdict
kept its own copy of the names and hashes of all files that it depends on. In a Code Quality Inspection these are all
guides that apply to the judged file, 246 in the CarlNotes repository.

The Inspection of December 31 had a position of 89.6 MB after 2,046 of its 5,565 leads. A save took more than a second,
and the saves run one after the other, so the pace fell from 34 answers a minute to between 8 and 24. PostgreSQL also
refuses a JSON string above 256 MB. That limit is reached at about 5,900 verdicts, and the Inspection would then fail
after its whole read was paid for.

## What Changes

- Store each file that the verdicts depend on once, and let each verdict name its files by the number of a list.
- Do so in the saved position, in its copy in object storage and in the evidence of a finished read.
- Restore the files of each verdict when the position or the evidence is read.
- Keep reading positions and evidence that an earlier version stored.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings` covers how the verdicts of a pass store their files.

## Impact

A position with 2,046 verdicts takes 2.0 MB instead of 93.3 MB, and one with all 5,565 leads 4.5 MB instead of 254 MB. A
save takes about 0.1 seconds instead of 1.1 to 4.1. No prompt, lead, verdict, model, price or database column changes,
so nothing is judged or paid for again. An earlier version can go on from a new position. If it finishes that
Inspection, the next one asks the leads again, because the earlier version finds no files on their verdicts.
