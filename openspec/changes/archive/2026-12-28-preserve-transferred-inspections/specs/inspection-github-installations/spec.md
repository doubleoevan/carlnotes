## MODIFIED Requirements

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
