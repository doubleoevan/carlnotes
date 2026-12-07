# Spec Delta

## MODIFIED Requirements

### Requirement: Admins set a user's plan from the users table

The users table's plan cell SHALL be a select of free, plus, premium, and enterprise, each option shown by its plan
name, like the role's. Picking a plan SHALL set it through the gate at once, with no dialog, and SHALL show a toast
naming the user's new plan.

#### Scenario: An admin sets a plan

- **WHEN** an admin picks premium for a user
- **THEN** the row shows premium and a toast says the user is now on premium

#### Scenario: A billed user shows an error

- **WHEN** an admin picks a plan for a user with an active Stripe subscription
- **THEN** the api responds 409, an error toast shows its reason, and the plan is unchanged

#### Scenario: An admin sets the Enterprise plan

- **GIVEN** a user on the free plan with no active Stripe subscription
- **WHEN** an admin picks Enterprise for the user
- **THEN** the user's plan is `enterprise`, the row shows Enterprise, and a toast says the user is now on the Enterprise
  plan

#### Scenario: The select lists the four plans by name

- **WHEN** an admin opens a user's plan select
- **THEN** its options read Free, Plus, Premium, and Enterprise in that order, and none shows the key `enterprise`

## ADDED Requirements

### Requirement: Inspection cost counts in the cost this month

The total month-to-date variable cost of the totals summary SHALL include the cost of each Inspection recorded this
UTC month. Each SHALL count once, in the cost this month of the user it bills, who is the Topic's owner as
`repository-inspections` rules, whoever started it. A Fix Prompt costs nothing and SHALL add nothing. The cost of an
Inspection whose Topic was deleted SHALL stay in that total and in the owner's cost.

#### Scenario: An Inspection counts in the owner's cost

- **GIVEN** a user on the Enterprise plan whose only spend this UTC month is one Inspection of 2300 cents that a member
  of the Topic's owning Team started, and whose members read four Fix Prompts
- **WHEN** an admin opens the console
- **THEN** the owner's row shows 23 dollars of cost this month and the member's row shows none of it
- **AND** the total month-to-date variable cost and the contribution each count the 2300 cents once

#### Scenario: A deleted Topic's Inspection keeps its cost

- **GIVEN** a user whose inspection Topic had one Inspection of 2300 cents this UTC month and who then deleted the
  Topic
- **WHEN** an admin opens the console
- **THEN** the user's row and the total month-to-date variable cost still count the 2300 cents

### Requirement: The console has an Inspections section with a row for each inspection kind and UTC week

The console SHALL show an Inspections section with a table of one row for each inspection kind and UTC week, for the
latest 12 UTC weeks, the current week included. A UTC week SHALL start on Monday at 00:00 UTC. Each row SHALL show its
week, its inspection kind, the Inspections started, their cost, the false positive share, and the confirmed fixed
share. The section's read SHALL go through `isAllowed(user, "admin:console")`.

#### Scenario: One inspection kind shows twelve rows

- **GIVEN** the inspection kinds are `performance` alone and the time is 12:00 UTC on Thursday 2026-12-03
- **WHEN** an admin opens the Inspections section
- **THEN** the table holds 12 rows for `performance`, from the week of 2026-11-30 back to the week of 2026-09-14

#### Scenario: A week with no Inspection still has its row

- **GIVEN** no Inspection started in the week of 2026-11-09
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row shows 0 Inspections started, a cost of 0 dollars, and no share in either share column

#### Scenario: A non-admin cannot read the section

- **WHEN** a visitor or a user who is not an admin requests the Inspections section's data
- **THEN** the visitor gets 401, the user gets 403, and no Inspection, cost, or Inspection Finding Event is read

### Requirement: A week's row counts the Inspections started and their cost

A row's Inspections started SHALL count the Inspections of its inspection kind that started in its UTC week, whatever
started them and whatever their status. A row's cost SHALL be the cost of those Inspections, shown in dollars. A
scheduled check that wrote no Inspection row SHALL count nowhere. An Inspection whose Topic was deleted SHALL still
count. A Fix Prompt SHALL add nothing, because it costs nothing.

