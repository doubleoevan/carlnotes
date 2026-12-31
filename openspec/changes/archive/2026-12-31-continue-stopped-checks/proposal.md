# Proposal

## Why

The check step of an Inspection has 30 minutes for each of three attempts. Only the first one counts today. An attempt
that runs out of time leaves its open requests behind, and they block every later attempt. The report then says
"Partial" after about 420 second checks. A deploy during the step and a single lost response have the same effect.

The comparison also saves all new issues in one statement. A statement holds 65,535 parameters, which is enough for
about 2,250 issues with full evidence. A larger report fails to save after its whole read is paid for.

## What Changes

- Close the requests that a stopped check attempt left open, and send them again in the next attempt.
- Send a recheck, a second check or a title request again if its response was lost, as the file reads already do.
- Run eight checks at a time instead of four, as many as the file reads. The highest price of each stays held in the
  limit before it is sent.
- Save the new issues of a report in batches of 500 inside the same transaction.
- Check a stored issue right after its new report was rejected, instead of after all the others.
- Count the finished batches of the title backfill, even if a later one fails.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spend-reservations` covers the open and lost requests of the checks and titles.
- `inspection-findings` covers the check step that goes on, the eight checks, the batches and the order of the checks.

## Impact

The change covers the check step, the title step, the client's lost responses and the comparison. No prompt, question,
model, saved field, workflow step or database column changes. The platform may pay twice for a check that was
interrupted or lost. The owner never does.
