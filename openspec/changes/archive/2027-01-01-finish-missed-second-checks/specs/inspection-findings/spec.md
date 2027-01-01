# Spec Delta

## MODIFIED Requirements

### Requirement: An Inspection Finding marked fixed during an Inspection is judged by the next Inspection

An Inspection Finding whose latest `markedFixed` event is later than the Inspection's start SHALL stay
`fixedUnverified` through that Inspection's comparison, whether or not the pass reported it and whatever its recheck
returned. It SHALL be in none of that Inspection's counts, and the next Inspection SHALL confirm or reopen it. For an
Inspection that continues others the start of the first one SHALL count, because that one pinned the commit.

#### Scenario: A member marks a finding fixed while the pass reads the code

- **GIVEN** an Inspection that started at 10:00 and pinned its commit
- **WHEN** a member marks an `open` finding fixed at 10:20 and the pass then reports the finding
- **THEN** the comparison SHALL leave the finding `fixedUnverified`
- **AND** it SHALL be in none of the Inspection's counts

#### Scenario: The next Inspection judges it

- **GIVEN** a finding that was marked fixed during the last Inspection and stayed `fixedUnverified`
- **WHEN** the next Inspection does not report it and its recheck returns absent
- **THEN** its status SHALL be `fixed`

#### Scenario: A finding marked fixed before the Inspection started

- **GIVEN** a finding that a member marked fixed a day before the Inspection started
- **WHEN** the Inspection reports it again
- **THEN** its status SHALL be `reopened`, as any finding marked fixed that is still present

#### Scenario: A member marks a finding fixed before a read goes on

- **GIVEN** an Inspection that pinned `abc1234` at 10:00, and a finding that a member marked fixed at 12:00
- **WHEN** the owner starts an Inspection at 14:00 that continues the first one on `abc1234` and has the finding in its
  report
- **THEN** the finding SHALL stay `fixedUnverified` and SHALL be in none of the counts

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible
progress only within the same Topic, repository, kind, commit, selection and policy. Validate predecessor identity,
access and payer. Record once what the earlier Inspections spent. Count and charge only the new steps, under the new
Inspection's own limits. A full read SHALL be continued on its own commit for seven days after its start, even if the
branch has a newer commit, if it failed, if its report has a gap for an error or a provider outage, or if the only gap
is `recheck`, for missed checks of its findings. A report whose read became the baseline is not continued: the next
Inspection reads the newest commit and makes the missed checks. A start that ended before its first saved step SHALL NOT
hide the read before it. The new Inspection SHALL make each second check that has no saved answer and SHALL use a saved
answer to the same request again without a charge. Its report SHALL have the gap for missing fix guidance only if one
of these checks still gives none.

#### Scenario: Full with a pre-change checkpoint

- **WHEN** Full follows a failed Performance read at `215ebd3` and the old checkpoint names that Inspection and matches
  Topic, kind, commit and module paths
- **THEN** resume its messages and verified findings without requiring new metadata or recharging completed work
- **AND** reject any mismatch even for the same repository

#### Scenario: Same selection

- **WHEN** an owner retries at the same commit after an error with completed and unfinished subjects
- **THEN** load this predecessor’s private Postgres findings and compatible checkpoint, reconcile paid steps and retry
  only unfinished work

#### Scenario: No checkpoint survives the rerun

- **WHEN** an owner retries eligible failed work with stored findings and no checkpoint
- **THEN** include those findings once and skip completed steps without adding their cost to the new row

#### Scenario: A different Topic or selection

- **WHEN** a matching repository is inspected in another Topic, or kind, model, payer or selection changes
- **THEN** start independently without using earlier messages, findings or charges

#### Scenario: Ineligible endings

- **WHEN** the predecessor completed the selected read and its checks, stopped at Budget or was stopped by hand
- **THEN** do not resume that predecessor on a new Inspection

#### Scenario: A checkpoint lacks an Inspection ID

- **WHEN** a new Inspection encounters a nameless or unrelated checkpoint
- **THEN** treat it as absent and never import its contents

#### Scenario: A chain of retries

- **WHEN** two eligible retries follow a 2300-cent pass and the first adds 400 cents
- **THEN** the second starts with nothing spent under its own limits, and records the 2700 cents of both

#### Scenario: A continued Inspection reaches its own limit

- **GIVEN** an Inspection that continues one that spent $469, with a finding limit of $136
- **WHEN** it has spent its own $136 with work left
- **THEN** publish what is there with the gap for the Budget, and let the next start read the newest commit

#### Scenario: The branch moved on after the interruption

- **GIVEN** a full read that ended with an error after 2,046 saved steps, and a branch with ten newer commits
- **WHEN** the owner starts a full read within seven days
- **THEN** continue on the interrupted read's commit, keep its verdicts and issues, and ask only what is still open

#### Scenario: The branch moved on after another ending

- **WHEN** the read before finished with all its checks, was stopped, reached its Budget, was incremental, became the
  baseline, has a gap for something else and none for an error or an outage, or started more than seven days ago
- **THEN** read the newest commit

#### Scenario: A failed start comes in between

- **GIVEN** an interrupted full read with saved steps, and a later start that failed or was stopped before it saved its
  first step
- **WHEN** the owner starts a full read again
- **THEN** continue the interrupted read

#### Scenario: The interrupted read has a request that cannot be closed

- **WHEN** a request on the owner's own key is still open, or the last lost response that an Inspection allows
- **THEN** read the newest commit, because such a request blocks every later one of its chain

#### Scenario: An outage after the read was finished

- **GIVEN** a full read that finished every area and became the baseline, and a provider outage during its checks
- **WHEN** the owner starts a full read after newer commits
- **THEN** read the newest commit instead of the interrupted one

#### Scenario: A finished read misses only checks of its findings and stored no baseline

- **GIVEN** a full read that judged all 1,658 leads and stored no baseline, a report whose only gap is `recheck` with 94
  second checks missing, and a branch with newer commits
- **WHEN** the owner starts a full read within seven days
- **THEN** continue on its commit, judge no lead again, make the 94 second checks and store the read as the baseline
- **AND** leave each area without files ungraded, as the report before did

#### Scenario: A second check got no answer

- **GIVEN** an interrupted Inspection that got no answer for one of its second checks
- **WHEN** the next Inspection continues it and that check gives fix guidance
- **THEN** its report SHALL have no gap for missing fix guidance

#### Scenario: A second check was answered without fix guidance

- **GIVEN** an interrupted Inspection with one second check that was answered without fix guidance and four that got no
  answer
- **WHEN** the next Inspection continues it
- **THEN** send and charge only those four, and report the gap for missing fix guidance
