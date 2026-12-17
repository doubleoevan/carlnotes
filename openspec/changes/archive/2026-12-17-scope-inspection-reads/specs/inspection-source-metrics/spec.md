# Spec Delta

## ADDED Requirements

### Requirement: Finding usage explains the cost of each subject

Every new finding pass SHALL retain numeric usage by subject alongside its existing totals. Include turns, input, output, cache-read and cache-write tokens, actual model dollars, distinct files read, accepted findings, scope size and coverage state. Make counts available without reading private step content. Preserve old rows with an unknown breakdown.

#### Scenario: A turn closes its subject

- **WHEN** the last turn of a subject reads the same file twice and reports the same fingerprint twice
- **THEN** charge its usage to that subject before advancing, count one file and one accepted finding, and preserve the totals

#### Scenario: A shared incremental turn

- **WHEN** a permitted combined session serves multiple subjects
- **THEN** label shared attribution and allocate turns, tokens and money deterministically so the sum equals the original totals
- **AND** assign each accepted finding to one primary subject

#### Scenario: A committed step is replayed

- **WHEN** an acknowledgement is lost, a worker resumes, or a compatible rerun inherits earlier work
- **THEN** count each receipt once and distinguish inherited work from new dollar charges
- **AND** a delayed settlement updates the original attribution without duplicating the turn

#### Scenario: Private source and historical data

- **WHEN** an operator compares an interrupted new read with a historical row lacking subject usage
- **THEN** show the new measurements and leave the older breakdown unknown
- **AND** expose no paths, repository names, source, secrets, prompts or step contents through diagnostics
