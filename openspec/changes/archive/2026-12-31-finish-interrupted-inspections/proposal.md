# Proposal

## Why

Two Inspections of the CarlNotes repository ended early on December 31, after $470 and $241 of paid work. The Anthropic
account had no credit left. An Inspection waits up to an hour if its provider is down, but this refusal has the status
of a malformed request. Three attempts failed within three minutes, and both Inspections ended for good.

Their verdicts and issues are saved, but a new start would not use them. It reads the newest commit, and saved work
counts for its own commit only. The branch gets several commits a day, so the owner would pay for the whole read again.

## What Changes

- A full read after an interrupted one goes on from its last saved step, on its commit, for seven days after it started.
- A start that failed before its first saved step no longer hides the saved work before it.
- The new Inspection counts its spend from zero under its own limits. What the interrupted one spent stays as a record.
- Missing credit and a reached spending limit at Anthropic pause an Inspection as an outage does.
- Open requests of the interrupted read no longer block the requests of the new one.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `repository-inspections` covers the commit that such a start pins.
- `inspection-findings` covers which reads are continued, and for how long.
- `spend-reservations` covers the open requests and the limits of its own.
- `inspection-recovery` covers the account without credit.
- `docs-site` covers what the guide says about it.

## Impact

The owner starts the Inspection as always, and pays only for what is still open. The report shows the older commit. The
next small Inspection reads what changed since. No prompt, model, price, schema, database column or workflow step
changes, so every saved verdict stays valid.
