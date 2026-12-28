# inspection-github-installations Specification

## Purpose
Bind a GitHub installation to authorized repositories and turn bursts of default-branch changes into bounded inspection work.

## Requirements

### Requirement: Connect only selected repositories

An entitled member SHALL be able to start Connect GitHub in the same browser tab from the new inspection dialog, install the app on selected repositories and pick an authorized repository. The app SHALL request read-only contents and metadata plus push and installation events.

#### Scenario: Forged return

- **WHEN** the installation belongs to someone else or the return state expired
- **THEN** reject linking and disclose no repository metadata

#### Scenario: Scoped snapshot

- **WHEN** an inspection starts on a selected repository
- **THEN** mint an expiring server-only token for its snapshot and diff and strip credentials on redirects

#### Scenario: Credential isolation

- **WHEN** a request fails, redirects, retries or is replayed
- **THEN** leave no installation token in storage, client responses, logs, workflow history, sandbox or model input

### Requirement: Lost installation access stops work

When the GitHub App loses access, CarlNotes SHALL stop using that installation’s credentials and ignore its pushes. For a repository stored as public, the sweep SHALL check public access by GitHub ID without the App before hiding results. CarlNotes SHALL block access immediately for a repository stored as private or when a signed event says the repository became private or was deleted. A check can update only the grant version it started with.

#### Scenario: Duplicate removal

- **WHEN** two deliveries report the same loss
- **THEN** apply the decision once and send at most one notice

#### Scenario: Reconnect

- **WHEN** an owner reconnects a different repository
- **THEN** keep the original paused until its actual grant is verified

#### Scenario: Transfer and removal in either order

- **WHEN** a transfer and removal arrive in either order and the public read returns a different owner
- **THEN** save the new owner and name, keep the saved schedule and fall back from push to the normal plan schedule without the App
- **AND** ignore a repeated delivery, old installation or stale decision after reconnect

#### Scenario: Public access removed deliberately

- **WHEN** the owner uninstalls the App, suspends it or removes the public repository from its selection without transferring it
- **THEN** keep the results readable and stop new Inspections until the owner reconnects

#### Scenario: Public lookup fails

- **WHEN** GitHub times out, fails or limits the check
- **THEN** keep the Topic, schedule, results, snapshots and visibility and retry on the next sweep

#### Scenario: Access is closed

- **WHEN** the stored repository was private, a signed event confirms deletion or privacy, or the public check returns private or missing
- **THEN** block results and publication, make the Topic private, stop work and remove snapshots
- **AND** never issue a public check for a stored private repository or a signed event that confirms deletion or a switch to private

### Requirement: Default branch pushes coalesce

For a Topic that starts on a push, whether its plan gives On push or an editor picked it, the system SHALL verify signed
deliveries, deduplicate them, wait five quiet minutes or at most fifteen minutes from the first event, and start at
most once a day per Topic. Only one inspection can run at once across triggers.

#### Scenario: Overlapping starts

- **WHEN** pushes arrive during an inspection and its cooldown
- **THEN** retain one pending update and inspect the current head once eligible after rechecking permission and budget

#### Scenario: Untrusted or irrelevant event

- **WHEN** a signature fails, a delivery repeats, a tag or other branch changes, or a branch is deleted
- **THEN** start no inspection

#### Scenario: Default branch differs from main

- **WHEN** the repository’s default branch is trunk
- **THEN** follow trunk and ignore unrelated pushes to main
