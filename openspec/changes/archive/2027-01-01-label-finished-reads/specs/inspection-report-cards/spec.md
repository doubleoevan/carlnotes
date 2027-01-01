# Spec Delta

## ADDED Requirements

### Requirement: A report is called partial only if its read did not finish

A report that misses only follow-up checks SHALL NOT be called partial on the Topic page, in the Inspection log, in the
report, in its email or over MCP. Each of them that lists coverage SHALL name the missed checks. The follow-up checks
are the recheck of an earlier issue, the second check of an issue with its fix guidance, and the package lookups. Any
other incomplete report SHALL keep its partial label.

#### Scenario: Every area was read and some checks were missed

- **GIVEN** a full Performance read that graded all seven areas
- **WHEN** some earlier issues got no verdict and some new issues got no second check
- **THEN** the Topic page shows no partial label, the Inspection log says "Full read" and the report's first row says
  "Overall"
- **AND** the Inspection log, the report, the email and the MCP read name the missed checks

#### Scenario: The provider fails during the rechecks

- **WHEN** the provider refuses the rechecks that follow a finished read
- **THEN** no label says partial, and the report names the outage and the missed checks

#### Scenario: An area is unfinished

- **WHEN** one of seven areas is unfinished and a second check was missed too
- **THEN** the Topic page and the Inspection log say "Partial read", and the report and the email say "Partial: 6 of 7
  areas"

#### Scenario: The provider fails during the read

- **WHEN** an outage ends the read and is recorded without a missed recheck
- **THEN** the report stays partial, even if a small read had already opened every file

#### Scenario: An older report without a reason

- **WHEN** an older report is marked incomplete and records no reason
- **THEN** it keeps its partial label

### Requirement: A missed check shows under its own name

The report SHALL show each gap that names no file, package or area under the gap's own name, once and without a partial
label above it. Leads without a verdict SHALL show on a line of their own if no area is unfinished. If the report card
itself isn't called partial, the description SHALL say that some checks are still due.

#### Scenario: A read misses three kinds of checks

- **WHEN** a reader opens a report that misses rechecks of earlier issues, second checks and fix guidance
- **THEN** the description says "Some checks are still due." and the report shows those three names as its only coverage
  lines

#### Scenario: Every area was read and three leads got no verdict

- **WHEN** a reader opens a report that read every area and left three leads without a verdict
- **THEN** the description says "Some checks are still due." and the report shows "3 leads due for another check"
  without the heading "Areas Carl didn't finish"
- **AND** if an area is unfinished too, the heading stays and the line stands above the area

#### Scenario: A partial report with a failed static check

- **WHEN** a partial report lists an unfinished area and static checks that did not finish
- **THEN** the static checks show under their own name, and the first row still says how many areas finished
