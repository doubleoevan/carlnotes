# Spec Delta

## MODIFIED Requirements

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible
progress only within the same Topic, repository, kind, commit and selection, and under the same versions of the scopes,
the file rules and the source reader. Another version of a scanner SHALL keep the progress, because the new Inspection
runs the scanners again. Validate predecessor identity, access and the kind of payer, the platform or an own key.
Another person may have paid for the predecessor, but no Inspection SHALL go on with one from before a takeover. Record
once what the earlier Inspections spent. Count and charge only the new steps, under the new Inspection's own limits. A
full read SHALL be continued on its own commit for seven days after its start, even if the branch has a newer commit, if
it failed, if its report has a gap for an error or a provider outage, or if the only gap is `recheck`, for missed checks
of its findings. A report whose read became the baseline is not continued: the next Inspection reads the newest commit
and makes the missed checks. A start that ended before its first saved step SHALL NOT hide the read before it. The new
Inspection SHALL make each second check that has no saved answer and SHALL use a saved answer to the same request again
without a charge. Its report SHALL have the gap for missing fix guidance only if one of these checks still gives none.

#### Scenario: Full with a pre-change checkpoint

- **WHEN** Full follows a failed Performance read at `215ebd3` and the old checkpoint names that Inspection and matches
  Topic, kind, commit and module paths
- **THEN** resume its messages and verified findings without requiring new metadata or recharging completed work
- **AND** reject any mismatch even for the same repository

#### Scenario: Same selection

- **WHEN** an owner retries at the same commit after an error with completed and unfinished subjects
- **THEN** load this predecessor’s private Postgres findings and compatible checkpoint, reconcile paid steps and retry
  only unfinished work

#### Scenario: Another person goes on with it

- **GIVEN** an interrupted full read with 30 saved steps that the owner paid for
- **WHEN** a teammate starts a full Inspection on the platform's models
- **THEN** go on after step 30, and charge the teammate only for the new steps

#### Scenario: A release raises the version of a scanner

- **GIVEN** a Code Quality read that an error ended between its verdicts, and a release that changes only the Cleanup
  scanner
- **WHEN** the owner starts a full read within seven days
- **THEN** continue it on its commit and run the scanners again
- **AND** judge only the leads that are new or have other evidence

#### Scenario: A release changes which files are read or how they are parsed

- **WHEN** the scopes, the file rules or the source reader of the interrupted read had another version
- **THEN** read the newest commit without the saved progress

#### Scenario: No checkpoint survives the rerun

- **WHEN** an owner retries eligible failed work with stored findings and no checkpoint
- **THEN** include those findings once and skip completed steps without adding their cost to the new row

#### Scenario: A different Topic or selection

- **WHEN** a matching repository is inspected in another Topic, the kind, the model or the selection changes, or the
  owner's own key pays in place of the platform or the other way round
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
