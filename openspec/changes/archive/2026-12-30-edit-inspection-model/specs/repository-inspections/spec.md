## MODIFIED Requirements

### Requirement: The edit form shows the estimate of the pick

Both clients SHALL show the selection’s size and the next Inspection's estimate under the table. Update the price as soon as the owner chooses a model. Use the same full or incremental plan as the next read. Show the same rounded range or single price as New inspection.

#### Scenario: A Topic with no succeeded Inspection
- **WHEN** the owner switches from Fable to Opus
- **THEN** price a full read with eligible shared file notes, matching history and applicable Skill reviews
- **AND** discard the previous model's range and ignore replies for earlier selections

#### Scenario: A Topic with succeeded Inspections
- **WHEN** the owner picks different workspaces
- **THEN** show the new selection's price with only comparable reads before saving and flash a changed amount once

### Requirement: Starts preserve the requested scope

An Inspection SHALL check repository access, owner entitlement, current selection, billing identity, configured feature switches and any applicable customer-provider limit. A missing live price SHALL use the kind’s default estimate. The existing Run action SHALL start the selected scope. Worker contention SHALL leave the request queued.

#### Scenario: A quote exceeds the pass limit

- **WHEN** the confirmed estimate is $515 and the owner has sufficient funds
- **THEN** protect $30 for finishing and reserve up to $1,030 for finding issues
- **AND** publish the report even when the guard is reached

#### Scenario: The billing identity changes

- **WHEN** a confirmation refers to a different billing owner or credential
- **THEN** reject that stale authorization before any call

### Requirement: A confirmed estimate is not read again

An estimate that a person asked for SHALL be stored for 15 minutes for that person, commit, baseline, selection, payer,
and model. A start that confirms the estimate SHALL use the stored one and SHALL NOT read the repository's source again
for it. A start whose person, commit, baseline, selection, payer, or model differs SHALL get an estimate of its own.

#### Scenario: A start inside the 15 minutes

- **WHEN** a person confirms an estimate ten minutes after they asked for it and the commit has not changed
- **THEN** the Inspection starts from the stored estimate and no second preview runs

#### Scenario: A push between the estimate and the start

- **WHEN** the default branch moves after a person's estimate
- **THEN** the stored estimate does not match the start, and the start estimates the read of the new commit

#### Scenario: A saved model invalidates quotes
- **WHEN** an owner changes the model with stored next and full estimates
- **THEN** retire both estimates, refuse old confirmations and prevent a late preview from restoring either price
