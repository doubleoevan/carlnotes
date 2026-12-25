## MODIFIED Requirements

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
