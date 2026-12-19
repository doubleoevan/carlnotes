# Spec Delta

## ADDED Requirements

### Requirement: Go fixtures are scored apart from the release gate

The finding evaluation SHALL score one Go fixture repository for Performance, Quality and Security and one Go Tech
Stack fixture as suites of their own. Their labels SHALL NOT count toward the 39 planted issues and 97 graded labels
of the release gate.

#### Scenario: A Go suite misses an issue

- **WHEN** the Go Security suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The Go fixtures are read with no network

- **WHEN** a Go suite runs
- **THEN** any request to GitHub, the npm registry or the Go module proxy is refused
- **AND** the Go Tech Stack fixture supplies its release evidence from its own file

#### Scenario: A finding on code that another kind plants

- **WHEN** the Go Quality suite reports a finding on a symbol that the fixture's Security labels plant
- **THEN** the run lists the finding apart and it counts neither for the suite nor against it

### Requirement: A change can set a lower evaluation limit

`INSPECTION_EVAL_LIMIT_DOLLARS` SHALL lower the harness's $200 limit for every run that shares one spend file. The
harness SHALL refuse to start unless the value is a number above 0 and at most 200. With no value the limit SHALL stay
at $200.

#### Scenario: A call would reach the lower limit

- **WHEN** the limit is $60, settled and held charges total $59 and the next call could cost $2
- **THEN** the harness withholds the call and keeps the results it has

#### Scenario: An invalid limit

- **WHEN** the value is empty text, a word, 0 or 250
- **THEN** the harness exits before any model call and names the setting

### Requirement: The source reader meets the release gate

The full finding evaluation SHALL meet the release gate on the source reader with no change to the finding prompt
version.

#### Scenario: The gate after the source reader

- **WHEN** the full evaluation runs on the source reader at finding prompt version 19
- **THEN** it finds 39 of 39 planted issues and passes 97 of 97 graded labels