#### Scenario: Two Inspections in one week

- **GIVEN** two `performance` Inspections that started in the week of 2026-11-30 and cost 2100 and 2300 cents
- **WHEN** an admin opens the Inspections section
- **THEN** the row for `performance` and the week of 2026-11-30 shows 2 Inspections started and a cost of 44 dollars

#### Scenario: A failed Inspection counts as started

- **GIVEN** an Inspection that started in a week and failed after it recorded 900 cents
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row counts it among the Inspections started and its 900 cents in the cost

#### Scenario: An Inspection that failed at its pin counts as started with no cost

- **GIVEN** an Inspection whose pin found the repository archived, so it ended `failed` with nothing spent
- **WHEN** an admin opens the Inspections section
- **THEN** its week's row counts it among the Inspections started and adds nothing to the cost

#### Scenario: A scheduled check that started nothing is not counted

- **GIVEN** a scheduled inspection Topic whose default branch commit has not changed, so the sweep wrote no
  Inspection row
- **WHEN** an admin opens the Inspections section
- **THEN** no row counts an Inspection or a cost for that check

#### Scenario: A Fix Prompt adds no cost

- **GIVEN** a week in which members read twelve Fix Prompts and no Inspection started
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row shows a cost of 0 dollars

#### Scenario: A deleted Topic's Inspection stays in its week

- **GIVEN** an Inspection of 2300 cents that started in the week of 2026-11-16, and its Topic deleted a week later
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-11-16 still counts the Inspection and its 2300 cents

#### Scenario: The podcast episode's cost is not in the row

- **GIVEN** an Inspection that cost 2100 cents, whose podcast episode and topic video cost 240 cents on their own
  rows
- **WHEN** an admin opens the Inspections section
- **THEN** the Inspection adds 21 dollars to its week's cost, and the 240 cents count as Podcast Episode cost

### Requirement: The false positive share counts by the week an Inspection Finding was first reported

A row's false positive share SHALL be, of the Inspection Findings of its inspection kind first reported in its UTC
week, the share whose current status is `dismissed` with the dismissal reason `falsePositive`, whatever week the
dismissal fell in. It SHALL be a number from 0 to 1, shown as a whole percent. The week SHALL be read from the
finding's first `reported` Inspection Finding Event. A finding restored after its dismissal SHALL not count as
dismissed.

#### Scenario: Two of ten findings were false positives

- **GIVEN** ten Inspection Findings first reported in the week of 2026-11-16, of which two were later dismissed as
  `falsePositive` and one as `wontFix`
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-11-16 shows a false positive share of 20%

#### Scenario: A later dismissal counts in the week of the first report

- **GIVEN** an Inspection Finding first reported in the week of 2026-11-16 and dismissed as `falsePositive` in the
  week of 2026-11-30
- **WHEN** an admin opens the Inspections section
- **THEN** the dismissal raises the share of the week of 2026-11-16 and changes nothing in the week of 2026-11-30

#### Scenario: A reopened finding is not reported again

- **GIVEN** an Inspection Finding first reported in the week of 2026-10-19 and reopened by an Inspection in the week
  of 2026-11-23
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among the findings of the week of 2026-10-19 alone

#### Scenario: A restored finding is not a false positive

- **GIVEN** an Inspection Finding dismissed as `falsePositive` and then restored to `open`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among its false positives

#### Scenario: A finding dismissed again as won't fix is not a false positive

- **GIVEN** an Inspection Finding dismissed as `falsePositive`, restored, and then dismissed as `wontFix`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among its false positives

#### Scenario: A week with no findings shows no share

- **GIVEN** a week in which no Inspection Finding of the inspection kind was first reported
- **WHEN** an admin opens the Inspections section
- **THEN** that row's false positive share is empty and does not read 0%

### Requirement: The confirmed fixed share counts by the week an Inspection Finding was first reported

A row's confirmed fixed share SHALL be, of the Inspection Findings of its inspection kind first reported in its UTC
week, the share whose current status is `fixed`, which only an Inspection sets. It SHALL be a number from 0 to 1, shown
as a whole percent. The week SHALL be read from the finding's first `reported` Inspection Finding Event, as for the
false positive share.

