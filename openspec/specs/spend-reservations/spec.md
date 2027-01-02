# spend-reservations Specification

## Purpose

Reserve enough money for concurrent calls, Scans and Inspections, then settle actual costs and release unused funds.

## Requirements

### Requirement: A call's largest cost is reserved before it runs

Before a chat turn, a voice turn's transcription, a spoken part of a reply, or a scored Resource runs, the app SHALL
estimate the call's largest possible cost at the rates in the budget module, from the input the call sends and the
call's output limit, and SHALL reserve that amount.

#### Scenario: A call starts and settles

- **WHEN** a reader starts a call that uses their monthly Budget
- **THEN** The user budget is a soft limit: a call SHALL start while what is
spent plus every open reservation is below the budget, even if its maximum would take the month past it, and its
reservation then counts against what is left. A call SHALL be rejected once what is spent plus the open reservations
reach the budget, before anything posts, with the rejection wording the spent budget already uses. A user with budget
left is never rejected, a second call is rejected while a running first call holds the rest of the budget, and the month
passes the budget by at most about one call's maximum. A spoken part SHALL be rejected only once what is spent reaches
the budget, whatever the open reservations hold, since it speaks a reply whose chat turn already holds a reservation.
- **AND** When the call ends, its reservation SHALL settle: the actual cost is recorded as spend and the reservation is removed,
so what was reserved above the actual cost returns to the remaining budget.
- **AND** When the call fails, the reservation SHALL
be released.
- **AND** A reservation SHALL expire on its own after the call kind's longest run plus a margin, so a process that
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
fits.

#### Scenario: Concurrent requests or a Redis outage

- **WHEN** a service checks spend before accepting a call
- **THEN** The spent figure the check reads SHALL be the app's own monthly sums of scan, chat, podcast episode, and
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

A Scan's `Budget` SHALL carry the dollars its running Resources have reserved.

#### Scenario: A Resource enters paid work

- **WHEN** a Scan processes Resources in parallel
- **THEN** Before a Resource enters the paid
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

For all plans and kinds the system SHALL guard the finding pass at twice the confirmed estimate in cents. With no
estimate use $500. Never exceed funded money after protecting finishing work. Keep provider limits, prior charges and
admitted limits if the same Inspection resumes. Charges of an earlier Inspection SHALL NOT count against the limit of
the one that continues it.

#### Scenario: Generous plan balance
- **WHEN** a full or incremental read is quoted at $102.46 with sufficient funds
- **THEN** hold $204.92 for finding issues and $30 for finishing

#### Scenario: Available funds reduce the pass
- **WHEN** $120 is available against the same $102.46 estimate
- **THEN** hold at most $120, protect $30 and allow at most $90 for finding issues

#### Scenario: Minimum and maximum
- **WHEN** a fully funded read is quoted at $5.01 or $515
- **THEN** allow $10.02 or $1,030 respectively to find issues

#### Scenario: A legacy run has no estimate
- **WHEN** the worker has neither an admitted limit nor a confirmed estimate
- **THEN** use $500 for finding issues, subject to the original hold

### Requirement: An outage pauses spending while preserving the hold

A timed provider wait SHALL preserve the authorized reservation, maintain existing invoice obligations and dispatch no new paid work. Only actual settled usage counts toward spend.

#### Scenario: Ten minutes without service

- **WHEN** the provider recovers after a ten-minute outage
- **THEN** no additional charge accrued during the wait and the original remaining Budget still applies

#### Scenario: A retry under a different row

- **WHEN** an owner resumes after an error
- **THEN** do not reserve or bill finished steps again and keep prior spend on the original billing record

### Requirement: A charge adjusts the Inspection reservation once

Each charged step SHALL durably record its spend before enqueuing a save. Replace the hold at each paid step and stage
with the unspent authorized amount. Separate any unresolved provider liability from the unused reservation before
publication. Retain only that liability and the applicable funded allowance for pending media. Never bill carried
progress twice. A request that the platform pays for is repeatable if it belongs to the finding pass, the architecture
read, the rechecks, the second checks or the titles. A repeatable request left open by an earlier attempt, or by the
Inspection that this one continues, SHALL NOT block the next one. A repeatable request whose response was lost SHALL be
sent again. In both cases a finding pass request SHALL keep its hold against the finding Budget. A lost check SHALL keep
its hold against the checks' limit until its attempt ends. The owner SHALL NOT be charged for the lost one. Outside the
finding pass the owner SHALL NOT be charged for a request that the next attempt closed either, even if its answer
arrives.

#### Scenario: A charge precedes an upload

- **WHEN** an Inspection with 11,500 cents reserved and 900 spent completes a 60-cent step
- **THEN** record 960 cents and hold 10,540 even when the upload is coalesced or fails

#### Scenario: A charge acknowledgement is lost

- **WHEN** a retry encounters an existing step receipt
- **THEN** restore its result, reconcile the hold and apply no second debit

