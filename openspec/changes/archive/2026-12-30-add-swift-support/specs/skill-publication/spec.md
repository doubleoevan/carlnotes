## MODIFIED Requirements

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

## ADDED Requirements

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
