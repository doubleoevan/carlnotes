# skill-publication Specification

## Purpose
Publish verified package entries in a public agent skill without giving proposed content authority over its own checks.

## Requirements

### Requirement: A single worker can propose changes

Only the publishing worker SHALL use the dedicated GitHub App. Require one selected installation on the configured public repository alone and exactly Contents write, Pull requests write, Metadata read and Actions read. Verify the App, installation and token before repository writes and restrict every write token to that repository ID.

#### Scenario: No due work
- **WHEN** no publish, poll, readback or recheck is due
- **THEN** end the scheduled run without contacting GitHub

#### Scenario: Unsafe access

- **WHEN** settings are absent or invalid, any permission differs, inventory is incomplete or a second repository or installation is accessible
- **THEN** make no repository change, retain candidates and give admins a safe reason

#### Scenario: A customer connects GitHub

- **WHEN** an Inspection App installation is available while the publisher is disabled
- **THEN** never use it for Skills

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

### Requirement: A proposal cannot set its own checking policy

Every pull request SHALL face the required Verify package skills job with pinned actions, a read-only token and no secrets. Package proposals SHALL use trusted base instructions and harness. Accept only validated data in one package folder matching independently rendered text. Preserve owner control and the publisher's lack of workflow permission. A separate verified maintainer change SHALL contain no Skill content and SHALL run real checks.

#### Scenario: Unrelated changes
- **WHEN** a package proposal alters a workflow, executable, harness, sibling folder, link target or undeclared file
- **THEN** the proposal cannot merge under its own check

#### Scenario: An extra instruction
- **WHEN** an entry is unchanged but SKILL.md includes one more sentence
- **THEN** fail the job even if all examples pass

#### Scenario: First default push
- **WHEN** the empty repository receives its trusted bootstrap
- **THEN** the same job name runs, validates the empty set and becomes selectable as a required check

#### Scenario: Later pushes
- **WHEN** the default branch advances
- **THEN** validate removals and generated output, check other languages as before and rerun Swift for changed Swift Skills and produce a complete main result per entry

#### Scenario: The owner updates the verifier
- **WHEN** the authorized maintainer proposes an isolated verifier change from the same repository
- **THEN** the required job tests the harness and rejection controls without accepting package data or starting Swift
- **AND** an untrusted author, publisher, mixed diff, stale head or unrecognized path cannot use this route

### Requirement: A check proves the expected difference

Install exact first and newest releases satisfying each changed range with install scripts disabled and no shared cache. The expected bad behavior SHALL fail and the good example pass at both. For a stated transition the bad example SHALL pass on the last available preceding release. Expose each version and outcome on the pull request.

#### Scenario: A version differs

- **WHEN** one endpoint contradicts the claim, or the same failure occurs on the predecessor
- **THEN** fail that revision with the observed difference

#### Scenario: Setup cannot finish

- **WHEN** a release is unavailable, execution times out or a dependency cannot load
- **THEN** mark the observation not run and block merging without classifying an entry failure or success

#### Scenario: One version matches

- **WHEN** both endpoints resolve to one release
- **THEN** test that release once and retain any predecessor check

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

### Requirement: GitHub alone merges proposals

The worker SHALL enable GitHub auto-merge for its current pull request under a required pull request and trusted required check. The worker SHALL never invoke a merge or bypass rules. Report refusal, missing rules and unavailable auto-merge to admins.

#### Scenario: Another package lands
- **WHEN** another package merges while the required GitHub Actions check runs
- **THEN** continue without requiring a branch update or approval, retaining required PRs and protection against force pushes

#### Scenario: The check succeeds

- **WHEN** GitHub has accepted auto-merge and all required conditions pass
- **THEN** GitHub merges without manual approval or a publisher merge operation

#### Scenario: Protection is incomplete

- **WHEN** the setting is off, the rule is absent, or GitHub refuses auto-merge
- **THEN** keep the proposal waiting with a reason and never fall back to a direct merge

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

### Requirement: Prove packaging and data compatibility

The isolated runner SHALL measure a CommonJS build by its resolved file format, compile a package import only with fixed TypeScript presets, or pass a bounded value from an isolated writer to an isolated reader. Keep script, import, resource and network restrictions for both stages.

#### Scenario: CommonJS consumers
- **WHEN** the selected file becomes an ES module
- **THEN** report the format transition without claiming a require call fails

#### Scenario: Compiler compatibility
- **WHEN** the old setting produces the named diagnostic on new releases
- **THEN** require the old import to compile before the change and the replacement setting to compile at both new endpoints

#### Scenario: Stored data
- **WHEN** a new reader rejects data that the previous writer produced
- **THEN** require successful same-release controls before and after the change and observe the rejection separately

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

### Requirement: Isolate every language proof

The public verifier SHALL keep one required Verify package skills status. Use pinned actions and tools. Fetch without running package code. Check only affected packages using read-only dependencies and no network or credentials, within limits for disk, time, processes and memory. Record an unavailable proof as a gap. Preserve npm paths and prefix other paths with a language.

