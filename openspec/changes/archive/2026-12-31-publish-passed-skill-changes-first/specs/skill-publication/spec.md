## RENAMED Requirements

- FROM: `### Requirement: Polling removes only proven failures`
- TO: `### Requirement: Polling removes failures and changes without a result`

## MODIFIED Requirements

### Requirement: One pull request carries a package

The publisher SHALL reconcile one owned branch and one open pull request per changed package. The passed changes that
are not public yet SHALL go first, together with the public ones. If none of them waits, the pull request SHALL hold
every change, because a change gets its check only there. Overwrite only that package folder with these entries, their
checks and generated SKILL.md. Build the title and body only from fixed text, counts and canonical evidence links. Never
write the default branch or install or run a package in CarlNotes.

#### Scenario: Two Scans overlap

- **WHEN** a Scan adds advice while a package proposal is open
- **THEN** coalesce the latest revisions and update the same pull request without overwriting another package

#### Scenario: An unexpected head

- **WHEN** a human edits the managed branch, a path escapes the folder or the target aliases the default branch
- **THEN** refuse the unsafe write and report the conflict

#### Scenario: No changes

- **WHEN** the desired tree already matches
- **THEN** create no commit or duplicate proposal

#### Scenario: A passed change waits beside another one

- **WHEN** a change has passed, and another change of its package failed, gave no result or has no check yet
- **THEN** propose the passed and the public changes without the other one, and check the other one in the next proposal

#### Scenario: A public change has an unchecked revision

- **WHEN** a proposal holds only passed changes and a public change has a newer revision without a pass
- **THEN** keep the public revision in the folder

### Requirement: Polling removes failures and changes without a result

A scheduled reconciliation SHALL match results to the managed proposal's exact head, base, entry revisions and trusted
run. Preserve failed candidates and diagnostics, remove them from the desired proposal and require checks on the updated
head. If a change has no result, check the same folder once more. A change that has no result again SHALL leave the
proposal with a reason. It gets one repair within its Skill's allowance and never another round.

#### Scenario: A mixed result

- **WHEN** one of three additions fails
- **THEN** remove only that revision, keep the others and require fresh checks

#### Scenario: All additions fail

- **WHEN** no difference remains after removing failures
- **THEN** close the empty proposal and keep all diagnostics

#### Scenario: Unreliable evidence

- **WHEN** a result belongs to a past run, or no change of the folder had a result
- **THEN** assign no failure or publication from that evidence, show the wait reason and check the folder again after
  six hours

#### Scenario: A second check gives no result

- **WHEN** a change has no result twice and the second check gave another change a result
- **THEN** take the change out of the folder and give the writer the reason for the change's one repair

#### Scenario: No repair is left

- **WHEN** such a change has used its repair, its Skill cannot pay for one or an earlier writer version wrote the change
- **THEN** end it as a change that no check can show, keep the reason for admins and start no other check for it

#### Scenario: One release gives no result

- **WHEN** a change has no result twice on its newest release and the same program had a result on another one
- **THEN** end the change's range before the release without a result

### Requirement: A default commit determines publication

Scheduled reads SHALL confirm exact passing entries and generated output in a pinned default-branch tree before marking
them published at that commit. Only this confirmed projection may reach readers or serve as model knowledge. Withdraw
absent or unverified entries and exclude candidates from every public read. After a merge of the publisher's own
proposal, the confirmed entries SHALL stay public until the check on the default branch ends.

#### Scenario: Green but unmerged

- **WHEN** the check passes on a branch only
- **THEN** publish nothing from that branch

#### Scenario: The pull request merged

- **WHEN** the scheduled read finds a matching revision with trusted proof in the default commit
- **THEN** show it with its source and record that commit

#### Scenario: Removal or tampering

- **WHEN** an entry disappears or its bytes lack matching evidence
- **THEN** exclude it, invalidate stale public reads and flag any unexplained mismatch

#### Scenario: A longer range fails

- **WHEN** a public change fails on a release after its public range
- **THEN** keep the change public with that range

### Requirement: State the coverage of the published skill

Generated Markdown SHALL include a single line below its title with the number covered, the total count of listed
changes and a link to the cited guide. Exclude disproved claims. Count a change that waits outside the folder as listed
and not covered. The verifier SHALL reconstruct the same line from the submitted data.

#### Scenario: A gap and a counterexample

- **WHEN** two entries pass, one change cannot be tested and one claim is disproved
- **THEN** show two of three and reject edits that disagree with the data

#### Scenario: The passed changes go first

- **WHEN** a folder holds two passed changes and one more change waits for its check
- **THEN** show two of three

## ADDED Requirements

### Requirement: Search for the longest range that passes

A change whose check fails on a release after its first one SHALL get the longest range that passes. A search SHALL
check the middle one of the releases between the newest pass and the oldest failure. It SHALL end once no release is
left between them, without a model request.

#### Scenario: A range ends in the past

- **WHEN** a change holds for 20 of a package's 60 releases
- **THEN** find the end of its range in about six checks

#### Scenario: A range on trial passes

- **WHEN** GitHub merges a range that passes before the search is over
- **THEN** publish this range after main's check and go on with a longer one

#### Scenario: The first release fails

- **WHEN** no release of the change passes
- **THEN** give the change its one repair or end it as disproved
