# Spec Delta

## ADDED Requirements

### Requirement: Each Inspection measures retry volume and outage wait time

The Inspection SHALL record actual retries per external boundary and cumulative milliseconds spent waiting for model recovery. Preserve observed counts through failure and resume. Keep missing observations distinct from measured zero. Replaying a timer or delivery SHALL NOT add a second observation.

#### Scenario: A retry succeeds

- **WHEN** a query fails twice before success while an independent lookup succeeds immediately
- **THEN** record two Postgres retries and zero lookup retries

#### Scenario: A durable wait spans workers

- **WHEN** the workflow waits ten minutes across two workers
- **THEN** record 600000 milliseconds once without counting call duration or activity retries as wait time

### Requirement: Each Inspection measures checkpoint saves and coverage gaps

Record encrypted bytes submitted and elapsed milliseconds including retries for each attempted save. Measure current and peak lag in steps from completed progress to the latest confirmed save, with zero saved steps before the first success. Count failed saves and each unresolved partial reason using bounded numeric fields. Measurements SHALL survive failure and replay without exposing content.

#### Scenario: Storage is behind

- **WHEN** the pass has completed 12 steps and the latest confirmed save is step 10
- **THEN** record a lag of two steps even if step 11 was replaced before transmission

#### Scenario: Storage catches up

- **WHEN** step 12 saves after a retry and the pass remains at 12
- **THEN** current lag is zero, the peak remains at least two and the save duration includes retry time

#### Scenario: No save succeeds

- **WHEN** each attempted save fails
- **THEN** retain attempted sizes, elapsed times, failures and lag without fabricating a successful save

#### Scenario: Several gaps overlap

- **WHEN** two subjects fail and one package lookup fails, then a finalization is replayed
- **THEN** the numeric counts show two missed subjects and one failed lookup exactly once, without any names or paths
