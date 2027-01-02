# Spec Delta

## ADDED Requirements

### Requirement: A Finding stores the package it is about

`findings` SHALL hold an optional package key and package version. The key SHALL be the registry and the name in the
format that Skill Topics use, so that a Finding and a Skill of one package match exactly. Only Findings of the Releases
Topic SHALL have them.

#### Scenario: A chosen package becomes a Finding

- **WHEN** a Scan of Open Source Releases stores the Finding of an npm and of a PyPI package
- **THEN** each row holds the registry, the name and the version

#### Scenario: An ordinary Finding

- **WHEN** any other Topic stores a Finding
- **THEN** both columns are null

### Requirement: Unused schema leaves in two releases

`resources.engagement`, `findings.viewer_count` and `package_skills.next_release_check` with its index SHALL leave the
schema that the code reads and writes, and SHALL stay in the database until a later release drops them.

#### Scenario: The previous release still runs

- **WHEN** the migration has run and the release being replaced inserts a Resource, a Finding and a Skill's record
- **THEN** the inserts succeed, because the three columns still exist

#### Scenario: The new release writes

- **WHEN** the new release inserts the same three rows without naming the columns
- **THEN** the inserts succeed, because each column is nullable or has a default

#### Scenario: The database is compared with the schema

- **WHEN** the drift check runs before the later release
- **THEN** it accepts these three columns and the index by name and still fails on any other difference

### Requirement: An offer of a transfer is a row of its own

`topic_transfer_offers` SHALL hold one row for each offered Topic with its sender, the named account or address, its end
date and how it ended. Topics that are offered together SHALL share one token. The database SHALL allow one open offer
for a Topic. Deleting the Topic or either account SHALL delete the row.

#### Scenario: A second open offer

- **WHEN** two requests offer the same Topic at once
- **THEN** one row is written, and the other request is refused

### Requirement: An Inspection Repository stores its last takeover

`topic_repositories` SHALL hold `taken_over_at`, the time when the Topic's present owner took it over, and null for a
Topic that was never taken over. The takeover SHALL write it with the new owner. Work on an episode from before that
time SHALL bill the Topic's owner. The time SHALL stay when the accepted offer is deleted with one of its accounts.

#### Scenario: A former owner closes their account

- **GIVEN** a Topic that was taken over twice
- **WHEN** the second owner closes their account, which deletes both offers
- **THEN** `taken_over_at` still tells that the first owner's episodes are from before the takeover

## MODIFIED Requirements

### Requirement: An Inspection copies what it read and who started it

Until its Topic is deleted, each `inspections` row SHALL hold a copy of the module paths that it read, the repository's
visibility and GitHub owner as read at that time, the billed user, and `started_by_user_id`, which SHALL be null for an
Inspection that the sweep started. A later change to the Inspection Repository SHALL NOT change a stored Inspection.
Closing the account of a starter who doesn't own the Topic SHALL clear `started_by_user_id` and keep the row. If that
person paid for it, the Topic's owner SHALL become the billed user and the platform the payer. Closing the owner's
account SHALL remove the row.

#### Scenario: A later pick leaves earlier Inspections alone

- **GIVEN** an Inspection that read the module paths `apps/api` and `packages/core`
- **WHEN** the owner picks other module paths for the Inspection Repository
- **THEN** the stored Inspection still holds `apps/api` and `packages/core`

#### Scenario: A member's manual Inspection names both users

- **WHEN** a member of the owning Team starts a manual Inspection
- **THEN** the row's `started_by_user_id` is the member, and so is its billed user on the platform's models
- **AND** on the owner's own key its billed user is the Topic's owner

#### Scenario: A scheduled Inspection names no starter

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null

#### Scenario: The member who started it closes their account

- **GIVEN** the member who started the Inspection is different from the billed owner
- **WHEN** that member closes their account
- **THEN** the row stays with `started_by_user_id` cleared

### Requirement: Inspection rows that bill a user go with the account

Deleting a user SHALL delete the `inspections` rows that bill them, as it deletes the Podcast Episode rows that bill
them. An Inspection of another owner's Topic that the user started or paid for SHALL stay, with `started_by_user_id`
cleared and that owner as its billed user.

#### Scenario: Closing the owner's account deletes the rows that bill them

- **WHEN** the owner of an inspection Topic closes their account
- **THEN** the Topic is deleted through the Topic delete, and the `inspections` rows that bill the owner are deleted
  with the `users` row

#### Scenario: A member's Inspection on another owner's Topic stays

- **WHEN** a member who started an Inspection on another owner's Topic closes their account
- **THEN** the row stays with the Topic's owner as its billed user and with `started_by_user_id` cleared
- **AND** no sum of that owner changes

### Requirement: Only new Inspection Topics take the new default

The default for a new Inspection Repository SHALL be Claude Opus 5.6 once both modes qualify. A change of default SHALL
leave every existing Topic’s selection and baseline intact.

#### Scenario: The upgrade sees mixed payers

- **WHEN** the migration runs
- **THEN** change only the column default and add a nullable field for the platform model saved at the start of an
  Inspection
- **AND** preserve existing platform and customer rows, Security, user settings and Fix Prompt recommendations

#### Scenario: The owner changes models after a preview

- **WHEN** a start sees a different model from the one used for the quote
- **THEN** require another preview and reserve no funds

#### Scenario: An Inspection is underway

- **WHEN** a Topic’s current choice differs from the model saved at the start of an Inspection
- **THEN** keep the original model for that Inspection and make its result the baseline of the next read, whatever model
  that read uses

#### Scenario: A later choice survives another deployment

- **WHEN** the owner explicitly chooses Fable and the deployment runs again
- **THEN** the saved Fable selection remains

### Requirement: The migration seeds three Fix Prompt Model Recommendations for large fixes

The complete migration sequence for `fix_prompt_model_recommendations` SHALL leave these three rows once, each of the
inspection kind `performance`, the case `default`, and the fix effort `large`, in this order. A later deploy SHALL never
overwrite an admin's edit. Only a migration for a newer version of the same model SHALL change the name in every row
that still names the older one, and nothing else in those rows.

| Position | Coding agent | Model name | Effort name | Note |
|---|---|---|---|---|
| 0 | Claude Code | Fable 5.2 | high | null |
| 1 | Codex | GPT-6.3 Astra | high | null |
| 2 | Claude Code | Opus 5.5 | high | without Fable access |

#### Scenario: The table holds the large rows after the migration

- **WHEN** the migration runs against a database without the table
- **THEN** the table's `large` rows are exactly those three, with Claude Code and Fable 5.2 at position 0

#### Scenario: A later deploy keeps an admin's edit

- **GIVEN** an admin who changed the Codex row's `model_name` to a model that no migration replaces
- **WHEN** the next release deploys
- **THEN** the row still holds the admin's value

#### Scenario: An installation already has recommendations

- **WHEN** a stored Codex recommendation of any inspection kind still names GPT-6.2 Astra or GPT-6 Astra
- **THEN** the migration names GPT-6.3 Astra in it, also if an admin saved the row
- **AND** preserve ordering, notes, efforts, other names, Security restrictions and every other admin edit

#### Scenario: An admin has customized a recommendation

- **WHEN** the editor, note or model identifies a custom choice
- **THEN** preserve that row, its effort and its order
- **AND** change only a GPT-6.2 Astra or GPT-6 Astra that it still names
