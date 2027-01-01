# Spec Delta

## MODIFIED Requirements

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible
progress only within the same Topic, repository, kind, commit, selection and policy. Validate predecessor identity,
access and payer. Record once what the earlier Inspections spent. Count and charge only the new steps, under the new
Inspection's own limits. A full read that failed, or whose report has a gap for an error or a provider outage, SHALL be
continued on its own commit for seven days after its start, even if the branch has a newer commit. A start that ended
before its first saved step SHALL NOT hide the read before it.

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

- **WHEN** the predecessor completed the selected read, stopped at Budget or was stopped by hand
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

- **WHEN** the read before finished, was stopped, reached its Budget, was incremental, has only gaps of single checks or
  started more than seven days ago
- **THEN** read the newest commit

#### Scenario: A failed start comes in between

- **GIVEN** an interrupted full read with saved steps, and a later start that failed or was stopped before it saved its
  first step
- **WHEN** the owner starts a full read again
- **THEN** continue the interrupted read

#### Scenario: The interrupted read has a request that cannot be closed

- **WHEN** a request on the owner's own key is still open, or the last lost response that an Inspection allows
- **THEN** read the newest commit, because such a request blocks every later one of its chain

### Requirement: The checkpoint object is keyed by the Topic, the commit SHA, and the module paths

Scope each checkpoint to the Topic, kind, commit and normalized module selection with its file policy. A compatible
scheduled retry SHALL reuse prior progress in that Topic only. Skip completed work. Reject a changed selection or
unproven provenance.

#### Scenario: The next day's retry at the same commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44 and 2300 cents spent
- **WHEN** its Topic is scheduled again a day later and the Inspection pins the same commit SHA with the same module
  paths
- **THEN** the pass SHALL resume at step 44 with nothing spent, and the new row SHALL record the 2300 cents

#### Scenario: A retry at a newer commit

- **GIVEN** a scheduled Inspection that failed with its checkpoint object at step 44
- **WHEN** its Topic is scheduled again a day later and the Inspection pins another commit SHA
- **THEN** the pass SHALL start at its first step under a new checkpoint key

#### Scenario: Two owners inspect one repository at one commit

- **GIVEN** two owners' inspection Topics on one repository, the first with a checkpoint object at step 30 of commit
  `abc1234`
- **WHEN** the second Topic's Inspection pins `abc1234` with the same module paths
- **THEN** its pass SHALL start at its first step under its own Topic's key
- **AND** it SHALL read none of the first Topic's messages

#### Scenario: The activity is tried again after the pass ended

- **GIVEN** a finding pass that its checkpoint object marks complete
- **WHEN** the activity is tried again
- **THEN** the finder SHALL make no model call
- **AND** the verified reports SHALL include saved reports and newer committed results
