# Proposal

## Why

A read of a large repository sends about 3,000 requests. One lost response, such as a closed connection or a single
502, ends the whole Inspection as a partial read today, because nobody knows whether the provider billed the request.

## What Changes

- Close a finding request of the platform whose response was lost, keep its hold until its bill is known and send it
  again. The owner is never charged for the lost request.
- Count the loss as a provider failure of that file. The third in a row pauses the Inspection as an outage does. Eight
  lost responses in a row across all files pause it at once.
- End the read as partial at the 25th lost response of one Inspection, as today.
- Keep today's rule for a customer's own key and for every request outside the finding pass.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spend-reservations` covers the request whose response was lost.

## Impact

The change covers the dispatch reservation, the model client and the callers of the finding pass. Prompts, models, note
digests, the checkpoint, limits and the database schema stay the same. The platform may pay twice for a lost request.
