# Spec Delta

## MODIFIED Requirements

### Requirement: Incremental accuracy checks cover all outstanding work

Every incremental read SHALL recheck open, reopened and fixed-unverified findings, including unchanged modules. Scheduled accuracy and recheck calls SHALL use provider batches when available within the deadline and policy. Synchronous fallback SHALL preserve the chosen account and effort.

#### Scenario: Partial batch

- **WHEN** some items completed and others were never processed
- **THEN** deduplicate completed items and retry only confirmed unprocessed work

#### Scenario: Unavailable batch

- **WHEN** the selected customer or platform route lacks batch support or the read cannot wait
- **THEN** make normal calls using that same payer

#### Scenario: Incomplete evidence

- **WHEN** a limit prevents an essential judgment
- **THEN** leave status unchanged and report missing coverage
- **AND** make the judgment in the next Inspection, even if a finished read became the baseline

#### Scenario: Only the caller of an issue changed

- **GIVEN** an issue whose caller changed, and an Inspection whose recheck of the issue got no usable answer
- **WHEN** the next Inspection finds the issue's file, its evidence and the caller unchanged since that read
- **THEN** it SHALL still recheck the issue with a model call that shows the caller

### Requirement: Independent checks preserve confirmed inspection findings

An inspection SHALL keep verified work after an isolated request failure, an incomplete confirmation or a skipped
recheck. A finished read SHALL become the baseline even if one of these checks is missing, as `inspection-read-planning`
rules. A cancelled attempt, failed storage or provider outage with no spend, usable work or verified reports SHALL NOT
produce a clean report. Any paid work SHALL yield a report even when no issue was confirmed.

#### Scenario: One recheck fails

- **WHEN** the provider returns a server error for one recheck after retries
- **THEN** preserve the issue's status, evaluate the next issue and record a partial read

#### Scenario: Invalid guidance

- **WHEN** one new report lacks a usable confirmation and another receives valid fix guidance
- **THEN** publish only the confirmed report and count both paid responses against the budget

#### Scenario: Preliminary checks fail

- **WHEN** preliminary hints cannot be produced from the approved selection
- **THEN** continue the model read on that selection and mark the read partial

#### Scenario: Optional context is missing

- **WHEN** the homepage or README is unavailable
- **THEN** retain the other permitted context sources under the existing URL rules

### Requirement: The architecture read comes before the rechecks and a recheck not made waits for the next Inspection

The Inspection SHALL read the architecture first, then recheck stored findings, and then make the second checks of new
and stored findings in one queue. The rechecks SHALL take `fixedUnverified` findings before all others, critical ones
included. Otherwise both steps SHALL take critical findings first, then the ones that an earlier Inspection left without
a second check, then high, medium and low severity. The rechecks SHALL give the findings that the baseline's Inspection
left unverified the same place as the ones without a second check. The queue SHALL take a new finding before a stored
one of the same place, and the stored finding of a rejected report right after that report. The queue SHALL place a
rechecked finding by the severity that its recheck found. The rechecks SHALL leave half of the remaining limit to the
second checks for Security, and for every other kind if one of the findings to check is critical. At the limit the
Inspection SHALL stop making these calls without failing or reporting an error, and the later steps SHALL go on. Keep
each deferred finding's status and retry it in the next Inspection. The results of the baseline's Inspection SHALL say
which findings it deferred. Confirmed removals can become `fixed` without a call, even at the limit. A possible move
alone does not prove removal.

#### Scenario: The architecture read comes first

- **WHEN** an Inspection's finding pass ends with 6 stored findings that it did not report
- **THEN** the architecture read's call SHALL be made before the first recheck call

#### Scenario: Findings marked fixed are rechecked first

- **GIVEN** 8 stored `open` findings and 2 `fixedUnverified` findings that the pass did not report
- **WHEN** the rechecks start
- **THEN** the 2 `fixedUnverified` findings SHALL be rechecked before any of the 8 `open` ones

#### Scenario: The limit is reached with open findings not yet rechecked

- **GIVEN** 40 stored `open` findings that the pass did not report
- **WHEN** the limit is reached after the recheck of the 25th
- **THEN** no further recheck call SHALL be made and the Inspection SHALL NOT fail for that reason
- **AND** the other 15 SHALL stay `open` and count as still open
- **AND** the next Inspection SHALL recheck each of them that it does not report

