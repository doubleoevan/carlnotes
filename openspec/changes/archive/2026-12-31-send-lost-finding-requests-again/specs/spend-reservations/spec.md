## MODIFIED Requirements

### Requirement: A charge adjusts the Inspection reservation once

Each charged step SHALL durably record its spend before enqueuing a save. Replace the hold at each paid step and stage with the unspent authorized amount. Separate any unresolved provider liability from the unused reservation before publication. Retain only that liability and the applicable funded allowance for pending media. Never bill carried progress twice.
A finding pass request that a stopped worker left open SHALL keep its hold against the finding Budget and SHALL NOT
block the next worker. A finding pass request of the platform whose response was lost SHALL keep its hold the same way
and be sent again. The owner SHALL NOT be charged for the lost one.

#### Scenario: A charge precedes an upload

- **WHEN** an Inspection with 11,500 cents reserved and 900 spent completes a 60-cent step
- **THEN** record 960 cents and hold 10,540 even when the upload is coalesced or fails

#### Scenario: A charge acknowledgement is lost

- **WHEN** a retry encounters an existing step receipt
- **THEN** restore its result, reconcile the hold and apply no second debit

#### Scenario: The provider response is lost

- **WHEN** a finding pass request of the platform loses its response while its worker runs: its connection closes, the
  gateway answers 500, 502 or 504, the response breaks off, or it names no usage
- **THEN** close the request without a charge, keep its full hold until its bill is known and send it again
- **AND** count it as a provider failure of its file, so the third in a row pauses the Inspection as an outage does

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

- **WHEN** a request on a customer's own key or a request outside the finding pass has an unknown outcome after earlier
  findings committed
- **THEN** stop dispatch, preserve the disputed amount and publish the earlier findings as partial
- **AND** settle the original request once without repeating it, publishing again or sending another email

#### Scenario: The first response is lost

- **WHEN** the first dispatch has no confirmed outcome, is not sent again and no other work can be reported
- **THEN** block further spend and wait for settlement only until the reaper deadline. If still unknown then, publish partial with the recorded spend
- **AND** allow failure before that deadline only with confirmed zero spend and nothing to show

#### Scenario: A stage advances

- **WHEN** 9,100 cents of 11,500 are spent before comparing
- **THEN** the remaining hold is 2,400 cents before media settlement

#### Scenario: Media starts or waits

- **WHEN** a funded recording starts, waits for speech or proceeds to rendering
- **THEN** retain its existing media allowance exactly once within the approved amount

#### Scenario: A stopped worker leaves a request open

- **WHEN** a worker is stopped before a finding pass request of the platform is answered
- **THEN** keep the full hold against the finding Budget, close the request without a charge and let the next worker send it again

#### Scenario: A closed request is billed late

- **WHEN** the bill of a closed request arrives after the next worker has started
- **THEN** replace its kept hold with the cost exactly once
