# spend-reservations Specification

## Purpose
TBD - created by archiving change reserve-spend-before-calls. Update Purpose after archive.

## Requirements

### Requirement: A call's largest cost is reserved before it runs

Before a chat turn, a voice turn's transcription, a spoken part of a reply, or a scored Resource runs, the app SHALL
estimate the call's largest possible cost at the rates in the budget module, from the input the call sends and the
call's output limit, and SHALL reserve that amount. The user budget is a soft limit: a call SHALL start while what is
spent plus every open reservation is below the budget, even if its maximum would take the month past it, and its
reservation then counts against what is left. A call SHALL be rejected once what is spent plus the open reservations
reach the budget, before anything posts, with the rejection wording the spent budget already uses. A user with budget
left is never rejected, a second call is rejected while a running first call holds the rest of the budget, and the month
passes the budget by at most about one call's maximum. A spoken part SHALL be rejected only once what is spent reaches
the budget, whatever the open reservations hold, since it speaks a reply whose chat turn already holds a reservation.
When the call ends, its reservation SHALL settle: the actual cost is recorded as spend and the reservation is removed,
so what was reserved above the actual cost returns to the remaining budget. When the call fails, the reservation SHALL
be released. A reservation SHALL expire on its own after the call kind's longest run plus a margin, so a process that
dies holding one never holds it for good.

#### Scenario: A call with budget left starts even if its maximum does not fit

- **WHEN** a user has sixty cents of budget left and starts a chat turn whose maximum is seventy-four cents
- **THEN** the turn reserves its maximum and runs

#### Scenario: A second call is rejected while the first is running

- **WHEN** a user's first chat turn is running and holds a reservation that took the rest of the budget, and the user
  starts a second turn on another replica
- **THEN** the second turn is rejected before it posts, and a turn started after the first releases runs

#### Scenario: A turn's own reservation never rejects its spoken reply

- **WHEN** a chat turn's reservation holds the rest of the user's budget and its reply is spoken while it still streams
- **THEN** each spoken part reserves and runs, and a spoken part is rejected only once the recorded spend reaches the
  budget

#### Scenario: Overshoot is bounded by one call's maximum

- **WHEN** several calls start at once against the same user's budget
- **THEN** each starts only while what is spent plus the open reservations is below the budget, so what they hold passes
  the budget by less than one call's maximum

#### Scenario: Settling returns the difference

- **WHEN** a turn reserved its maximum and ends at a quarter of it
- **THEN** the turn's cost is recorded as spend, the reservation is gone, and the remaining budget is lower by the
  actual cost alone

#### Scenario: A failed call releases its reservation

- **WHEN** a model call fails after reserving
- **THEN** the reservation is released and no spend is recorded for it

#### Scenario: A crashed process's reservation expires

- **WHEN** a process dies holding a reservation
- **THEN** the reservation stops counting after it expires, and the next read of the remaining budget no longer
  subtracts it

#### Scenario: A turn is rejected once the budget is reached

- **WHEN** what a user has spent plus their open reservations have reached the budget
- **THEN** the turn is rejected with the spent budget rejection before the chat message is stored, and no model is
  called

### Requirement: User reservations live in Redis and degrade to today's check

Open reservations for a user SHALL be kept in Redis, so every api and worker replica subtracts the same open amount, and
the reserve SHALL be one atomic operation: prune the expired, sum the open, compare against the remaining, add if it
fits. The spent figure the check reads SHALL be the app's own monthly sums of scan, chat, podcast episode, and
Inspection spend, the figure every budget gate reads today, read once per request. When Redis is unreachable or the
operation times out, the gate SHALL fall back to today's check of spend against the budget and allow the call, never
reject it, and the fallback SHALL count as a Redis error on the minute line, the same degrade-not-stop rule as the other
Redis paths.

#### Scenario: Replicas see one open amount

- **WHEN** a turn reserves on one replica and a second turn on another replica reads the remaining budget
- **THEN** the second read subtracts the first turn's reservation

#### Scenario: Redis down means today's check

- **WHEN** Redis is unreachable and a user under budget starts a chat turn
- **THEN** the turn runs under the spend-against-budget check alone, and the outage is counted on the minute line

#### Scenario: An Inspection's cost is in the spent figure

- **GIVEN** an owner whose spend this month is $21 of Inspection cost and nothing else
- **WHEN** the owner starts a chat turn and its reservation check reads the spent figure
- **THEN** the spent figure is $21

### Requirement: A Scan reserves inside its own budget

