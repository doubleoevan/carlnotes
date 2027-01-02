# Spec Delta

## MODIFIED Requirements

### Requirement: One helper makes the sheet call for every caller

The call to `navigator.share`, its feature detection, and the distinction between a completed share, a dismissal, and a
rejection SHALL live in one helper. Every caller SHALL reach the sheet through it. The helper SHALL know nothing about
Topics, invites, or tokens, and each caller SHALL own its payload, its label, and its fallback.

The helper has three callers today. The public topic share opens the sheet with the Topic's own url, the invite share
with an invite URL, and the export of a Fix Prompt with its markdown file. Each keeps its own payload and label, and
none writes the `navigator.share` call itself.

#### Scenario: The sheet call is written once

- **WHEN** a caller opens the share sheet
- **THEN** it goes through the helper, and no `navigator.share` call is written anywhere else