#### Scenario: One of four findings is confirmed fixed

- **GIVEN** four Inspection Findings first reported in the week of 2026-10-26, one of which a later Inspection set to
  `fixed`
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-10-26 shows a confirmed fixed share of 25%

#### Scenario: A finding marked fixed is not confirmed

- **GIVEN** an Inspection Finding that a member marked fixed, so its status is `fixedUnverified`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among the confirmed fixed ones

#### Scenario: A finding reopened after it was confirmed fixed does not count

- **GIVEN** an Inspection Finding that one Inspection set to `fixed` and a later Inspection set to `reopened`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among the confirmed fixed ones

#### Scenario: A fix confirmed in a later week counts in the week of the first report

- **GIVEN** an Inspection Finding first reported in the week of 2026-10-26 and set to `fixed` by an Inspection in the
  week of 2026-11-09
- **WHEN** an admin opens the Inspections section
- **THEN** the finding raises the share of the week of 2026-10-26 and changes nothing in the week of 2026-11-09

#### Scenario: A week with no findings shows no confirmed fixed share

- **GIVEN** a week in which no Inspection Finding of the inspection kind was first reported
- **WHEN** an admin opens the Inspections section
- **THEN** that row's confirmed fixed share is empty and does not read 0%

### Requirement: The Inspection Recommendations section lists the Fix Prompt Model Recommendations

The table SHALL show each recommendation’s kind, case, Fix size, position, coding agent, model, Reasoning effort,
note, last editor and save time. Rows for a kind, case and size SHALL follow position order. A row with no editor
SHALL show no name. An empty table SHALL still offer the control to add a row.

#### Scenario: The seeded rows are listed

- **GIVEN** the seven default rows, which `domain-schema` lists, and no admin save
- **WHEN** an admin opens Inspection Recommendations
- **THEN** the card lists two small, two medium and three large recommendations in position order, each
  with its fix effort, its coding agent, its model name, its effort name, and its note
- **AND** each row shows no one as its saver

#### Scenario: A saved row shows who saved it and when

- **GIVEN** an admin saved the Codex row yesterday
- **WHEN** another admin opens the Inspections section
- **THEN** the Codex row shows the first admin's username and yesterday's time

### Requirement: Admins add and edit a Fix Prompt Model Recommendation through the gate

An admin SHALL add a row and edit any field of a row through `isAllowed(user, "admin:console")`. A save SHALL record
the admin as `updated_by_user_id` and the time as `updated_at`, and SHALL show a toast, or an error toast if it fails.
A new coding agent SHALL need one added row and no deploy.

#### Scenario: An admin edits a model name

- **WHEN** an admin changes the Codex row's model name to another label and saves
- **THEN** the row shows the new label, the admin's username, and the time of the save, and a toast says it is saved

#### Scenario: An admin adds a coding agent

- **GIVEN** the seven seeded rows
- **WHEN** an admin adds a row with `performance`, `default`, `large`, position 3, the coding agent Cursor, a model
  name, and an effort name
- **THEN** the card lists the Cursor row after the three `large` rows, and no code or deploy was needed

#### Scenario: A non-admin cannot save a row

- **WHEN** a visitor or a user who is not an admin posts a Fix Prompt Model Recommendation
- **THEN** the visitor gets 401, the user gets 403, and nothing is saved

### Requirement: A Fix Prompt Model Recommendation is validated before it is saved

A save SHALL be checked against the rules of `domain-schema`: an inspection kind from `inspectionKinds`, a case the kind
defines, a fix effort from `inspectionFixEfforts`, a whole number position of 0 or more that no other row of its kind,
case, and fix effort holds, and a coding agent, a model name, and an effort name that are not empty, with an optional
note. A save that breaks a rule SHALL be rejected with a validation error, and the stored rows unchanged.

#### Scenario: A second row for the same position is rejected

- **WHEN** an admin adds a row with `performance`, `default`, `large`, position 0, and the coding agent Codex while a
  stored row holds that inspection kind, case, fix effort, and position
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: An invalid row is rejected

