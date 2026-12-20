# Proposal

## Why

An inspection Topic's list of Inspections is called the Inspection log in code, tests and specs, but customers see
"Audit log". The second name is the one place Health Code copy says "audit", a word the rest of the copy avoids for
Inspections. One name everywhere is simpler for readers and for the code.

## What Changes

- Web, mobile, accessible labels, emails, the guide and MCP descriptions say "Inspection log", and the pagination
  label says "Inspection log pages".
- Health Code customer copy no longer uses "audit" at all. An Inspection, a finding and a report are still never an
  audit, a certification or a guarantee.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `docs-site`: the customer language requirement names the list "Inspection log" and drops the "Audit log" exception.
- `scan-history`: the Inspection log requirement shows "Inspection log" and "Inspection log pages".

## Impact

`INSPECTION_LOG_TITLE` in `packages/contracts/inspections.ts` carries the name to web, mobile, the inspection email and
the report card MCP tool. The guide, the domain-model skill, the inspections AGENTS.md, a story and three tests change
with it. No route, type, copy key or stored value changes.
