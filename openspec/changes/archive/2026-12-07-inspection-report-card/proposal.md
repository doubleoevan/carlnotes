# Proposal

## Why

An inspection Topic lists its issues, but nothing says at a glance how healthy the code is or whether it got better
since the last inspection. A team that sees 148 open issues cannot tell a few bad ones in a hot request path from many
small ones in a script that runs once a month. This change gives each inspection a score that code computes from the
issues the inspection verified, weighted by how bad each one is and how often its code runs, as a score from 0% to
100%, in a report card that the inspection Topic's issues card opens.

## What Changes

- **Severity, hot path, and subject on each Inspection Finding.** The finding pass's report gains a severity,
  `critical`, `high`, `medium`, or `low`, which is the impact times how often the code runs, a hot path flag for code on
  a request path or in a scheduled job, and the subject it belongs to. The rechecks check the severity and the hot path
  flag of each stored finding they find still present. Existing findings read as `medium`, off the hot path, and in
  their finding type's subject.
- **Performance subjects.** Database queries, hot-path I/O, memory and allocation, frontend rendering and bundle, and
  concurrency and jobs.
- **A score computed in code.** Each verified open finding costs penalty points by severity, 20, 8, 3, or 1, times 1.5
  on the hot path and 1.5 again once reopened. The points over the inspected lines, counted so that a codebase ten times
  larger earns about six times the room, map to a score as a percent to two decimals, as 99.47%. Dismissed findings
  never count, and the report card shows how many there are. Each succeeded Inspection stores its report card, overall
  and for each subject, with the lines it inspected.
- **The Inspection report button.** A graded inspection Topic's issues card shows an Inspection report button reading
  Report in the highlight color in its top right corner on web and mobile, across from the status menu at its top left,
  a Filter button with the counts beside it, under it on a phone, whose choices read Open, Fix marked, Fix verified, and
  Dismissed. The card's Export prompt gives way to the report card's Fix all, which reads Fix on a subject's row. The
  home's topic cards show no button and no score. The issues list opens with every status checked, a subject's
  link checks Open alone, and the Topics page's Export prompt exports the open issues alone.
- **The report card.** The button opens a modal with a row for each subject with its score and its open issues by
  severity, which show the subject's issues in the list, and an overall row with the score, its change since the
  inspection before, as Up 10.3% with a green up arrow or Down 2.43% with a red down arrow, the open issues, the issues
  the inspection confirmed fixed, and the dismissed issues.
- **Fix all inside the report card.** One Fix all for every open issue it counts, and one on each subject's row,
  through the existing export with its access check and model lines, ordered by severity with hot path issues first
  among equals. Only those who may read Fix Prompts see the buttons.
- **An MCP tool**, `read_inspection_report_card`, that returns the report card.
- **The issues list** shows the subject a report card's link opens until it is cleared.
- **The inspection Topic's info popup** is titled for its kind, as Performance inspection, shows the repository line
  over the owner and reactions and the report card's rows, and ends on its visibility with this month's cost at the
  right in place of the team and follower counts.
- **The repository line** sits over the byline and reactions on the page and the podcast episode's page too, wraps its
  parts from the left one at a time on a narrow screen, and its workspaces' list links each workspace to its folder on
  GitHub with the external link icon.
- **The new inspection dialog** starts its Tags with Health Code, which a user may take off, and an inspection Topic's
  empty Changelog reads "No one posted yet."

## Capabilities

### New Capabilities

- `inspection-report-cards`: the severity, hot path flag, and subject of an Inspection Finding, the score, the stored
  report card, the Inspection report button, the report card, its Fix all buttons, the subject filter of the issues
  list, and the MCP tool.

### Modified Capabilities

- `repository-inspections`: the new inspection dialog's Tags start with Health Code, and an inspection Topic's empty
  Changelog reads "No one posted yet." This capability arrives with `health-code-inspection-performance`, which this
  change does not edit, so that change archives first.

## Impact

- `packages/contracts/inspections.ts`, `packages/contracts/inspectionReportCards.ts` (new), `fixPrompts.ts`
- `packages/db/schema/inspections.ts` and `columns.ts`: three finding columns and two inspection columns
- `packages/pipeline/inspections/`: the report and recheck schemas, the comparison's grading, and
  `inspectionReportCard.ts` (new)
- `packages/models/prompts/inspection-performance-findings.md` and `inspection-finding-recheck.md`
- `apps/api/inspection/`: the report card read and route, and the subject and order of the export and the findings
  read; `apps/api/mcp/inspectionTools.ts`
- `packages/core/`: the report card, its hook, and the issues list's report button and subject; both apps' adapters and
  stories
- `apps/docs/src/content/docs/topics/health-code-inspections.md`
