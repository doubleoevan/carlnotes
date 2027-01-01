# Proposal

## Why

The public Performance report of January 1 says "Partial" or "Partial read" six times, although Carl read all seven
areas. It misses only checks that come after the read: some earlier issues got no clear verdict, and some new ones got
no second check or fix guidance.

CarlNotes already treats such a read as finished. It is the baseline, and the next Inspection makes the missed checks.
Only the label says otherwise. In production 6 of the 20 published reports have it.

## What Changes

- A report that misses only follow-up checks is no longer called partial. The Topic page, the Inspection log, the
  report, the report email and the MCP tool name the missed checks instead.
- The report's first row says "Overall" in place of "Partial: 7 of 7 areas", and its description says "Some checks are
  still due."
- Each missed check shows under its own name, without "Partial read" above it. Partial reports show their gaps the
  same way.
- The MCP tool returns the missed checks of every report, as web and mobile do. Today it returns them only for a
  partial one.
- A report with an unfinished area, a Stop, a spent Budget or any other gap keeps its partial label. So does an older
  report without a recorded reason.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-report-cards` says when a report is called partial.

## Impact

The label is decided when a report is read, so published reports change with the deploy and nothing in the database
does. The change touches the api's reads of the Topic page, the Inspection log and the report, the MCP tool, the email's
read, and the report that web and mobile share.

Scores, score changes, baselines, estimates, prompts, models, the schema and the workflow stay as they are.
