## MODIFIED Requirements

### Requirement: A pass that a new reader version interrupts ends with a report

A finding pass that a worker stop leaves unfinished SHALL end with a report if the next worker runs another map or
rules version. A full read SHALL continue from its checkpoint. An incremental read whose baseline has an earlier map
version SHALL finish its finding pass on the selection it pinned, publish its report with a gap that says the earlier
read could not be compared, and leave the Topic's next Inspection a full read. An incremental read that pinned no
selection before the deploy SHALL close as partial before any finding step. No stored paid step SHALL be paid for again.

#### Scenario: A full read crosses the deploy

- **GIVEN** a full read stopped at step 40 with 900 cents spent under the earlier policy key
- **WHEN** a worker with a new map and rules version takes it over
- **THEN** it resumes at step 40 on the files it committed and the subject scopes it froze, with 900 cents spent
- **AND** the report is complete and each step is charged once
- **AND** its read evidence records the policy key that the pass started under

#### Scenario: An incremental read crosses the deploy

- **GIVEN** an incremental read with a verified finding, one finished subject, a pinned selection and a version 1
  baseline
- **WHEN** a worker with map version 2 takes it over
- **THEN** it finishes the other subjects on the pinned files and charges each stored step once
- **AND** it publishes one report with that finding and every subject graded
- **AND** the report records a gap that says the earlier read could not be compared
- **AND** the Topic keeps its baseline, and its next Inspection is a full read

#### Scenario: No paid step yet

- **WHEN** the deploy interrupts an incremental read before any attempt pinned its selection
- **THEN** the Inspection publishes a partial report that names every subject and does not fail
- **AND** the finding pass charges nothing

#### Scenario: A Tech Stack ranking was already paid for

- **GIVEN** a checkpoint that holds a paid ranking of package changes
- **WHEN** the new rules change the call sites that the ranking was scored on
- **THEN** the report keeps the verified order with no second ranking call