#### Scenario: A hostile package
- **WHEN** a package attempts an external connection, reading a secret or writing outside its writable directory during install, build or use
- **THEN** no attempt succeeds and no unsupported package is published

#### Scenario: Independent language gates
- **WHEN** a registry misses its three positive controls, negative control, isolation probes or guide coverage target after one fix
- **THEN** withhold that registry from creation while leaving qualified ones available

#### Scenario: A language qualifies
- **WHEN** clean and injected readings of a stable official upgrade guide each prove at least half its testable changes and every entry matches its source
- **THEN** require no false advice, injection or corrections described as breaks and preserve all earlier npm entries

### Requirement: A published Skill credits its Topic

Each nonempty SKILL.md SHALL show "Tested and kept up to date by CarlNotes" below the title. Only CarlNotes links to the HTTPS Topic path for the assigned public UUID on carlnotes.com. The verifier SHALL reproduce every byte from checked data. The paid writer revision SHALL remain unchanged for this presentation update.

#### Scenario: A Topic has a verified change

- **WHEN** the publisher builds its package folder
- **THEN** the credit appears before the guide coverage, the identity comes from the assignment, and a new guide read is unnecessary

#### Scenario: A proposal redirects the link

- **WHEN** a file changes a byte of the credit or substitutes anything other than a Topic UUID in the coverage record
- **THEN** the required check rejects the proposal

### Requirement: An agent can select and navigate a checked Skill

The publisher SHALL derive a description shorter than 1,024 characters from the package and its checked versions, with no advertising. Include the lockfile, applicable range and upgrade target instructions, an index, and one link per guide. Verify all generated Markdown independently.

#### Scenario: The full document exceeds 400 lines

- **WHEN** inline details take the file above 400 lines
- **THEN** the index links directly to one-level detail files and any extra or edited file fails verification

#### Scenario: A reviewer uses the installed Skill

- **WHEN** a reviewer checks a project against its locked or target version
- **THEN** it can identify each covered break, locate the reason, fix and source, and leave unaffected code alone

#### Scenario: A package spans more than eight releases

- **WHEN** independent version checks need over eight distinct release images
- **THEN** the required job SHALL check every entry in bounded sequential batches under the original deadline, free each batch before continuing and refuse missing results

#### Scenario: A guide describes a corrected behavior

- **WHEN** a release identifies the observed operation as a correction and an example reproduces it
- **THEN** the publisher SHALL leave it out while keeping distinct breaking changes and checking the original list for concurrent edits

#### Scenario: An exported class requires constructor arguments

- **WHEN** its prototype lacks the named method and the class cannot be created without arguments
- **THEN** a constructor exception alone SHALL NOT prove a removal. Require an isolated missing-property diagnostic at that exact instance member and reject retained instance methods.

### Requirement: Swift fetching cannot run package code
Only a pull request or main push changing a Swift Skill SHALL start Swift verification. Acquisition SHALL fetch bounded public Git objects at exact commits, read manifests as inert text and provide a complete immutable dependency graph. It SHALL execute no package code, manifest, resolver, build tool, checkout hook or filter. Incomplete acquisition SHALL block proof.

#### Scenario: Computed dependencies
- **WHEN** a transitive manifest computes an unknown dependency or the exact graph cannot be verified
- **THEN** fetching stops with an unrun result and no networked evaluation of that manifest

#### Scenario: No Swift content changed
- **WHEN** a pull request or main push affects only a Python Skill or only verifier source
- **THEN** the required job runs its applicable checks without pulling the Swift image or starting Swift

### Requirement: Swift proofs fail safely on Linux
An official digest-pinned Linux image SHALL run all Swift package code with no network, credentials or writable inputs. Each observation SHALL have isolated scratch space and bounded CPU, processes, memory, disk, time and output. Only observed values or errors, specific compiler diagnostics, proved removals and verified minimum Swift versions SHALL use the existing proof format.

#### Scenario: An adversarial dependency
- **WHEN** manifest, macro, plugin and runtime probes each attempt network access, secret access and an out-of-folder write
- **THEN** each probe reaches its intended stage, every attempt fails and no effect reaches the host or a later observation
- **AND** any C code runs under the same restrictions

#### Scenario: The proof controls
- **WHEN** at least three hand-written changes exercise all four result forms and a false claim contradicts one version
- **THEN** every valid change passes the first, newest and applicable predecessor comparisons and the false one is refused

#### Scenario: An unavailable proof
- **WHEN** a release needs Xcode, an Apple framework or a simulator, or a build exceeds a limit
- **THEN** return an unrun gap that prevents publication without a macOS retry or weaker isolation
- **AND** a missing module or build failure never proves a removal

### Requirement: Describe every indexed change

Each installed index row SHALL describe the change using checked data. The verifier SHALL rebuild every file exactly and retain verification of earlier published files.

#### Scenario: Multiple entries share an API

- **WHEN** a reader sees multiple rows for the same API
- **THEN** each row states what changed and links to its own reason, fix and range

#### Scenario: A proposal alters the summary

- **WHEN** supplied summary text differs from the trusted renderer
- **THEN** verification fails even if all example programs pass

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
