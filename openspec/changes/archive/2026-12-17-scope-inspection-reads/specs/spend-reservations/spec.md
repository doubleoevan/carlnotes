# Spec Delta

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
- **THEN** one reserves the available 3500 cents, and the other's reservation is rejected because its required 3500 cents do not fit in what
  is left, no workflow starts for it, and its `inspections` row ends `failed`

#### Scenario: A chat turn keeps the soft limit

- **GIVEN** a user with 60 cents of the monthly budget left and no open reservation
- **WHEN** they start a chat turn whose largest cost is 74 cents
- **THEN** the turn reserves and starts, as the living rule of its reservation kind allows

### Requirement: Protect enterprise full-read quality

Every new finding pass, including Enterprise, SHALL use the lowest of its kind’s pass limit, 1.5 times the confirmed estimate rounded down to whole cents and the initial funded hold less protected finishing work. Retain model effort and evidence quality. Preserve tighter mode and payer limits. The kind’s $500 limit remains an upper bound.

#### Scenario: Generous plan balance

- **WHEN** a full read is quoted at $102.46 and at least $530 is available
- **THEN** the finding pass can spend at most $153.69 and the total hold cannot exceed $183.69 with $30 protected

#### Scenario: Available funds reduce the pass

- **WHEN** $120 is available against the same $102.46 estimate
- **THEN** hold at most $120, protect $30 and allow at most $90 for finding issues

#### Scenario: Minimum and maximum

- **WHEN** a fully funded pass is quoted at $5.01
- **THEN** cap it at $7.51 with a total hold of $37.51
- **AND** a fully funded $400 quote remains capped at $500 for the pass and $530 in total

## ADDED Requirements

### Requirement: The authorized hold matches the finding ceiling

The initial hold SHALL target the quote-based finder ceiling plus finishing work once. Protect the existing minimum start balance, incremental cap, free and paid gates and customer and platform split. The combined reservation cannot exceed available authorized funds. A retry, restart, resume or renewal SHALL never raise the authorized ceiling or debit a completed step again.

#### Scenario: A retry inherits spend

- **WHEN** a compatible retry inherits $23 spent against a $30 finding Budget and completes another $4 turn
- **THEN** charge only $4 to the new Inspection and leave at most $3 for finding work

#### Scenario: Outstanding provider cost

- **WHEN** a turn’s maximum possible charge plus settled and unresolved work could exceed the pass Budget
- **THEN** do not dispatch it and retain pending liabilities under their original identities
- **AND** publish partial with a Budget stop when no further authorized work fits, preserving the protected report and recording allowance

#### Scenario: Separate payers

- **WHEN** the owner uses a connected model and the platform funds recording
- **THEN** reserve each portion once under its own limit and retain the same combined ceiling
- **AND** reject an unfunded start and release unmatched holds
