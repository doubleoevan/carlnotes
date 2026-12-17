# Spec Delta

## ADDED Requirements

### Requirement: An outage pauses spending while preserving the hold

A timed provider wait SHALL preserve the authorized reservation, maintain existing invoice obligations and dispatch no new paid work. Only actual settled usage counts toward spend.

#### Scenario: Ten minutes without service

- **WHEN** the provider recovers after a ten-minute outage
- **THEN** no additional charge accrued during the wait and the original remaining Budget still applies

#### Scenario: A retry under a different row

- **WHEN** an owner resumes after an error
- **THEN** do not reserve or bill finished steps again and keep prior spend on the original billing record

### Requirement: A charge adjusts the Inspection reservation once

Each charged step SHALL durably record its spend before enqueuing a save. Replace the hold at each paid step and stage with the unspent authorized amount. Separate any unresolved provider liability from the unused reservation before publication. Retain only that liability and the applicable funded allowance for pending media. Never bill carried progress twice.

#### Scenario: A charge precedes an upload

- **WHEN** an Inspection with 11,500 cents reserved and 900 spent completes a 60-cent step
- **THEN** record 960 cents and hold 10,540 even when the upload is coalesced or fails

#### Scenario: A charge acknowledgement is lost

- **WHEN** a retry encounters an existing step receipt
- **THEN** restore its result, reconcile the hold and apply no second debit

#### Scenario: The provider response is lost

- **WHEN** a paid request has an unknown outcome after earlier findings committed
- **THEN** stop dispatch, preserve the disputed amount and publish the earlier findings as partial
- **AND** settle the original request once without repeating it, publishing again or sending another email

#### Scenario: The first response is lost

- **WHEN** the first dispatch has no confirmed outcome and no other work can be reported
- **THEN** block further spend and wait for settlement only until the reaper deadline. If still unknown then, publish partial with the recorded spend
- **AND** allow failure before that deadline only with confirmed zero spend and nothing to show

#### Scenario: A stage advances

- **WHEN** 9,100 cents of 11,500 are spent before comparing
- **THEN** the remaining hold is 2,400 cents before media settlement

#### Scenario: Media starts or waits

- **WHEN** a funded recording starts, waits for speech or proceeds to rendering
- **THEN** retain its existing media allowance exactly once within the approved amount

## MODIFIED Requirements

### Requirement: An Inspection's reservation never expires while the Inspection is under way

Maintain a three-hour hold for active report work and a twelve-hour hold for pending media. Progress and periodic renewal SHALL keep applicable holds alive independently of successful uploads. Renew a recording wait every 15 minutes.

#### Scenario: A finding pass of four hours

- **GIVEN** an Inspection whose finding pass has gone on for four hours over two attempts, with a progress receipt a
  few minutes ago
- **WHEN** the owner's remaining budget is read
- **THEN** the read still subtracts the Inspection's reservation

#### Scenario: A wait of 14 hours for an admin's recording pause

- **GIVEN** an Inspection that has waited 14 hours at its `recording` stage for an admin's recording pause, asking
  again every 15 minutes
- **WHEN** the owner's remaining budget is read
- **THEN** the read still subtracts the Inspection's 1,500 cent reservation

### Requirement: An Inspection's reservation is released when the Inspection ends

Release the unused report hold at failure or publication. Settle outstanding provider liabilities separately against their original dispatches. Release the remaining funded media allowance when media finishes, fails, expires or is skipped. A pause at pin or a rejected start SHALL release the hold with nothing spent. Charge actual cost only. An abandoned hold expires automatically.

#### Scenario: A succeeded Inspection returns the difference

- **GIVEN** an Inspection that reserved 11,500 cents at its start
- **WHEN** its stage turns `done` after 10,150 cents of cost in all, its podcast episode's and its topic video's among
  them
- **THEN** the reservation is gone, and the owner's remaining budget is lower by 10,150 cents alone

#### Scenario: A failed Inspection releases its reservation

- **WHEN** a zero-spend Inspection cannot store its initial snapshot and has no reportable work
- **THEN** release its entire reservation and record zero spend

#### Scenario: A partial Inspection releases its unused reservation

- **GIVEN** an Inspection that reserved 11,500 cents and stops after 900 cents of model calls
- **WHEN** its partial report publishes without pending media
- **THEN** the reservation is released, and the 900 cents stay recorded as the owner's spend

#### Scenario: A pin that pauses the Inspection Repository releases the reservation

- **GIVEN** an Inspection that reserved 11,500 cents, whose pin finds the repository archived
- **WHEN** the Inspection ends `failed` with the failure reason that names the pause
- **THEN** the reservation is released, and nothing is recorded as the owner's spend

#### Scenario: A workflow start that fails releases the reservation

- **GIVEN** a start that wrote its `inspections` row and reserved 11,500 cents
- **WHEN** the workflow start fails
- **THEN** the row is marked `failed`, and the reservation is released

#### Scenario: A dead worker's reservation expires before the recording stage

- **GIVEN** a worker that died while an Inspection was at its `finding` stage
- **WHEN** three hours have passed after its last progress renewal
- **THEN** the reservation stops counting, and the next read of the owner's remaining budget no longer subtracts it

#### Scenario: A dead worker's reservation expires at the recording stage

- **GIVEN** a worker that died while an Inspection was at its `recording` stage
- **WHEN** 12 hours have passed after the reservation was last renewed
- **THEN** the 1,500 cent reservation stops counting

#### Scenario: A report outlives media

- **WHEN** a recording fails or its pause lasts a day
- **THEN** release the remaining media hold once without reversing report charges or changing success

## REMOVED Requirements

### Requirement: An Inspection's reservation is replaced at each checkpoint write and each stage write

**Reason**: Background saves can skip revisions and cannot own charges.

**Migration**: Use “A charge adjusts the Inspection reservation once”.
