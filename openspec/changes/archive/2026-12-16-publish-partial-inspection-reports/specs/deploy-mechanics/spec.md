# Spec Delta

## ADDED Requirements

### Requirement: In-flight Inspections retain their workflow behavior

Every workflow change behind `patched("inspection-partial-reports")` SHALL preserve the command sequence and interpretation of earlier histories. Existing Inspections finish on their previous path through deployment. Newly started Inspections use the revised behavior. Never use queue labels in code. Replaying a recorded pre-change history SHALL cause no incompatibility or external side effect.

#### Scenario: Deploy during an Inspection

- **WHEN** a workflow started before the change continues on an updated worker
- **THEN** the recorded pre-change history replays deterministically and that execution follows its legacy path

#### Scenario: Start after deployment

- **WHEN** a new workflow starts on an updated worker
- **THEN** publish its report before recording and use durable timers if spending must pause

### Requirement: Inspection faults are configurable only in tests and development

An optional setting SHALL independently control simulated transient failures for Inspection object storage, Postgres and model attempts. Accept rates from zero through one inclusive only in tests and development. When set in production, including zero or an empty value, every worker SHALL refuse to start before polling. Without the setting, inject nothing.

#### Scenario: Mixed faults

- **WHEN** a whole Inspection of each kind runs with all three rates at five percent and a reproducible seed
- **THEN** each kind encounters each injected failure, publishes its verified issues and never charges a completed step twice

#### Scenario: A production process inherits the setting

- **WHEN** any production queue group starts with the setting present
- **THEN** startup fails before the worker polls or dispatches work

#### Scenario: A malformed setting

- **WHEN** development configuration contains an invalid rate or unknown field
- **THEN** reject it before accepting work

#### Scenario: An ordinary deployment

- **WHEN** the setting is absent
- **THEN** do not simulate errors on any call
