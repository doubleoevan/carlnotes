# Proposal

## Why

Gmail cuts a message off after about 102 KB. The email of the full Performance Inspection of CarlNotes listed 279 issues
and took 335 KB, so Gmail hid its end, and that is where the unsubscribe link stands.

## What Changes

- The report email lists the first 50 issues of the report, and fewer if their texts are long.
- One line after them gives the number of the others and links the report.
- The plain text copy and the email without issue details follow the same rule.
- One scenario and one guide still said that the email waits for the episode. They now say what the code and
  `email-delivery` do: the email goes out as soon as the report is published.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `email-delivery` limits how many issues a report email lists.
- `repository-inspections` no longer lets the report email wait for the episode.

## Impact

The same 279 issues take 80 KB. With texts of the greatest allowed length the email stays below 95 KB. An email with up
to 50 issues of ordinary length looks as before. No model call changes.
