# Spec Delta

## MODIFIED Requirements

### Requirement: The rechecks are made by their own activity before the comparison and each result is stored

Recheck after finding and before comparison in a separate activity on the inspections queue. Persist each judgment and spend independently of cache uploads. A retry SHALL skip completed judgments. Retry transient failures, keep the pass reports on failure, continue remaining checks and record missed rechecks.
The activity SHALL make the rechecks and then the second checks, at most eight at once. Each SHALL hold its highest
price in the limit before it is sent. An attempt that ran out of time, was stopped or lost a response SHALL NOT keep
the next one from making the checks that remain.

#### Scenario: The rechecks come before the comparison

- **WHEN** an Inspection's finding activity ends with 6 stored findings that the pass did not report
- **THEN** `recheckInspectionFindings` SHALL end before the comparison starts
- **AND** the Inspection's stage SHALL be `comparing` while it makes its calls

#### Scenario: A retry skips the stored results

- **GIVEN** a recheck activity that stored the results of 9 of 14 findings with 120 cents of its Budget spent and was
  then stopped
- **WHEN** the activity is tried again
- **THEN** it SHALL make a call for each of the other 5 alone
- **AND** its Budget SHALL start at 120 cents spent

#### Scenario: No row lock is held across a recheck call

- **WHEN** `recheckInspectionFindings` makes a model call
- **THEN** the comparison's transaction SHALL NOT be open and the Topic's row lock SHALL NOT be held

#### Scenario: An entire recheck activity fails

- **WHEN** no recheck can finish after retries
- **THEN** retain every verified report, mark unrechecked issues and preserve prior statuses

#### Scenario: The second checks run out of time

- **GIVEN** 20 findings to check and an attempt whose time ends with 4 of them checked and 8 requests open
- **WHEN** the activity is tried again
- **THEN** it SHALL keep the 4 results and make the second checks of the other 16
- **AND** the report SHALL name no gap for its checks

#### Scenario: An attempt gets its answers after its time ended

- **GIVEN** an attempt past its time whose open requests are answered while the next attempt runs
- **WHEN** the answers arrive
- **THEN** it SHALL save none of them and send no other request

### Requirement: The comparison is written once

A successful comparison SHALL apply the pass's reports and the stored recheck results in one transaction under the Topic's row
lock, taken `for no key update`. It SHALL read each stored status again under the lock before it applies them. It SHALL
write its rows and its Inspection Finding Events and set `inspections.findings_written_at` in that transaction, the new
findings in batches of 500. A retry that finds the mark set SHALL write nothing.

#### Scenario: The activity is tried again after its write

- **GIVEN** an Inspection whose comparison committed and whose activity then failed
- **WHEN** the activity is tried again
- **THEN** it SHALL insert no row, change no status, and write no event

#### Scenario: A failure before the commit

- **WHEN** the comparison fails before its transaction commits
- **THEN** no row, no status, and no event of that comparison SHALL be stored
- **AND** `inspections.findings_written_at` SHALL stay unset, so the retry writes the whole comparison

#### Scenario: The comparison makes no model call

- **WHEN** the comparison's transaction is open
- **THEN** it SHALL apply the recheck results that `recheckInspectionFindings` stored
- **AND** it SHALL make no model call

#### Scenario: A report has more new findings than one statement holds

- **WHEN** a read reports 3,200 new findings
- **THEN** the comparison SHALL store every one of them, and the report card SHALL count them all

### Requirement: The architecture read comes before the rechecks and a recheck not made waits for the next Inspection

The Inspection SHALL read the architecture first, then recheck stored findings, and then make the second checks of new
and stored findings in one queue. The rechecks SHALL take `fixedUnverified` findings before all others, critical ones
included. Otherwise both steps SHALL take critical findings first, then the ones that an earlier Inspection left without
a second check, then high, medium and low severity. The queue SHALL take a new finding before a stored one of the same
place, and the stored finding of a rejected report right after that report. The queue SHALL place a rechecked finding by
the severity that its recheck found. The rechecks SHALL leave half of the remaining limit to the second checks for
Security, and for every other kind if one of the findings to check is critical. At the limit the Inspection SHALL stop
making these calls without failing or reporting an error, and the later steps SHALL go on. Keep each deferred finding's
status and retry it in the next Inspection. Incremental reads must checkpoint deferred judgments before advancing the
baseline. Confirmed removals can become `fixed` without a call, even at the limit. A possible move alone does not prove
removal.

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
