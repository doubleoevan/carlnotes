# Proposal

## Why

A small change could not get a small Inspection. Over 17 commits to main and three longer steps, the plan chose a full
Performance read for 18 of 20, a full Code Quality read for 17 and a full Security read for 15. The files beside the
changed ones did not fit a limit of 10% of the code or 2 MB. That limit protects the ordinary finder, which has to read
every one of these files. The shared read already has their notes, so they cost it nothing to read.

The checks after the read had the same problem. They made 274 of 279 open Performance issues due even in a quiet
repository, because one file with an unresolved import counted as changed and took its whole top-level folder along.

And the price left out a case. After a deploy that changes a verdict prompt every earlier verdict has another identity,
so a small Inspection asks every lead again. Its estimate still counted only the changed files. The pass would stop at
its limit, store nothing, and stop at the same place the next time.

## What Changes

One rule covers all of it: **ask the model again only if it would be shown something else than last time.**

- A small shared read stays small, however many files lie beside the changed ones. It asks again about the changed
  files, their direct neighbors, and every verdict whose files changed or whose question would now show a new one.
- A verdict depends on a file as far as its question shows it. A file that is only named counts by its name.
- One function chooses the leads for the pass and for its estimate, with the real identity of each verdict.
- A stored issue is rechecked only if its file, a direct neighbor or its evidence changed. The request calls only those
  files changed that did change.
- A second check depends on what its judge can read of a guide: the first 2,000 characters and the headings.
- A provider outage after the last area was read counts as missed checks, so the finished read is kept. Refused
  access or a missing credit during the checks now pauses them like the read, instead of failing them at once.
- A quote in a regular expression no longer opens a text in the search for secrets. It made the type
  `ReadonlySet<string>` look like a key, which was then hidden in 58 files of CarlNotes. The next small Inspection
  would have read about 50 files again that nobody had changed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-read-planning` covers the plan of a small shared read, its estimate and an outage after the read.
- `inspection-file-notes` covers which leads a small read asks again and what a verdict depends on.
- `inspection-findings` covers when a recheck calls the model, and which report a new start continues.
- `quality-inspections` covers the guide lines that a verdict and a second check depend on.
- `inspection-recovery` names the later checks beside the read for an account without credit.
- `inspection-model-access` lets refused access and a missing credit wait like an outage.

## Impact

All 20 steps give a small read now. Half of them ask at most 7% of the Performance leads again, 5% of the Code Quality
leads and 3% of the Security leads. The longest step, 19 commits together, asks 30%, 24% and 19%. Between 0 and 117 of
the 279 open Performance issues are due for a recheck instead of 274 or 275.

No prompt, schema, model, repository map or reader version changes, and no verdict gets another identity. Verdicts from
before the change depend on the whole text of every linked file, so each of them is asked once more after such a file
changes. Every second check of Code Quality is made once more, because its evidence is written in another form.

The ordinary finder, which a customer's key uses, keeps its two edges and its limit.
