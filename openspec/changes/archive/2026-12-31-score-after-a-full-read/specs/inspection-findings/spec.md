# Spec Delta

## ADDED Requirements

### Requirement: An absent answer closes a finding only after its subject was read to the end

A recheck asks a model about the stored problem alone. Only a pass that read the finding's subject to its end reports
what a partial fix left. So an absent answer of a model SHALL set `fixed` only if the Inspection's pass finished that
subject. Otherwise the finding SHALL keep its status. An `open` or `reopened` one SHALL count as still open, and a
`fixedUnverified` one SHALL be in no count.

#### Scenario: A stopped Inspection cannot close an issue

- **GIVEN** a stored `open` finding whose code was fixed in part, and an Inspection that stopped before it finished the
  finding's subject
- **WHEN** the recheck returns absent
- **THEN** the finding SHALL stay `open` and count as still open
- **AND** the next Inspection that finishes the subject SHALL close it, or report what is left under the same finding
  without a reopening

#### Scenario: A finding marked fixed in an unfinished subject

- **WHEN** the recheck of a `fixedUnverified` finding returns absent and its subject is unfinished
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts

#### Scenario: The file is gone in an unfinished subject

- **WHEN** a stored finding's file is not in the commit's tree listing and its subject is unfinished
- **THEN** its status SHALL be `fixed` with no model call

### Requirement: One query is one issue

Two `unboundedQuery` findings SHALL be one issue if they report the same query: in its statement, or at a function that
calls it. The finding at the query SHALL be kept, and the other one SHALL be merged into it. The repository map of the
snapshot SHALL prove at most three calls from the merged finding's line to the query, and none of them passes a limit.
Two different queries in one function SHALL stay two issues.

#### Scenario: Three functions call one query without a limit

- **GIVEN** a query that reads every member of a team, and two functions that call its function without a limit
- **WHEN** an Inspection reports a finding at each of the three
- **THEN** the report SHALL show one issue at the query

#### Scenario: A caller passes a limit

- **WHEN** a function calls the query's function with an argument such as `limit` or `pageSize`
- **THEN** a finding at that function SHALL stay an issue of its own

#### Scenario: A function with two queries

- **WHEN** one function runs two queries without a limit and each has a finding
- **THEN** both SHALL stay issues of their own

#### Scenario: A caller cites a query of its own

- **WHEN** a finding at a caller also cites a query that no other finding reports
- **THEN** it SHALL stay an issue of its own

### Requirement: A merge joins new and stored findings

A merge SHALL join the findings that the Inspection reported and the stored ones that it did not report, if the lines of
a stored one have not changed. A dismissed finding at a query SHALL keep the functions that call it out of the report.
The kept finding SHALL get the higher severity and impact of the two, and the hot path of either, unless it is
dismissed. If the Inspection reported both, the kept one SHALL also hold the cited lines of both.

#### Scenario: The kept finding holds the lines of its callers

- **WHEN** an Inspection reports a `medium` finding at a query and a `high` one at a caller on the hot path
- **THEN** the finding at the query SHALL be `high`, on the hot path, and cite the caller's lines

#### Scenario: Stored findings of one query

- **GIVEN** two stored `open` findings of one query from earlier Inspections, with unchanged lines
- **WHEN** the next Inspection reports neither
- **THEN** the report SHALL count one of them as still open and none as fixed

#### Scenario: A person dismissed the query

- **GIVEN** a query whose finding is `dismissed`
- **WHEN** a later Inspection reports a function that calls the query, and does not report the query
- **THEN** the report SHALL show no issue for that function

#### Scenario: The Inspection reports a merged finding again

- **WHEN** an Inspection reports a stored finding again and merges it into the finding at its query
- **THEN** the stored finding SHALL need no recheck, unless a person marked it fixed

### Requirement: A merged finding is in no count and no list

