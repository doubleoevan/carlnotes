## MODIFIED Requirements

### Requirement: A renamed or transferred repository is followed by its GitHub repository id

The Inspection Repository SHALL store GitHub's numeric repository id, and the repository reader SHALL look the repository
up by it and follow a rename's redirect. A rename or a transfer SHALL change the stored GitHub owner and name and
nothing else.

#### Scenario: The repository is renamed

- **GIVEN** an inspection Topic for `acme/shop`
- **WHEN** the repository is renamed to `acme/store` and the next Inspection pins its commit
- **THEN** the Inspection Repository's name is `store`, and the Inspection goes on

#### Scenario: The repository moves to another GitHub owner

- **WHEN** the repository is transferred from `acme` to `globex`
- **THEN** the Inspection Repository's GitHub owner is `globex`, and its Topic, its Inspection Findings, and its schedule
  are as they were
- **AND** preserve visibility, reports, badges and snapshots. Use the plan schedule while push access is missing

#### Scenario: A create from an old name

- **WHEN** a user creates an inspection Topic from the url of a repository's earlier name
- **THEN** the Inspection Repository stores the repository's current GitHub owner and name

### Requirement: A private repository and a deleted one are both unavailable

This requirement and its scenarios apply to the public URL path. A private repository and a deleted one both return not found to the reader's token. So the one pause reason
`unavailable` SHALL cover both, and no pause reason SHALL be `private` or `deleted`. Customer copy SHALL use the confirmed reason when available. Only a 404 without a confirmed cause may name both possibilities.

#### Scenario: The repository is made private

- **WHEN** an Inspection's pin gets not found for a repository that its owner made private
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The repository is deleted

- **WHEN** a pin finds no repository for the stored GitHub repository id
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The copy names both

- **WHEN** the Topic's page or the pause notice has only a 404 and no confirmed cause
- **THEN** it says that the repository "is private or was deleted"

### Requirement: An unavailable pause makes the Topic private and deletes the repository's snapshots

An unavailable pause SHALL remember the prior visibility and set the Topic private, a visibility
change SHALL be refused while that pause lasts, and that repository's snapshots SHALL be deleted. An `archived` or an
`oversized` pause SHALL change neither.

#### Scenario: A public Topic's repository goes private

- **GIVEN** a public inspection Topic whose repository's owner made the repository private
- **WHEN** a read pauses its Inspection Repository as `unavailable`
- **THEN** the Topic's visibility is private, a visitor's request for it gets a 404, and that repository's snapshots are
  deleted

#### Scenario: A visibility change during the pause

- **GIVEN** an Inspection Repository paused as `unavailable`
- **WHEN** the owner sets the Topic's visibility to public
- **THEN** the change is refused

#### Scenario: An archived repository keeps both

- **WHEN** a read pauses a public inspection Topic's Inspection Repository as `archived`
- **THEN** the Topic stays public, and the repository's snapshots stay

#### Scenario: The pause is cleared

- **GIVEN** a Topic that an `unavailable` pause made private
- **WHEN** "Check again" clears the pause
- **THEN** restore the remembered visibility if the repository is public, never make a Security Topic public and keep a Topic private if there is no saved visibility

#### Scenario: Owner recovery

- **WHEN** a private repository loses its grant
- **THEN** list the Topic for its owner and show only the name, reason and Connect GitHub on its page
- **AND** deny all content reads, badges and other readers, including previous members

### Requirement: A paused Inspection Repository starts no Inspection

A paused Inspection Repository SHALL never be scheduled, and a manual start SHALL be refused as paused while it is paused.
Neither SHALL read the repository, write an `inspections` row, or charge anything. A Fix Prompt of one of its
findings SHALL still show only if the repository is readable.

#### Scenario: A paused Inspection Repository is not scheduled

- **GIVEN** an Inspection Repository paused 40 days after its last Inspection
- **WHEN** the sweep loads the scheduled inspection Topics
- **THEN** the paused one is not among them, and GitHub is asked nothing for it

#### Scenario: A manual start while paused