- **WHEN** an admin saves a row with an inspection kind outside `inspectionKinds`, a case other than `default` for
  `performance`, a fix effort outside `inspectionFixEfforts`, a position of -1 or 1.5, or an empty coding agent,
  model name, or effort name
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: One coding agent has two rows

- **WHEN** an admin saves a row at position 4 for Claude Code while positions 0 and 2 already name Claude Code
- **THEN** the row is saved, because a coding agent may be on more than one position

#### Scenario: A note is optional

- **WHEN** an admin saves a row with an empty note
- **THEN** the row is saved with no note

### Requirement: Admins delete a Fix Prompt Model Recommendation through the gate

An admin SHALL delete a row through `isAllowed(user, "admin:console")`. The delete SHALL confirm first and SHALL show a
toast once it is done, or an error toast if it fails. Deleting the position 0 row SHALL be allowed, and so SHALL
deleting every row.

#### Scenario: An admin deletes the fallback row

- **WHEN** an admin confirms the delete of the Claude Code row at position 2
- **THEN** the card does not list it, and a toast says it is deleted

#### Scenario: An admin deletes the position 0 row

- **GIVEN** rows at positions 0, 1, and 2 for `performance`, `default`, and `large`
- **WHEN** an admin confirms the delete of the position 0 row
- **THEN** the card lists the rows at positions 1 and 2, and no row is moved to position 0

#### Scenario: A delete that is not confirmed changes nothing

- **WHEN** an admin opens the delete confirmation and closes it
- **THEN** the row is still listed and no request is sent

#### Scenario: A non-admin cannot delete a row

- **WHEN** a user who is not an admin sends the delete of a row
- **THEN** the api returns 403 and the row is still stored

### Requirement: A saved Fix Prompt Model Recommendation shows on the next read with no deploy

A save or a delete SHALL drop the one minute Redis copy of the table. The Fix Prompt dialog and a `read_fix_prompt`
result each read the table when they are built, as `fix-prompts` rules. So the next one built after a save or a delete
SHALL show the stored rows with no deploy and no restart.

#### Scenario: The dialog shows an edit on its next read

- **GIVEN** a Fix Prompt a member opened last week
- **WHEN** an admin changes the Claude Code row at position 0 to another model name, and the member then opens that
  Fix Prompt again
- **THEN** the dialog's model table shows the new model name

#### Scenario: An MCP result shows an edit on its next call

- **WHEN** an admin saves a row and a client then calls `read_fix_prompt`
- **THEN** the result's model lines hold the saved row

#### Scenario: The position 0 row is deleted

- **GIVEN** an admin deleted the position 0 row, and rows are left at positions 1 and 2
- **WHEN** a member opens a Fix Prompt
- **THEN** the dialog's model table lists the two rows left, in alphabetical order

#### Scenario: Every row is deleted

- **GIVEN** an admin deleted every row
- **WHEN** a member opens a Fix Prompt
- **THEN** the dialog shows the Fix Prompt with no model table

### Requirement: A Fix Prompt Model Recommendation's labels are shown and never sent to a provider

The coding agent, the model name, and the effort name of a row SHALL be labels, shown as an admin wrote them. No model
call SHALL read the table, and no label SHALL be sent to a model provider as a model or an effort. An Inspection SHALL
call its inspection kind's LiteLLM aliases, which no admin edit changes, and a Fix Prompt SHALL call no model. The
labels SHALL come from the table alone and never from a repository or a model.

#### Scenario: An edited label changes no model call

- **GIVEN** an admin changed the position 0 row's model name to a label no provider serves
- **WHEN** the next Inspection starts and a member then opens a Fix Prompt
- **THEN** the Inspection's finding pass calls `health-inspection-performance-full`, the `performance` kind's alias,
  as before, and the Fix Prompt calls no model
- **AND** the dialog shows the label as written

#### Scenario: A label is shown as written

- **WHEN** an admin saves the effort name `extra high`
- **THEN** the dialog and the MCP result each show `extra high`, with no mapping to a provider's effort value
