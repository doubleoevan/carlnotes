# Spec Delta

## ADDED Requirements

### Requirement: A pass that a new reader version interrupts ends with a report

A finding pass that a worker stop leaves unfinished SHALL end with a report if the next worker runs another map or
rules version. A full read SHALL continue from its checkpoint. An incremental read whose baseline has an earlier map
version SHALL close as partial before any further finding step. No stored paid step SHALL be paid for again.

#### Scenario: A full read crosses the deploy

- **GIVEN** a full read stopped at step 40 with 900 cents spent under the earlier policy key
- **WHEN** a worker with a new map and rules version takes it over
- **THEN** it resumes at step 40 on the files it committed and the subject scopes it froze, with 900 cents spent
- **AND** the report is complete and each step is charged once
- **AND** its read evidence records the policy key that the pass started under

#### Scenario: An incremental read crosses the deploy

- **GIVEN** an incremental read with two verified findings, one finished subject and a version 1 baseline
- **WHEN** a worker with map version 2 takes it over
- **THEN** it runs no further finding step and publishes one partial report with both findings
- **AND** the report names each unfinished subject
- **AND** the Topic keeps its last complete report card and baseline, and its next Inspection is a full read

#### Scenario: No paid step yet

- **WHEN** the deploy interrupts an incremental read before its first paid step
- **THEN** the Inspection publishes a partial report that names every subject and does not fail
- **AND** the finding pass charges nothing

#### Scenario: A Tech Stack ranking was already paid for

- **GIVEN** a checkpoint that holds a paid ranking of package changes
- **WHEN** the new rules change the call sites that the ranking was scored on
- **THEN** the report keeps the verified order with no second ranking call

## MODIFIED Requirements

### Requirement: Code verifies every reported Inspection Finding against the snapshot with no model

Code SHALL check the file and range against the snapshot without a model call. Require at most 200 lines and a focus
line inside the range. If a fully supported language's map entry holds the reported name, require that symbol's mapped
range to enclose the reported lines. Otherwise require the symbol’s last name segment in those lines. For `<module>`
skip only the symbol check. For the two new Performance subjects also require the correct type, subject and valid
evidence sites.

#### Scenario: A report that passes

- **WHEN** a report names a file with read-only support in the snapshot, lines 40 to 62 of its 300 lines, a `focusLine`
  of 51 and the symbol `OrderService.listOrders`, and `listOrders` appears in those lines
- **THEN** verification SHALL accept the finding

#### Scenario: The mapped symbol encloses the lines

- **WHEN** a report names `OrderService.listOrders` and lines 50 to 60 of a TypeScript file whose map entry lists
  `listOrders` from line 38 to line 64
- **THEN** verification SHALL accept the location, even though the name appears on none of lines 50 to 60

#### Scenario: The lines leave the mapped symbol

- **WHEN** a report names `OrderService.listOrders` and lines 60 to 70 of that file
- **THEN** verification SHALL refuse it with a reason that gives the symbol's lines 38 to 64

#### Scenario: The map does not hold the name

- **WHEN** a report names a callback that the map entry of a TypeScript file does not list
- **THEN** verification SHALL require the name's last segment in the reported lines

#### Scenario: A package change report names an imported package

- **WHEN** a Tech Stack report built by code names an imported package in a TypeScript file
- **THEN** verification SHALL require the name in the reported lines and apply no symbol range

#### Scenario: The focus line is outside the line range

- **WHEN** a report names lines 40 to 62 and a `focusLine` of 70
- **THEN** verification SHALL refuse it

#### Scenario: The file is not in the snapshot

- **WHEN** a report names a file path the snapshot does not hold
- **THEN** verification SHALL refuse it

#### Scenario: The line range ends past the file

- **WHEN** a report names lines 290 to 320 of a file of 300 lines
- **THEN** verification SHALL refuse it

#### Scenario: The line range is over 200 lines

- **WHEN** a report names a range of 240 lines
- **THEN** verification SHALL refuse it

#### Scenario: The symbol is not in the lines

- **WHEN** a report in a file with read-only support names the symbol `OrderService.listOrders` and `listOrders`
  appears nowhere in its line range
- **THEN** verification SHALL refuse it

#### Scenario: A report in top-level code

- **WHEN** a report names the symbol `<module>`, a file in the snapshot, lines 3 to 9 of its 80 lines and a
  `focusLine` of 5
- **THEN** verification SHALL accept the location without looking for a name in those lines

#### Scenario: A top-level report's focus line is outside its line range

- **WHEN** a report names the symbol `<module>`, lines 3 to 9 of a file in the snapshot and a `focusLine` of 14
- **THEN** verification SHALL refuse it

#### Scenario: A supporting site uses the primary location rules

- **WHEN** a report cites a helper, queue or deployment
- **THEN** verify its selected file, range of at most 200 lines and symbol in that range, with the same top-level
  exception
- **AND** do not require a record of which lines a session read

#### Scenario: A guard is missing at a particular call

- **WHEN** one entry calls a provider without a guard and another calls the same helper through an effective guard
- **THEN** cite the unguarded invocation, enclosing symbol, range and exact focus line at the pinned commit
- **AND** keep the guarded entry and common helper out of the diagnosis

#### Scenario: A report lacks support

- **WHEN** a report cites an unrelated declaration, a supporting file outside the snapshot, an invalid range, a missing
  symbol or the wrong subject for a new type
- **THEN** refuse it with a reason and store no Inspection Finding
