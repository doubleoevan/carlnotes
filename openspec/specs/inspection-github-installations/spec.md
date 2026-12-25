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

Uninstall, suspension or lost repository access SHALL apply the unavailable pause, block pending work and publication, invalidate public copies and notify the owner how to reconnect.

#### Scenario: Duplicate removal

- **WHEN** two deliveries report the same loss
- **THEN** pause once and send one notice

#### Scenario: Reconnect

- **WHEN** an owner reconnects a different repository
- **THEN** keep the original paused until its actual grant is verified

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
