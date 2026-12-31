# Proposal

## Why

The shared file read sends one request at a time. The CarlNotes Performance Inspection holds 4,797 files and 28 MB. At
the measured speed its read takes about 12 hours and its judgments about as long again, but a pass ends after 16 hours.
Every repository of that size ends as a partial read. A deploy also stops such a pass for good: the request that the
stopped worker leaves open blocks each later attempt.

## What Changes

- Read up to eight file batches side by side. The first batch runs alone, so it writes the prompt cache.
- Judge up to eight files side by side under the same limit. Inside one file the order stays the same: first judgment,
  follow-up, tool session. Strong leads still start first.
- Save each answer with its notes, verdicts and charge in one transaction, one answer at a time. Keep each open file's
  conversation in the checkpoint.
- Send no new request once a worker is told to stop. The open ones finish and are saved.
- Let the next worker go on past a request that a stopped worker left open. The request keeps its hold and is sent
  again.
- Pause the Inspection during a provider outage, as the ordinary finder does. Count the failures of each file alone, and
  give an outage that follows new responses an hour of its own.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-file-notes` covers the side by side read and judgments.
- `inspection-findings` covers a deploy with several requests open.
- `inspection-model-access` covers outages while several requests are open.
- `spend-reservations` covers the request of a stopped worker.

## Impact

The change covers the file read, the lead judgments, the dispatch reservation and the finding activity. Prompts, models,
batches, note digests, verdict rules, limits and the database schema stay the same. A checkpoint of the previous release
resumes on the new code and the other way around.
