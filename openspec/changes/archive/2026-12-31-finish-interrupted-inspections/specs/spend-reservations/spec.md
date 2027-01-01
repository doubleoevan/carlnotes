# Spec Delta

## MODIFIED Requirements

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
