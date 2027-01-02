# Spec Delta

## MODIFIED Requirements

### Requirement: The inspection reservation is whole or refused

A reservation of the `inspection` kind SHALL be made in one atomic operation, and only if its whole amount fits in the
remaining monthly budget of the user that the Inspection bills, less their open reservations. Otherwise it SHALL be
rejected, so two paid actions cannot both pass a gate on one budget. A rejected `inspection` reservation SHALL start no
workflow, and the `inspections` row written before it SHALL end `failed`. Every other reservation kind SHALL keep its
living rule.

#### Scenario: Two starts on one budget

- **GIVEN** an owner with 3500 cents of the monthly budget left and two inspection Topics at 3400 cent estimates
- **WHEN** a manual Inspection of each Topic passes its start gate at the same moment, each reading 3500 cents left
- **THEN** one reserves the available 3500 cents, and the other's reservation is rejected because its required 3500
  cents do not fit in what
  is left, no workflow starts for it, and its `inspections` row ends `failed`

#### Scenario: A chat turn keeps the soft limit

- **GIVEN** a user with 60 cents of the monthly budget left and no open reservation
- **WHEN** they start a chat turn whose largest cost is 74 cents
- **THEN** the turn reserves and starts, as the living rule of its reservation kind allows

#### Scenario: A teammate's start

- **WHEN** a teammate starts an Inspection of somebody else's Topic on the platform's models
- **THEN** the hold is made on the teammate's budget, and none is made on the owner's