- **GIVEN** an Inspection Repository paused with the reason `archived`
- **WHEN** an editor asks for a manual Inspection
- **THEN** the start is refused as paused, with no row and no charge

#### Scenario: A Fix Prompt while paused

- **GIVEN** an Inspection Repository paused with a still public repository
- **WHEN** a member opens the Fix Prompt of one of its `open` findings
- **THEN** the Fix Prompt shows, and GitHub is asked nothing

### Requirement: An editor's Check again clears a pause that no longer holds

Check again SHALL let editors clear a resolved pause. Re-evaluate existing oversized pauses on check, valid edit or a bounded sweep. Clear those due only to measured size. Retain genuine unreadability and enforce installation and visibility checks.

#### Scenario: The repository is public again

- **GIVEN** an Inspection Repository paused as `unavailable` whose repository is public again
- **WHEN** an editor asks to "Check again"
- **THEN** clear the pause and use the first eligible scheduled time strictly after recovery
- **AND** skip missed slots and retain a separate owner schedule pause on both Check again and reconnect

#### Scenario: The reason still holds

- **GIVEN** an Inspection Repository paused as `archived` whose repository is still archived
- **WHEN** an editor asks to "Check again"
- **THEN** the pause stays

#### Scenario: The picker clears an oversized pause

- **GIVEN** an Inspection Repository paused as `oversized`
- **WHEN** an editor saves valid module paths for a readable repository at any size
- **THEN** the pause is cleared

### Requirement: The inspection Topic's page offers Inspect, its stop, and the pause to its editors

The page SHALL offer an "Inspect" button at its top right, in both apps, to a user who passes `inspection:start`. A
press SHALL start a manual Inspection with the saved workspaces, with no dialog. While an Inspection runs the button's
place SHALL read "Carl is Inspecting…", with a pause icon, "Stop this inspection", for that user. No MCP tool SHALL
start an Inspection of an existing Topic. The page SHALL explain the reason and offer Check again for readable pauses or Connect GitHub for lost access.

#### Scenario: A user who passes the gate sees Inspect

- **WHEN** a user who passes `inspection:start` opens the page and presses "Inspect"
- **THEN** a manual Inspection of the saved workspaces starts through the start gate, with no dialog first

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs
- **THEN** the button's place reads "Carl is Inspecting…"
- **AND** a user who passes `inspection:start` sees the pause icon beside it, and a member who does not sees none

#### Scenario: A subscriber sees no start control

- **WHEN** a subscriber who passes neither `inspection:start` nor `topic:edit` opens the page
- **THEN** it shows no "Inspect" and no pause reason

#### Scenario: An editor of a paused Inspection Repository

- **GIVEN** an Inspection Repository paused as `archived`
- **WHEN** an editor opens the page
- **THEN** it says that the repository was archived and offers "Check again"

#### Scenario: An editor of an unavailable repository

- **GIVEN** an Inspection Repository paused as `unavailable`
- **WHEN** an editor opens the page
- **THEN** it names the known reason and offers the permitted recovery action

#### Scenario: A refused manual start says why

- **WHEN** an editor's Inspect is refused as unchanged, as already under way, as short of budget, or as paused
- **THEN** the page shows that reason, and for a short budget the amount

#### Scenario: No MCP tool starts one

- **WHEN** an AI Agent lists the MCP tools
- **THEN** `create_inspection` starts the first Inspection of a new inspection Topic, and no tool starts an Inspection
  of an existing one

### Requirement: A saved frequency falls back to what the plan and the GitHub App allow

A save SHALL store the choice as the repository's scheduled frequency: `monthly`, `weekly` or `push`. A saved Weekly
SHALL run monthly while the owner's plan allows no weekly schedule. A saved On push SHALL run at the weekly or monthly
schedule the plan allows while the GitHub App is not installed, or while its owner is neither on Enterprise Scale nor an
admin. A request to save On push for such an owner SHALL save the weekly or monthly choice instead.

#### Scenario: A saved push loses the GitHub App

- **GIVEN** a Tech Stack Topic saved On push whose public repository moves outside the installation
- **THEN** it runs on the weekly or monthly schedule the owner’s current plan allows until the owner reconnects
