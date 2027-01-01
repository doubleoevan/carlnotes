# Spec Delta

## ADDED Requirements

### Requirement: A recheck calls the model only if the issue's evidence changed

After a finished read, the recheck of a stored issue SHALL call the model only if its file changed, a direct neighbor
changed or is gone, an import of its file now finds another file, its evidence digest differs, it has no second check, a
person marked it as fixed, or the last Inspection left it unverified. Any other issue SHALL keep its stored result. The
request SHALL call a file changed only if its content changed since that read.

#### Scenario: A changed README

- **GIVEN** an open issue whose evidence includes neither `README.md` nor the lockfile
- **WHEN** a commit changes only these two files in the root
- **THEN** keep the stored result without a model call

#### Scenario: A changed caller

- **GIVEN** an open Security or Performance issue in `orders.ts`, which `api.ts` and `jobs.ts` import
- **WHEN** a commit changes `api.ts`
- **THEN** recheck the issue with the lines of `api.ts` as a changed file, and don't show `jobs.ts`

#### Scenario: A deleted caller

- **WHEN** a commit deletes a file that called the code of an open issue
- **THEN** recheck the issue

#### Scenario: A changed file two edges away

- **GIVEN** an open issue whose evidence doesn't include `page.ts`, which imports a caller of the issue's file
- **WHEN** a commit changes only `page.ts`
- **THEN** keep the stored result without a model call

#### Scenario: An issue that the last Inspection left unverified

- **GIVEN** a Security or Performance issue whose recheck was due and got no answer
- **WHEN** the next Inspection rechecks it
- **THEN** show the files that changed now first, then its other callers, then its other imports, four at most
- **AND** say of each file that did not change now that it may have changed

## MODIFIED Requirements

### Requirement: An incremental Security read reaches the controls on a changed path

An ordinary incremental Security read SHALL also select the files that its selected files import, within the allowance
the planner's neighbors use, and SHALL run a full read if they don't fit. A shared one SHALL ask the leads of each
direct neighbor again, whose request shows its route and its controls. A Security recheck on an incremental read SHALL
include up to four changed files that import the finding's file or that it imports.

#### Scenario: A changed helper behind a route

- **WHEN** an incremental change edits only a helper that a handler calls and a route file applies middleware to that
  handler
- **THEN** an ordinary read selects the helper, the handler, the route file and the middleware file
- **AND** a shared read asks the handler's leads again beside the lines of the route file

#### Scenario: A finding in an unchanged area

- **WHEN** neither a Security finding's file nor a direct caller or import of it changed since the last finished read
- **THEN** keep the finding's stored result with no model call

### Requirement: Owner retries can resume compatible interrupted work

An owner retry, including Full in the Inspect dialog, after failure or error-partial publication SHALL reuse compatible
progress only within the same Topic, repository, kind, commit, selection and policy. Validate predecessor identity,
access and payer. Record once what the earlier Inspections spent. Count and charge only the new steps, under the new
Inspection's own limits. A full read that failed, or whose report has a gap for an error or a provider outage, SHALL be
continued on its own commit for seven days after its start, even if the branch has a newer commit. A report whose read
became the baseline is not continued: the next Inspection reads the newest commit and makes the missed checks. A start
that ended before its first saved step SHALL NOT hide the read before it.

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

#### Scenario: An outage after the read was finished

- **GIVEN** a full read that finished every area, and a provider outage during its checks
- **WHEN** the owner starts a full read after newer commits
- **THEN** read the newest commit instead of the interrupted one

### Requirement: The stored verdicts share one list of their files

Every verdict on a lead SHALL keep the content hash of each file that it depends on, so that the next Inspection can
tell if it still holds. For a guide that the judge was shown in part, that is the hash of its first lines. For a file
that the request only named, it is the hash of no line. The saved position of a pass, its copy in object storage and the
evidence of a finished read SHALL store each of these files once for all verdicts. A restored verdict SHALL be equal to
the saved one.

#### Scenario: A Code Quality pass with many guides

- **GIVEN** 5,565 verdicts of which many depend on the same guides
- **WHEN** the pass saves its position
- **THEN** store each guide once for every content that a verdict depends on
- **AND** a worker that restores the position SHALL find the same files on every verdict

#### Scenario: A pass that started before the deploy

- **GIVEN** a stored position in which each verdict has its own files
- **WHEN** the new release goes on from it
- **THEN** keep every verdict with its files, ask none of their leads again and pay for none of them again
- **AND** the next save SHALL store each of the files once

#### Scenario: A rollback

- **GIVEN** a position that stores the files once
- **WHEN** an earlier release goes on from it
- **THEN** keep the outcome, the reason and the shown lines of every verdict, and ask none of their leads again in the
  same Inspection

#### Scenario: A verdict whose list is missing

- **WHEN** a restored verdict names a list that is not stored with it
- **THEN** keep its outcome in this Inspection, and ask its lead again in the next one