A merged finding SHALL keep its row and its status. The counts, the score, the findings list, Fix all, the email, the
ranks, Carl's chat, the chapters and the podcast plan SHALL leave it out. It SHALL never count as fixed because of the
merge. If only the kept finding is fixed, the merged one SHALL count again as an issue of its own.

#### Scenario: The query gets a limit

- **GIVEN** a query with a finding, and a caller whose finding was merged into it
- **WHEN** the next Inspection finds both fixed
- **THEN** it SHALL count one fixed issue

#### Scenario: Only the query's finding is fixed

- **WHEN** an Inspection sets the kept finding to `fixed` and finds the mechanism of the merged one present
- **THEN** the merged finding SHALL count as still open and show in the list

## MODIFIED Requirements

### Requirement: A stored Inspection Finding the pass did not report is rechecked and never assumed fixed

An `open`, `reopened`, or `fixedUnverified` Inspection Finding that the pass did not report SHALL NOT be assumed fixed.
If its file is gone or no longer holds the last segment of its symbol name, the result SHALL be absent with no model
call. Otherwise one schema-locked model call with no tools SHALL read the symbol's lines and return whether the
mechanism is there. Absent SHALL set `fixed`, except after a cut read or in an unfinished subject, which their own
requirements rule. Present SHALL keep an `open` or `reopened` finding's status and SHALL reopen a `fixedUnverified` one.

#### Scenario: The file is gone

- **WHEN** a stored `open` finding's file is not in the commit's tree listing
- **THEN** its status SHALL be `fixed` with no model call

#### Scenario: The symbol is gone

- **WHEN** a stored `open` finding's file is in the snapshot and the last segment of its symbol name is no longer in
  the file
- **THEN** its status SHALL be `fixed` with no model call

#### Scenario: The pass stopped at a limit before it reached a stored finding

- **GIVEN** a finding pass that stopped at its Budget and did not report a stored `open` finding
- **WHEN** the recheck reads the symbol's lines and returns that the mechanism is present
- **THEN** the finding SHALL stay `open` and count as still open

#### Scenario: The mechanism is gone

- **WHEN** the recheck of a stored `reopened` finding returns that the mechanism is absent
- **THEN** its status SHALL be `fixed`

#### Scenario: An Inspection confirms a finding marked fixed

- **WHEN** the pass does not report a `fixedUnverified` finding and its recheck returns absent
- **THEN** its status SHALL be `fixed`

#### Scenario: A reopened finding is not reported and its mechanism is present

- **WHEN** the pass does not report a `reopened` finding and its recheck returns present
- **THEN** it SHALL stay `reopened` and count as still open

#### Scenario: A fixed finding is not reported

- **WHEN** an Inspection does not report a finding stored as `fixed`
- **THEN** it SHALL stay `fixed` and no recheck SHALL read its lines

### Requirement: The next Inspection confirms or reopens an Inspection Finding marked fixed

The next Inspection that reports or rechecks a `fixedUnverified` Inspection Finding SHALL set it to `fixed` or to
`reopened`. Reported again, or rechecked as present, it SHALL become `reopened` with the note "marked fixed on <date>,
still present at <sha>". With its file or its symbol gone, or rechecked as absent, it SHALL become `fixed`. A mark made
during the Inspection, a read cut at 600 lines and an unfinished subject are ruled by their own requirements.

#### Scenario: A finding marked fixed is not reported and its mechanism is present

- **GIVEN** a finding a member marked fixed on 2026-12-03
- **WHEN** the next Inspection, at commit `abc1234`, does not report it and its recheck returns present
- **THEN** its status SHALL be `reopened`
- **AND** its note SHALL read "marked fixed on 2026-12-03, still present at abc1234"
- **AND** it SHALL count as reopened and not as still open

#### Scenario: A finding marked fixed is not reported and its mechanism is gone

- **WHEN** the next Inspection does not report a `fixedUnverified` finding and its recheck returns absent
- **THEN** its status SHALL be `fixed` and it SHALL count as fixed

#### Scenario: Three findings marked fixed are each confirmed or reopened

