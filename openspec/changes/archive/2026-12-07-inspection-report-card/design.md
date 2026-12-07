# Design

## Context

`health-code-inspection-performance` stores each Inspection Finding with an impact, a status, and whether the latest
Inspection inspected its file, and it exports any set of issues as one Fix Prompt. It has no measure of the whole
codebase. This change adds one, computed in code from what the inspection verified, and keeps the model to judging each
finding.

## Goals / Non-Goals

**Goals:** a score that a team can trust and compare across inspections, the Inspection report button on the issues
card and the report card on web and mobile, Fix all scoped to the report card's rows, and an MCP read of the same
report card.

**Non-Goals:** new finding types, a score for a Topic that runs Scans, a history chart, and any new inspection or
evaluation run. The score's scale comes from the findings already stored in the dev database.

## Decisions

### D1. The read sets severity and the hot path flag, and the rechecks check them

The finding pass's report gains `severity`, `critical`, `high`, `medium`, or `low`, and `isOnHotPath`. Severity is the
impact times how often the code runs: `critical` for a high impact on code that runs on every request or every run of a
scheduled job, `high` for a high impact on a rare path or a medium impact on every request or job run, `medium` for a
medium impact on a rare path or a low impact on every request or job run, and `low` otherwise. The hot path flag is true
for code on a request path or in a scheduled job. Each later report rewrites both, as it rewrites the fix.

The rechecks, the accuracy pass, return both beside `mechanismStatus`, with the stored values in the finding they read,
and a present result rewrites them. An absent result and a recheck made with no call leave them as stored.

Existing rows read `medium` and off the hot path: both columns are not null with those defaults, so no row is
rewritten. Rejected: a model call to judge the stored findings again, which the brief rules out.

### D2. Each finding names a subject, and an unnamed one takes its finding type's

The report also names the finding's `subject`, one of its inspection kind's subjects. Performance's are:

| Subject | Name | A finding type with no subject reads as |
|---|---|---|
| `databaseQueries` | Database queries | `nPlusOneQuery`, `unboundedQuery` |
| `hotPathIo` | Hot-path I/O | `synchronousIoOnHotPath` |
| `memoryAndAllocation` | Memory and allocation | none |
| `frontendRenderingAndBundle` | Frontend rendering and bundle | none |
| `concurrencyAndJobs` | Concurrency and jobs | `unboundedFanOut` |

A finding type says what goes wrong and a subject says where, so an N+1 fetch in a React component can be reported
under frontend rendering. `inspection_findings.subject` is nullable, and every read takes a null subject as its finding
type's, so the existing rows need no update. Rejected: a subject derived from the finding type alone, which would leave
two of the five subjects empty forever.

### D3. The score is computed in code from penalty points over the inspected lines

The findings that count are the Topic's `open` and `reopened` findings in a file the Inspection inspected, which is a
finding the comparison did not mark not inspected. A dismissed finding, a false positive or won't fix, never counts, and
the report card shows how many there are as dismissed.

Each counted finding costs penalty points by severity, `critical` 20, `high` 8, `medium` 3, and `low` 1, times 1.5 on
the hot path and 1.5 again once reopened, because an issue that came back after a fix is a regression. The density is
the points over the inspected lines in units of 10,000 raised to 0.8, so a codebase ten times larger earns about six
times the room, not ten, and a large repository cannot hide many issues behind its size. The score is
`100 × e^(−density / 30)` rounded down to two decimals, so no issue scores 100.00%, one `medium` issue in 10,000 lines
scores 90.48%, one `critical` hot path issue scores 36.78% in 10,000 lines and 85.34% in 100,000, one low issue in
100,000 lines scores 99.47%, and the score never goes below 0.00%. Rounding down keeps 100.00% for code with no counted
issue. A subject's score is the same formula over its own findings and the same lines. The report card shows each score
as a percent with two decimals, as 99.47% and 100.00%, and no letter.

The divisor 30 and the power 0.8 come from the dev database's stored inspections, with every finding at the default
`medium` and off the hot path, and each older Inspection's lines estimated at 40 bytes a line, the mean of this
repository's `apps/web`:

| Inspection | Lines | Counted findings | Points | Density | Score |
|---|---|---|---|---|---|
| Carlnotes Performance, whole repository, Dec 4 | 373,529 | 137 | 411 | 22.7 | 46.92% |
| Carlnotes Performance, `apps/web`, Dec 5 | 74,296 | 11 | 33 | 6.6 | 80.16% |
| Chatwar Performance, Dec 5 | 7,441 | 2 | 6 | 7.6 | 77.61% |
| inifinichat performance inspection, Dec 4 | 3,725 | 2 | 6 | 13.2 | 64.35% |

The first formula, `critical` 10, `high` 5, `medium` 2, and `low` 1 per 10,000 lines over a divisor of 50, scored the
same inspections 86%, 94%, 89%, and 80%, which was too generous: 137 open issues read as healthy because the
repository was large, and two medium issues in a small app read as a B+. Rejected: a score from the model, which would
differ between two runs over the same findings, a raw count of issues, which punishes a small issue in a large codebase
as much as in a small one, a linear density, which lets a large codebase hide its issues behind its size, a letter
grade from A+ to F, which hid the difference between two scores in one band, a whole percent, which put two different
report cards on one score, and a score rounded to the nearest hundredth, which could show 100.00% with an issue open.

### D4. Each succeeded Inspection stores its report card and its inspected lines