A Scan's `Budget` SHALL carry the dollars its running Resources have reserved. Before a Resource enters the paid
section it SHALL reserve its largest cost at the fetch and scoring rates, and it SHALL start only while the spent and
reserved dollars together are below the Scan limit, even if its largest cost would take the Scan past it, so the
Resources running at once pass the limit by at most one Resource's largest cost. When the Resource's paid work ends, its
actual cost SHALL be charged and its reservation removed, and a Resource that fails SHALL release its reservation. The
budget checkpointed in heartbeat details SHALL carry settled spend only, and a budget resumed from a checkpoint SHALL
start with no open reservation. Podcast episodes SHALL keep their cutoff pause and SHALL NOT reserve.

#### Scenario: Four parallel items start only while budget is left

- **WHEN** four Resources are dispatched at once against a Scan budget with two and a half Resources' maximums left
- **THEN** three reserve and score, the fourth is deferred unscored, and the Scan passes its limit by less than one
  Resource's maximum

#### Scenario: A resumed budget holds no reservation

- **WHEN** a review attempt dies holding reservations and the next attempt resumes from its checkpoint
- **THEN** the resumed budget's spent dollars are the first attempt's settled spend, and its reserved dollars are zero

### Requirement: A Performance inspection reserves the lower of 52,500 cents and what its owner has left

When a Performance inspection starts, it SHALL reserve against the Topic owner's monthly budget, under the
`inspection` reservation kind, the lower of 52,500 cents and the owner's remaining budget less their open reservations
as the start gate read them, which the gate has shown is at least the estimate. The 52,500 cents SHALL be 50,000 for
the finding pass, 1,000 for the architecture read and the rechecks, and 1,500 for the podcast episode and topic video.

#### Scenario: An owner with more than 52,500 cents left reserves 52,500

- **GIVEN** an inspection Topic whose inspection estimate is 10,760 cents, and an admin with 60,000 cents of the monthly
  budget left and no open reservation
- **WHEN** the Topic's Inspection starts
- **THEN** 52,500 cents are reserved for the admin under the `inspection` reservation kind, and any other paid action
  reads 7,500 cents left while the reservation is open

#### Scenario: An owner with less reserves what is left

- **GIVEN** an inspection Topic whose inspection estimate is 10,760 cents, and an owner on the Enterprise plan with
  25,000 cents of the monthly budget left and no open reservation
- **WHEN** the Topic's Inspection starts
- **THEN** 25,000 cents are reserved, of which the finding pass may spend 22,500 and the architecture read and the
  rechecks 1,000 more, as `inspection-findings` rules, so 1,500 cents stay for the podcast episode and topic video

#### Scenario: A member's Inspection reserves against the owner

- **GIVEN** a team Topic whose member starts a manual Inspection that passes its start gate
- **WHEN** the Inspection reserves
- **THEN** the reservation is the owner's, and the member's remaining budget does not change

### Requirement: The inspection reservation is whole or refused

A reservation of the `inspection` kind SHALL be made in one atomic operation, and only if its
whole amount fits in the owner's remaining monthly budget less their open reservations. Otherwise it SHALL be
rejected, so two paid actions cannot both pass a gate on one budget. A rejected `inspection` reservation SHALL start
no workflow, and the `inspections` row written before it SHALL end `failed`. Every other reservation kind SHALL keep
its living rule.

#### Scenario: Two starts on one budget

- **GIVEN** an owner with 3500 cents of the monthly budget left and two inspection Topics at 3400 cent estimates
- **WHEN** a manual Inspection of each Topic passes its start gate at the same moment, each reading 3500 cents left
- **THEN** one reserves 3500 cents, and the other's reservation is rejected because its 3500 cents do not fit in what
  is left, no workflow starts for it, and its `inspections` row ends `failed`

#### Scenario: A chat turn keeps the soft limit

- **GIVEN** a user with 60 cents of the monthly budget left and no open reservation
- **WHEN** they start a chat turn whose largest cost is 74 cents
- **THEN** the turn reserves and starts, as the living rule of its reservation kind allows

### Requirement: An Inspection's reservation is replaced at each checkpoint write and each stage write

With each checkpoint write of the finding pass and at each stage write, an Inspection's `inspection` reservation SHALL
be replaced, in the step that records the cost, by one for what it may still spend: the amount reserved at its start
less the cost its `inspections` row has recorded. From the write of the `recording` stage on it SHALL instead be 1,500
cents. So a cost SHALL NOT count twice, as spend and as reserved, and SHALL never be invisible.

#### Scenario: A step of the finding pass moves its cost from reserved to spent

