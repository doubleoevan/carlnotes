# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: A Performance inspection's architecture read and recheck calls have their own limit, at most 1,000 cents`
- TO: `### Requirement: The architecture read and the checks share a limit that grows with the findings`

## MODIFIED Requirements

### Requirement: The architecture read and the checks share a limit that grows with the findings

The architecture read, the rechecks of stored findings and the second checks SHALL share one limit, separate from the
finding pass. The limit SHALL be 1,500 cents and 15 more for each finding to check, the new ones and the stored ones
that the pass did not report. Tech Stack SHALL add nothing for a finding. The limit SHALL never exceed what the
reservation has left above the recording's 1,500 cents. The architecture read SHALL use at most a third of the 1,500
cents, however many findings there are. A step that starts later or again SHALL raise a saved limit to this amount and
SHALL lower it only if the reservation has less left. The Inspection SHALL make these calls even if the finding pass
spent its whole Budget.

#### Scenario: The pass spent its whole limit

- **GIVEN** a finding pass that stopped at 50,000 cents
- **WHEN** the Inspection makes its architecture read and rechecks 4 stored findings the pass did not report
- **THEN** those calls SHALL be made
- **AND** their cost SHALL count against their own limit and not against the pass's 50,000 cents

#### Scenario: A smaller reservation lowers the limit

- **GIVEN** an Inspection that reserved 11,500 cents at its start and whose finding pass stopped at 9,600 cents, its
  last step past its Budget
- **WHEN** the Inspection makes its architecture read and its rechecks
- **THEN** their limit SHALL be 400 cents, so 1,500 cents stay for the podcast episode and the topic video

#### Scenario: A pass that cost less leaves the whole 1,000 cents

- **GIVEN** an Inspection that reserved 11,500 cents at its start and whose finding pass cost 9,000 cents
- **WHEN** the Inspection makes its architecture read and its rechecks
- **THEN** their limit SHALL be 1,000 cents

#### Scenario: The calls are part of the Inspection's cost

- **WHEN** a finding pass costs 9,800 cents and the architecture read and the rechecks cost 500 cents
- **THEN** the Inspection's cost SHALL include both

#### Scenario: A full read reports 300 findings

- **GIVEN** an Inspection that reserved 100,000 cents and whose finding pass reported 300 findings
- **WHEN** the pass ends
- **THEN** the limit SHALL be 6,000 cents and each of the 300 findings SHALL get its second check
- **AND** the report SHALL name no gap for its checks

#### Scenario: The reservation ends before the findings do

- **GIVEN** an Inspection with 300 findings to check, whose reservation has 1,000 cents left above the recording's
- **WHEN** its checks reach that limit
- **THEN** the findings without a second check SHALL stay in the report, and the report SHALL be partial
- **AND** no critical finding SHALL be among them while a less severe one got its check

#### Scenario: An Inspection saved the limit of 1,500 cents before this rule

- **GIVEN** a running Inspection whose checkpoint holds the limit of 1,500 cents, with 255 findings to check
- **WHEN** its finding step ends, starts again or is followed by its recheck step
- **THEN** the limit SHALL be 5,325 cents if the reservation has them left

#### Scenario: A stopped recheck step starts again

- **GIVEN** a recheck step that stopped after 49 of 120 second checks
- **WHEN** it starts again
- **THEN** the limit SHALL stay the same and none of the 49 checks SHALL be made or charged again

### Requirement: The architecture read comes before the rechecks and a recheck not made waits for the next Inspection

The Inspection SHALL read the architecture first, then recheck stored findings, and then make the second checks of new
and stored findings in one queue. Both steps SHALL take critical findings first, then the ones that an earlier
Inspection left without a second check, then high, medium and low severity. The rechecks SHALL take `fixedUnverified`
findings before all others, and the queue a new finding before a stored one of the same place. The queue SHALL place a
rechecked finding by the severity that its recheck found. The rechecks SHALL leave half of the remaining limit to the
second checks for Security, and for every other kind if one of the findings to check is critical. At the limit the
Inspection SHALL stop making these calls without failing or reporting an error, and the later steps SHALL go on. Keep
each deferred finding's status and retry it in the next Inspection. Incremental reads must checkpoint deferred judgments
before advancing the baseline. Confirmed removals can become `fixed` without a call, even at the limit. A possible move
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

- **GIVEN** a limit with 120 cents left, 40 stored findings to recheck and one new critical finding
- **WHEN** the rechecks start
- **THEN** they SHALL spend at most 60 cents, and the critical finding SHALL get its second check

#### Scenario: The highest price of a check no longer fits

- **WHEN** the highest price of a check is more than the limit has left
- **THEN** the check SHALL not be sent, its finding SHALL stay as it was and the report SHALL be partial
- **AND** the next Inspection SHALL make the check

## ADDED Requirements

### Requirement: Every untitled finding gets its turn for a title

The title step SHALL give each untitled finding of the Topic to the model once, oldest first, in batches of at most 100.
It SHALL save the titles of a batch before it asks for the next one, and SHALL stop after a batch that titles nothing. A
stopped read SHALL title its reports in the same way. A finding whose title fails its checks SHALL stay untitled until
the next Inspection.

#### Scenario: A full read leaves 250 findings untitled

- **WHEN** the title step starts and the title of one finding in the first batch fails its checks
- **THEN** three calls SHALL ask for 100, 100 and 50 titles, and 249 findings SHALL be titled

#### Scenario: A batch titles nothing

- **WHEN** no title of the second batch passes its checks
- **THEN** the step SHALL end without a third call and keep the titles of the first batch

#### Scenario: The step fails after its first batch

- **WHEN** the second call fails and the step starts again
- **THEN** the first 100 findings SHALL keep their titles, and the calls SHALL start with the next one