The comparison counts the lines of the snapshot it compared into `inspections.inspected_line_count` and, in the same
transaction that writes the findings, stores `inspections.report_card`: the overall score, the open count, the count of
open findings of each severity, the issues the comparison confirmed fixed, the dismissed findings, and the same score
and counts for each subject, each score a percent to two decimals. Grading that fails is reported and leaves
`report_card` null, and the Inspection goes on.

The trend compares the Topic's latest two Inspections with a report card. The read returns `scoreChange`, the latest
score minus the one before in percentage points to two decimals, null with no earlier one. The overall row reads it as
Up 10.3% with a green up arrow or Down 2.43% with a red down arrow, and shows no trend if the score held. The change
drops a trailing zero, so 10.30 reads 10.3. The arrows take the Nightshift tokens `trendUp` and `trendDown`, which read
at 4.5:1 on the page and its fills in both modes.

### D5. The Inspection report button and the report card

An inspection Topic's page reads its report card beside the issues list, again once a new commit or status reaches the
page, and once the read holds a report card, the issues card shows each app's `InspectionReportButton`, the default
Button in the highlight color reading Report, in its top right corner across from the status menu at its top left, which
reads Filter with search's filter icon, with the latest Inspection's counts beside it, under it on a phone. The status
menu's choices read Open, Fix marked, Fix verified, and Dismissed, and the list opens with all four checked, so it shows
every issue the Topic holds. The overall row's Fix all reads Fix all, and a subject row's reads Fix. The home's topic
cards read no score and show no button. The button opens the shared `InspectionReportCard` in a modal titled Inspection
report with the report card the page read, so the modal opens with no read of its own. Each row shows its score as a
percent in a box, and the overall row's line holds the trend, its arrow and its words, with the counts. The report card
is read from `GET /api/topics/:id/inspection-report-card` behind `loadViewableTopic`, so a visitor reads a public
Topic's report card, and its `canFixAll` is whether the reader passes `fixPrompt:read`.

Each subject row's open counts are a link that closes the report card and shows that subject in the issues list under
it, as a tag with a clear button above its rows, and passes it to the findings read with `isInspected=true`, so the
list holds the findings the row counts. The link changes no url, because the report card sits on the page whose list it
filters, and a navigation would scroll the web page to its top and push the same screen again on mobile. Following
the link checks Open alone, because the row counts open issues, and clearing the tag keeps the checked statuses.

An inspection Topic's info popup, which the note icon beside its name opens, is titled for its kind by
`toTopicInfoTitle`, as Performance inspection, where any other Topic's reads Topic roast. In the owner's section, under
the owner and reactions, it shows the shared `InspectionRepositoryLine`, as the page's header does, from the Topic's
read, which a home card's feed Topic does not hold, so a home card's popup leaves it out. Under its film and podcast
rows, the shared `InspectionReportCardInfo` reads the report card again and shows its rows under the title Inspection
report, with Fix all and Fix for a reader who may export, and each subject's open issues as text, because the popup has
no issues list to show them in. The popup ends on `TopicVisibilityCostRow`, the visibility with this month's cost at its
right for the owner or an admin, which the Clipboard card shows too, and shows no team or follower counts. A row's note
popover in the search results and the news takes the Topic's kind, so its title reads the same before the Topic loads.

The page header and the podcast episode's header show the repository line over the byline and reactions too, so the
three read alike. The line groups its parts, the repository with the dot after it, the workspaces' count, and at with
the commit, so on a narrow screen each wraps to the next line at the left edge whole. The workspaces' list links each
workspace to its folder on GitHub at the inspected commit, or at the default branch before one is pinned, with the
external link icon.

The issues card shows no Export prompt, because the report card's Fix all exports its open issues, overall or for one
subject. An inspection Topic with no report card yet has no export on its page until its next inspection writes one, and
the Topics page's issues list keeps its Export prompt, because it opens no report card. That export holds the open
issues whatever the Filter checks, as Fix all does, because the list opens on every status and a fixed or dismissed
issue needs no fix. The export query keeps its statuses for the released apps that send their filter's.

### D6. Fix all is the export narrowed to a subject and ordered by severity

The export gains `subject`, `order`, and `isInspected`. The report card's Fix all reads the `open` and `reopened` issues
the latest inspection read, which are the ones its counts hold, narrowed to the row's subject on a subject row, with
`isInspected=true` and `order=severity`: `critical` first, then hot path issues before the rest of a
severity, then the list's order. The issues list's export keeps the list's order. Everything else is the export as it
is: its gate, its limit of 500, its model lines, and its dialog with Copy and Download or Share.

### D7. One MCP tool reads the report card

`read_inspection_report_card` takes a Topic id, passes the same access check as the route, and returns the score, its
change in percentage points, the counts, and each subject's score and counts as text, plus whether the caller may
export.

### D8. The dev database is graded once by hand

No migration rewrites a row. The new columns, the enums, and the stored report cards of the dev inspections are written
by a scratch script that calls the same grading code with the estimated lines above, and later scripts graded them
again from the same findings and lines once the score became a percent to two decimals and once its formula became
stricter. `/ship` regenerates the migration with the
columns.

## Risks / Trade-offs

- A model that rates every finding `critical` sinks the score. The rechecks check each stored rating, and the finding
  evaluation's fixtures can label severity in a later change.
- Lines are counted from the inspected snapshot, so a Topic that narrows its module paths changes its denominator. The
  report card counts only findings in inspected files for the same reason.
- An older Inspection's lines are estimated in dev alone. Production has no Inspection before this change.