- **GIVEN** an Inspection that reserved 11,500 cents at its start, whose finding pass has recorded 900 cents of cost
- **WHEN** a step that cost 60 cents writes its checkpoint
- **THEN** the row's cost is 960 cents and the reservation is replaced by one of 10,540 cents in that step, so the
  owner's remaining budget is lower by 11,500 cents in all before and after it

#### Scenario: A recorded cost is not counted twice

- **GIVEN** an Inspection that reserved 11,500 cents at its start, whose row has recorded 9,100 cents of cost when its
  `comparing` stage is written
- **WHEN** the stage is written
- **THEN** the reservation is replaced by one of 2,400 cents with a three hour expiry, and the owner's remaining budget
  is lower by 11,500 cents in all, not by 20,600

#### Scenario: The recording stage holds 1,500 cents

- **GIVEN** an Inspection that reserved 11,500 cents at its start, whose row has recorded 10,350 cents of cost
- **WHEN** its `recording` stage is written
- **THEN** the reservation is replaced by one of 1,500 cents with a 12 hour expiry

#### Scenario: A wait at the recording stage keeps the reservation

- **GIVEN** a scheduled Inspection whose chapters have waited five hours at the `recording` stage for the speech
  model's Flex tier
- **WHEN** the owner's remaining budget is read
- **THEN** the read still subtracts the Inspection's 1,500 cent reservation

#### Scenario: The rendering stage keeps 1,500 cents

- **GIVEN** an Inspection whose podcast episode has published
- **WHEN** its `rendering` stage is written
- **THEN** the reservation is replaced by one of 1,500 cents with a 12 hour expiry

### Requirement: An Inspection's reservation never expires while the Inspection is under way

The `inspection` reservation SHALL have a three hour expiry before the `recording` stage and a 12 hour expiry from it
on. Each checkpoint write of the finding pass SHALL renew the expiry, and so SHALL each 15 minute ask while the
Inspection waits at its `recording` stage. So the reservation SHALL NOT end while the Inspection is under way.

#### Scenario: A finding pass of four hours

- **GIVEN** an Inspection whose finding pass has gone on for four hours over two attempts, with a checkpoint write a
  few minutes ago
- **WHEN** the owner's remaining budget is read
- **THEN** the read still subtracts the Inspection's reservation

#### Scenario: A wait of 14 hours for an admin's recording pause

- **GIVEN** an Inspection that has waited 14 hours at its `recording` stage for an admin's recording pause, asking
  again every 15 minutes
- **WHEN** the owner's remaining budget is read
- **THEN** the read still subtracts the Inspection's 1,500 cent reservation

### Requirement: An Inspection's reservation is released when the Inspection ends

The `inspection` reservation SHALL be released when the Inspection ends: once its stage is `done`, after its topic
video is ready, failed, or left out, or once it is marked `failed`. A pin that ends the Inspection for a paused Topic
Repository, and a workflow start that fails, SHALL release it with nothing spent. The Inspection's cost SHALL be the
recorded spend, never the reserved amount or the estimate. A reservation that is neither replaced nor released SHALL
expire on its own.

#### Scenario: A succeeded Inspection returns the difference

- **GIVEN** an Inspection that reserved 11,500 cents at its start
- **WHEN** its stage turns `done` after 10,150 cents of cost in all, its podcast episode's and its topic video's among
  them
- **THEN** the reservation is gone, and the owner's remaining budget is lower by 10,150 cents alone

#### Scenario: A failed Inspection releases its reservation

- **GIVEN** an Inspection that reserved 11,500 cents and fails after 900 cents of model calls
- **WHEN** it is marked `failed`
- **THEN** the reservation is released, and the 900 cents stay recorded as the owner's spend

#### Scenario: A pin that pauses the Topic Repository releases the reservation

- **GIVEN** an Inspection that reserved 11,500 cents, whose pin finds the repository archived
- **WHEN** the Inspection ends `failed` with the failure reason that names the pause
- **THEN** the reservation is released, and nothing is recorded as the owner's spend

#### Scenario: A workflow start that fails releases the reservation

- **GIVEN** a start that wrote its `inspections` row and reserved 11,500 cents
- **WHEN** the workflow start fails
- **THEN** the row is marked `failed`, and the reservation is released

#### Scenario: A dead worker's reservation expires before the recording stage

- **GIVEN** a worker that died while an Inspection was at its `finding` stage
- **WHEN** three hours have passed after its last checkpoint write
- **THEN** the reservation stops counting, and the next read of the owner's remaining budget no longer subtracts it

#### Scenario: A dead worker's reservation expires at the recording stage

- **GIVEN** a worker that died while an Inspection was at its `recording` stage
- **WHEN** 12 hours have passed after the reservation was last renewed
- **THEN** the 1,500 cent reservation stops counting
