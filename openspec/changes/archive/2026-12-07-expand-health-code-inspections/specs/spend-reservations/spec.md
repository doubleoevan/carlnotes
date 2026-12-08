## ADDED Requirements

### Requirement: Reserve the selected inspection by payer

Each start SHALL reserve its approved read-specific platform amount and, for own-key accounts, customer model allowance together or neither. Cover analysis, verification, fix guidance, scripts and media once. Do not reserve the entire remaining account balance for smaller reads.

#### Scenario: Standard account

- **WHEN** a full read and a smaller incremental inspection are both affordable
- **THEN** reserve their individual approved amounts including guidance and leave unused headroom available

#### Scenario: Own-key account

- **WHEN** platform media fits but remaining customer model allowance cannot cover verification
- **THEN** start nothing and retain neither hold

#### Scenario: Retry or resumed batch

- **WHEN** a checkpoint already accounts for a completed request
- **THEN** settle it once, reserve only unfinished work and reconcile uncertain receipts before retrying

#### Scenario: Limit during work

- **WHEN** a stage would exceed its funded allowance
- **THEN** pause before dispatch and require fresh authorization for increased spend

### Requirement: Protect enterprise full-read quality

The system SHALL keep Enterprise full-read ceilings at $500 or higher unless the product owner approves a reduction. Available plan funds remain a separate gate. Preserve effort and prefer adequate evidence.

#### Scenario: Generous plan balance

- **WHEN** an estimate is low and at least $500 is available for the full finding pass
- **THEN** the estimate alone cannot impose a lower hard ceiling

## MODIFIED Requirements

### Requirement: The inspection reservation is whole or refused

A reservation of the `inspection` kind SHALL be made in one atomic operation, and only if its
whole amount fits in the owner's remaining monthly budget less their open reservations. Otherwise it SHALL be
rejected, so two paid actions cannot both pass a gate on one budget. A rejected `inspection` reservation SHALL start
no workflow, and the `inspections` row written before it SHALL end `failed`. Every other reservation kind SHALL keep
its living rule.

#### Scenario: Two starts on one budget

- **GIVEN** an owner with 3500 cents of the monthly budget left and two inspection Topics at 3400 cent estimates
- **WHEN** a manual Inspection of each Topic passes its start gate at the same moment, each reading 3500 cents left
- **THEN** one reserves 3400 cents, and the other's reservation is rejected because its 3400 cents do not fit in what
  is left, no workflow starts for it, and its `inspections` row ends `failed`

#### Scenario: A chat turn keeps the soft limit

- **GIVEN** a user with 60 cents of the monthly budget left and no open reservation
- **WHEN** they start a chat turn whose largest cost is 74 cents
- **THEN** the turn reserves and starts, as the living rule of its reservation kind allows

## REMOVED Requirements

### Requirement: A Performance inspection reserves the lower of 52,500 cents and what its owner has left

**Reason**: A single maximum ignores the selected mode and who pays.

**Migration**: Keep already-funded workflows intact. Apply the approved read-specific amount to new work.
