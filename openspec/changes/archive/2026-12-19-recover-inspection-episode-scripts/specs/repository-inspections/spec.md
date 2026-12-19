## ADDED Requirements

### Requirement: Written Inspection episodes recover in place

The final episode SHALL use a written script including finding titles, rank and field notes. Template audio and its film SHALL be interim only.

#### Scenario: A run ends during an outage
- **WHEN** final enrichment has run and a temporary episode exists
- **THEN** the final recording still attempts a written script and replaces the same episode

#### Scenario: The script route fails
- **WHEN** retries with backoff and the allowed fallback fail
- **THEN** publish at most one interim with descriptive titles and recover the written edition and film after access returns

#### Scenario: Old histories
- **WHEN** Temporal replays commands issued before the change
- **THEN** the worker follows compatible commands without scheduling historical backfills
