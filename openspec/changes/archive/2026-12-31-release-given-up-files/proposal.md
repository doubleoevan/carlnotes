# Proposal

## Why

Two Inspections of one repository share their file notes, so the second one waits for each file that the first one is
reading. The first one kept a file even after it had given it up. A read that failed twice left the claim in place until
that Inspection ended or its time limit passed. In production a Security Inspection waited for one such file for hours,
while the Performance Inspection had finished reading and only judged. Waiting costs nothing, but it uses up the 16
hours that an Inspection has.

The two could also block each other's saves. A save locks its notes in the order of the answers, and a waiting
Inspection locked them in another order. PostgreSQL then cancels one of the two after a second, and it starts again.

## What Changes

- Release a file that the Inspection has given up once its reads have ended, and again after every restart.
- Never claim such a file again in the same Inspection, so a restart does not wait for the new reader.
- Lock the notes in one order in a claim and in a save.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-file-notes` covers what happens to a file that one of two Inspections gives up.

## Impact

The change covers the claims of the shared read. The prompts, the notes, their digests, the checkpoint and the database
schema stay as they are, so no file and no lead is paid for again. A running Inspection releases its file at the restart
that the deploy causes. The previous version reads the same row, so a rollback is safe.
