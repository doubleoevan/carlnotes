# Proposal

## Why

On the Topics page, an inspection Topic's row shows its issue list's page numbers under the issue card. If that row is
the last one in its section, the section's own page numbers follow right after, so two rows of page numbers stack and
a reader can't tell which one pages the issues.

## What Changes

- In an inspection Topic's row on the Topics page, web and mobile, the issue list's page numbers sit inside the issue
  card, under its last issue. The section's page numbers stay under the row.
- The inspection Topic's own page keeps the page numbers under the issue card.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings`: the findings list requirement says where the page numbers sit on the Topic page and in a
  Topics feed row.

## Impact

`INSPECTION_TOPIC_FINDINGS_ELEMENTS` in the web and mobile `InspectionTopicSection.tsx` puts the pagination inside the
card. Each app gets a Topics feed row story. No route, type, copy or stored value changes.
