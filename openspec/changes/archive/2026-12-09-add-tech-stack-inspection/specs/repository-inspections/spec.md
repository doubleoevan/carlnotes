# Spec Delta

## MODIFIED Requirements

### Requirement: A scheduled Inspection is skipped while the commit has not moved

Except for the weekly Tech Stack refresh, the sweep SHALL read a scheduled inspection Topic's default branch commit at most once a day, before it asks the start
gate. If the commit equals the Inspection Repository's `inspected_commit_sha`, the last succeeded Inspection's commit SHA,
and the module paths have not changed, the sweep SHALL write the Inspection Repository's `commit_checked_at`, start nothing,
write no `inspections` row, and send no notice. The Topic SHALL stay scheduled.

#### Scenario: A quiet repository

- **GIVEN** a scheduled Performance inspection Topic whose default branch is still at its `inspected_commit_sha`
- **WHEN** the sweep reaches it
- **THEN** `commit_checked_at` is written, no Inspection starts, and no row is written

#### Scenario: A quiet repository on a short budget sends no notice

- **GIVEN** a scheduled inspection Topic whose commit has not moved and whose owner's remaining monthly budget is under
  its inspection estimate
- **WHEN** the sweep reaches it
- **THEN** the start gate is not asked, and no skipped notice is sent

#### Scenario: The check is once a day

- **GIVEN** a scheduled inspection Topic whose `commit_checked_at` is two hours old
- **WHEN** the sweep reaches it again
- **THEN** it asks GitHub nothing for that Topic

#### Scenario: The commit moves after a skip

- **GIVEN** a Topic skipped on day 30 through day 34
- **WHEN** a commit is pushed and the sweep checks on day 35
- **THEN** a scheduled Inspection starts on day 35, and the 30 days are counted again from that start

#### Scenario: Changed module paths start an Inspection

- **GIVEN** a scheduled Performance or Quality inspection Topic whose commit has not moved and whose module paths an editor changed
- **WHEN** the sweep reaches it
- **THEN** a scheduled Inspection starts

#### Scenario: A Topic with no succeeded Inspection

- **GIVEN** a scheduled inspection Topic whose `inspected_commit_sha` is null, because its only Inspection failed
- **WHEN** the sweep reaches it
- **THEN** no commit is equal to it, and a scheduled Inspection starts

## ADDED Requirements

### Requirement: The picker offers each eligible kind

The Inspection choice SHALL open the shared picker for every signed-in user on web and mobile. Preview, creation and subsequent pins SHALL require a supported manifest and JS or TS source in the selected module paths for Tech Stack. Unsupported choices SHALL grant no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains only Go code
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

### Requirement: A weekly Tech Stack inspection refreshes external evidence

A due Tech Stack Topic SHALL refresh once per UTC week even at the same commit, subject to payment, access and the established retry policy. This exception supersedes the unchanged-commit skip for this kind.

#### Scenario: No commit moved

- **WHEN** the only change is an upstream release
- **THEN** show the new evidence once and reuse valid code evidence

#### Scenario: Quiet week

- **WHEN** the weekly check succeeds without news
- **THEN** publish the short edition and prevent another delivery for that slot

### Requirement: Inspection images identify the type

The home card and info popup SHALL show an icon and type in a pill in the upper right of the image. Compact images on the Topics list and Topic page SHALL show only the icon.

#### Scenario: Code Quality is running

- **WHEN** a reader opens the info popup during an inspection
- **THEN** show Code Quality inspection and Steeping until the run ends

#### Scenario: New topic name

- **WHEN** the owner previews a Code Quality inspection
- **THEN** suggest the repository name followed by “Code Quality inspection”

#### Scenario: Change the inspection type after preview

- **WHEN** an owner changes type after choosing a repository
- **THEN** keep the form, workspaces and user edits in place, update only the suggested title and refresh the estimate and schedule before starting

### Requirement: Private repository inspection visibility

New inspections SHALL default to invite for every kind. Web and mobile SHALL show a compact visibility selector with highlighted guidance. A connected private repository permits only invite or private on create and edit. The API SHALL enforce the same options. An unavailable repository stays locked until access returns.

#### Scenario: Public repository selected

- **WHEN** the repository is public
- **THEN** the selector offers public, invite and private beside “Only public repos can have public inspections.”

#### Scenario: Share an inspection by invitation

- **WHEN** an owner selects invite for a private repository with a live GitHub grant
- **THEN** the standard sharing fields appear and invited readers follow normal invite access rules
- **AND** public discovery and public previews remain unavailable

#### Scenario: Switch from a public repository

- **WHEN** a previously public selection reaches a private repository preview
- **THEN** the dialog and create request default to private and the API prevents publication

### Requirement: Inspection titles match the selected kind

The suggested title SHALL be “<repository name> <inspection kind> inspection”. The dialog and info popup SHALL use “<inspection kind> inspection report”. The Report button SHALL keep its short label.

#### Scenario: Choose Tech Stack

- **WHEN** the owner previews bean-market with Tech Stack selected
- **THEN** the suggested title is “Bean Market Tech Stack inspection” and its report is “Tech Stack inspection report”

### Requirement: Inspection podcast and film badges

Every inspection podcast and film card SHALL show the icon and type at the top right and any workspace count at the top left. The podcast episode cover SHALL show the inspection icon alone at the top right. The inspection pill SHALL use the card background. The film player SHALL keep the type at the top right on the page and in the modal.

#### Scenario: Play and pause a finding chapter

- **WHEN** the film starts
- **THEN** the left badge shows Intro before the first chapter, a linked issue’s chapter number and status during its chapter, and Outro from the closing cue
- **AND** the type stays visible during playback and pause without blocking either the left badge or the controls