#### Scenario: The provider response is lost

- **WHEN** a repeatable request loses its response while its worker runs: its connection closes, the gateway answers
  500, 502 or 504, the response breaks off, or it names no usage
- **THEN** close the request without a charge, keep its full hold until its bill is known and send it again
- **AND** count it as a provider failure of its file or its check, so the third in a row pauses the Inspection as an
  outage does

#### Scenario: Two responses are lost at once

- **WHEN** two of the requests that are open side by side lose their responses
- **THEN** close both, keep both holds and send both again while the other requests go on

#### Scenario: Every open request loses its response

- **WHEN** eight responses in a row are lost across all files
- **THEN** pause the Inspection at once and let a single request check the provider after the wait

#### Scenario: An Inspection loses too many responses

- **WHEN** 25 responses of one Inspection are lost, before or after a restart
- **THEN** leave the 25th request open, stop dispatch and publish the earlier findings as partial

#### Scenario: The lost request is never sent again

- **WHEN** a request on a customer's own key or one that is not repeatable has an unknown outcome after earlier
  findings committed
- **THEN** stop dispatch, preserve the disputed amount and publish the earlier findings as partial
- **AND** settle the original request once without repeating it, publishing again or sending another email

#### Scenario: The first response is lost

- **WHEN** the first dispatch has no confirmed outcome, is not sent again and no other work can be reported
- **THEN** block further spend and wait for settlement only until the reaper deadline. If still unknown then, publish
  partial with the recorded spend
- **AND** allow failure before that deadline only with confirmed zero spend and nothing to show

#### Scenario: A stage advances

- **WHEN** 9,100 cents of 11,500 are spent before comparing
- **THEN** the remaining hold is 2,400 cents before media settlement

#### Scenario: Media starts or waits

- **WHEN** a funded recording starts, waits for speech or proceeds to rendering
- **THEN** retain its existing media allowance exactly once within the approved amount

#### Scenario: A stopped worker leaves a request open

- **WHEN** a worker is stopped before a repeatable request is answered
- **THEN** close the request without a charge and let the next worker send it again
- **AND** keep the full hold of a finding pass request against the finding Budget

#### Scenario: A closed request is billed late

- **WHEN** the bill of a closed request arrives after the next worker has started
- **THEN** replace its kept hold with the cost exactly once

#### Scenario: A stopped check is not taken from the next attempt's limit

- **GIVEN** a check attempt that ran out of time with eight requests open
- **WHEN** the next attempt closes them
- **THEN** its limit SHALL be what the finished checks left, and the owner SHALL be charged once for each check

#### Scenario: An earlier attempt still gets the answer of a check that was sent again

- **GIVEN** a worker that lost its connection to the scheduler, so the next attempt closed its open check and sent it
  again
- **WHEN** both answers arrive
- **THEN** keep the first one, record both bills and charge the owner for the repeat alone

#### Scenario: A new Inspection continues one with open requests

- **GIVEN** an interrupted Inspection that left a request of every role open
- **WHEN** a new Inspection continues it
- **THEN** close its repeatable requests without a charge, keep their holds and send the new Inspection's first request
- **AND** leave its requests after the report, such as the one for the podcast script, as they are

### Requirement: The authorized hold matches the finding ceiling

The initial hold SHALL target the quote-based finder ceiling plus finishing work once. Protect the existing minimum
start balance, incremental cap, free and paid gates and customer and platform split. The combined reservation cannot
exceed available authorized funds. A retry, restart, resume or renewal of the same Inspection SHALL never raise the
authorized ceiling or debit a completed step again. A new start that a person confirmed SHALL have a ceiling of its own,
even if it continues an interrupted Inspection.

#### Scenario: A retry inherits spend

- **WHEN** a new Inspection with a $30 finding Budget continues one that spent $23, and completes a $4 turn
- **THEN** charge only $4 to the new Inspection and leave at most $26 for finding work
- **AND** keep the $23 as a record, and count each verdict that it paid for as done

#### Scenario: The same Inspection starts again

- **WHEN** the worker of a continued Inspection restarts, right after it took over the earlier work or later
- **THEN** keep its ceiling and what it has spent so far

#### Scenario: The checks of a continued Inspection keep their reservation

- **WHEN** a new Inspection with $30 reserved continues one that spent $30
- **THEN** leave $15 to its checks after the recording's $15

#### Scenario: Outstanding provider cost

- **WHEN** a turn’s maximum possible charge plus settled and unresolved work could exceed the pass Budget
- **THEN** do not dispatch it and retain pending liabilities under their original identities
- **AND** publish partial with a Budget stop when no further authorized work fits, preserving the protected report and
  recording allowance

#### Scenario: Separate payers

- **WHEN** the owner uses a connected model and the platform funds recording
- **THEN** reserve each portion once under its own limit and retain the same combined ceiling
- **AND** reject an unfunded start and release unmatched holds
