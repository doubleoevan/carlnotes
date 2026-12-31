# Proposal

## Why

The next Inspection of a repository is small only if the last one stored its read. Today one missing answer to a check
that follows the read throws the whole read away. The next Inspection then judges every suspicion again, for several
hundred dollars on a repository like CarlNotes. 13 of the 16 Inspections in our logs ended that way. One of them had
finished all seven areas, and others lacked only the release notes of a package that nobody can read.

## What Changes

- Keep a read that finished every area, even if its report misses follow-up checks: the recheck of an earlier issue, a
  second check, its fix guidance or a package lookup. The read becomes the baseline for the next Inspection.
- Keep the report as it is: its gaps, its "Partial" label, its statuses and its score.
- Make the missed checks in the next Inspection, also in files that did not change. An issue that was left unverified
  goes right after the critical ones, so a small limit reaches every issue after a few Inspections.
- Take over the worker dispatches that an incremental read selected and could not judge.
- Start the scheduled Inspection of a quiet repository if its last report misses a check, as today.

An unfinished area, an outage, a Stop, a spent Budget or an incomplete architecture read still stores nothing.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-read-planning` defines a finished read and when it becomes the baseline.
- `inspection-findings` covers the checks that the next Inspection makes, and their order.
- `domain-schema` covers the commit that an Inspection Repository records.
- `inspection-file-notes` covers a report whose package source stays unavailable.
- `repository-inspections` covers a manual and a scheduled start on an unchanged commit.

## Impact

The change covers the end of the check step, the publication, the next Inspection's check step and the scheduled run. No
prompt, question, model, saved field, workflow step or database column changes. The next Inspection of a repository
costs less, because it can start from the last read.