- **GIVEN** a Topic with three `fixedUnverified` findings
- **WHEN** the next Inspection reports the first again, does not report the second and its recheck returns absent, and
  does not report the third and its recheck returns present
- **THEN** the first and the third SHALL be `reopened` and the second SHALL be `fixed`
- **AND** none of the three SHALL be `fixedUnverified`

### Requirement: The comparison counts what changed in each Inspection

A completed comparison SHALL give the Inspection four counts. New counts the Inspection Findings this Inspection first
reported. Fixed counts the findings it set to `fixed`. Reopened counts the findings it set to `reopened`. Still open
counts the findings that stay `open` or `reopened`: reported again, found present by a recheck, or not yet rechecked
at the recheck limit. A dismissed finding, a finding that stays `fixed` or `fixedUnverified`, and a finding that repeats
another one's query SHALL be in no count.

#### Scenario: A later Inspection's counts

- **GIVEN** a Topic with 5 open findings and 1 dismissed finding
- **WHEN** the next Inspection reports 2 of the open findings again, reports 1 finding for the first time, and the
  recheck sets the other 3 open findings to `fixed`
- **THEN** the counts SHALL be 3 fixed, 1 new, 2 still open, and 0 reopened

#### Scenario: A finding marked fixed that is still present counts as reopened

- **GIVEN** a Topic with 2 open findings and 1 finding marked fixed
- **WHEN** the next Inspection reports the 2 open findings again and the recheck of the finding marked fixed returns
  present
- **THEN** the counts SHALL be 0 fixed, 0 new, 2 still open, and 1 reopened

#### Scenario: One set of counts everywhere

- **WHEN** an Inspection's counts are shown by the findings read, said in its podcast episode's opening, and sent in
  the inspection email
- **THEN** all three SHALL be the counts the comparison wrote

### Requirement: The Inspection Findings read returns each one's status, takes a status filter, and returns counts

The Inspection Findings read SHALL return the Topic's stored Inspection Findings, each with every field but its
`fixSketch`, its status, its dismissal reason, and a reopened finding's note, none left out for lacking a chapter. It
SHALL take a filter of statuses and a cursor or a page number, and SHALL return how many findings the filter matches and
the latest Inspection's counts. It SHALL leave out a finding that the last report merged into another one. The web list,
the mobile list, and `read_inspection_findings` SHALL call one function.

#### Scenario: A read with a status filter

- **WHEN** the read asks for the status `dismissed`
- **THEN** it SHALL return the Topic's dismissed findings alone, each with its dismissal reason

#### Scenario: A read with two statuses

- **WHEN** the read asks for the statuses `open` and `reopened`
- **THEN** it SHALL return the Topic's `open` and `reopened` findings alone

#### Scenario: A reopened finding's note

- **WHEN** the read returns a finding an Inspection reopened
- **THEN** it SHALL return the note that names the date or the commit SHAs

#### Scenario: A finding marked not inspected

- **WHEN** the read returns a finding that the latest Inspection marked not inspected
- **THEN** it SHALL return that mark with the finding's stored status

#### Scenario: The latest Inspection's counts

- **GIVEN** a Topic whose latest Inspection's comparison wrote 3 fixed, 1 new, 2 still open, and 0 reopened
- **WHEN** the findings are read
- **THEN** the read SHALL return those four counts

#### Scenario: A finding the podcast episode left out

- **WHEN** an Inspection verified 15 findings and its podcast episode has chapters for 10 of them
- **THEN** the read SHALL return all 15, over as many pages as they fill

#### Scenario: The web, the app, and MCP read one function

- **WHEN** a user reads a Topic's findings on the web, in the mobile app, and through `read_inspection_findings`
- **THEN** all three SHALL return the same findings, statuses, and counts

#### Scenario: A finding that repeats another one's query

- **GIVEN** a published report that merged one `open` finding into the finding at its query
- **WHEN** the read asks for the status `open`
- **THEN** it SHALL return the finding at the query without the merged one, and its count SHALL match
