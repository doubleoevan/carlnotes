# Proposal

## Why

A GitHub transfer hid four public Inspections on December 27. A repository can stay public after the GitHub App loses access.

## What Changes

- Check public repositories by their stable GitHub ID before changing their Topics or removing reports and snapshots.
- Keep transferred public repositories on schedule. Pause new work when the owner removes access.
- Protect private code. Let owners find their Topics, reconnect and check again safely.
- Remember visibility and skip missed scheduled times on recovery.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `repository-inspections` covers transfer, pause, recovery and visibility.
- `inspection-github-installations` covers signed events, verification, retry and reconnect.
- `inspection-badges` keeps public results readable and blocks inaccessible results.
- `email-delivery` explains whether a repository moved, the owner removed access, or the repository became private or was deleted.

## Impact

The API, worker, shared Topic UI, email and Drizzle schema change together. Existing Topics without a saved visibility remain private until an owner chooses otherwise. No production repair runs as part of the change.