#### Scenario: The limit is reached before a finding marked fixed is rechecked

- **WHEN** the limit is reached before the recheck of a `fixedUnverified` finding that the pass did not report
- **THEN** the finding SHALL stay `fixedUnverified` and be in none of the Inspection's counts
- **AND** the next Inspection SHALL recheck it before any `open` finding

#### Scenario: A file that is gone needs no call

- **GIVEN** an Inspection whose architecture read and rechecks have reached their limit
- **WHEN** a stored `open` finding that was not yet rechecked names a file the commit's tree listing does not hold
- **THEN** its status SHALL be `fixed`

#### Scenario: An earlier Inspection left findings unchecked

- **GIVEN** a stored `open` finding of low severity without a second check, in a file that did not change
- **WHEN** the next Inspection makes its checks
- **THEN** only `fixedUnverified`, critical and other unchecked findings SHALL be rechecked before it
- **AND** only critical and other unchecked findings SHALL get their second check before it

#### Scenario: A stored critical finding waits beside many new ones

- **GIVEN** a stored critical finding whose cited code changed, and 60 new findings of high severity
- **WHEN** the limit pays for fewer second checks than there are findings
- **THEN** the stored critical finding SHALL get its second check before every new one

#### Scenario: A new critical finding waits beside many stored ones

- **GIVEN** a limit with 1,200 cents left, 400 stored findings to recheck and one new critical finding
- **WHEN** the rechecks start
- **THEN** they SHALL spend at most 600 cents, and the critical finding SHALL get its second check

#### Scenario: The highest price of a check no longer fits

- **WHEN** the highest price of a check is more than the limit has left
- **THEN** the check SHALL not be sent, its finding SHALL stay as it was and the report SHALL be partial
- **AND** the next Inspection SHALL make the check

#### Scenario: A second check rejects the report of a stored finding

- **GIVEN** a rechecked critical finding that a shared read reported again, and 20 new findings of high severity
- **WHEN** the second check rejects that report
- **THEN** the stored finding SHALL get its own second check next, before the new ones that still wait

#### Scenario: A small limit reaches every finding after a few Inspections

- **GIVEN** 40 stored findings of high severity to recheck and a limit that pays for half of them
- **WHEN** two Inspections in a row make their rechecks
- **THEN** the second one SHALL start with the findings that the first one left unverified

### Requirement: Verification preserves the evidence for shared workers

Performance SHALL check a selected dispatch with a known duration and shared capacity against its registration, caller and deployment controls. An incremental recheck SHALL consider a selected static dispatch with no open issue. The static observation alone SHALL NOT create a finding.

#### Scenario: A watch changes beside an unchanged shared worker

- **WHEN** an incremental selection includes a neighboring dispatch which the previous read missed
- **THEN** verify its full pinned evidence, keep the original selection and require confirmation before reporting
- **AND** never repeat a saved decision or convert an isolated queue into a shared one

#### Scenario: An Inspection had no allowance for its dispatches

- **GIVEN** a finished incremental read that neither reported nor rejected one of its selected dispatches
- **WHEN** the next Inspection selects other files
- **THEN** it SHALL add that dispatch's file to its own selection and verify the dispatch

### Requirement: Rechecks follow the current control path

A recheck of either new subject SHALL consider the current primary lines, supporting sites and new or changed controls, even when the primary lines match. Only complete evidence can establish presence or absence. Retain the existing fingerprint and lifecycle rules. A present result SHALL refresh severity and hot path. Incomplete evidence SHALL preserve status and record incomplete coverage.

#### Scenario: A previously missing guard now covers the same code

- **WHEN** a helper now enforces a budget or a worker now deploys separately and the recheck establishes the old mechanism is absent
- **THEN** mark the original Inspection Finding fixed without requiring an edit at the primary line
- **AND** retire stale fix guidance

#### Scenario: A marked fix fails to cover the path

- **WHEN** an Inspection Finding marked fixed still has the same verified mechanism through another active configuration
- **THEN** reopen it under the existing fingerprint and apply the current severity and hot path once

#### Scenario: The control cannot be checked

- **WHEN** a required file is outside the snapshot, a bounded read truncates essential evidence or confirmation fails
- **THEN** neither silently fix nor reopen the Inspection Finding
- **AND** recheck it in the next Inspection
