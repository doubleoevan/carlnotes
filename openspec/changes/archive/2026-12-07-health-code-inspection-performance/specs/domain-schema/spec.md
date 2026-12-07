# Spec Delta

## ADDED Requirements

### Requirement: The inspection kind is one pg enum

The schema SHALL define `inspection_kind` as a pg enum built from `inspectionKinds` in
`packages/contracts/enums.ts`, which holds `performance`. Every column that stores an inspection kind, on `topics`,
`topic_repositories`, `inspections`, and `fix_prompt_model_recommendations`, SHALL be of that enum, and none SHALL be
free text.

#### Scenario: A value outside the enum is rejected

- **WHEN** a write sets `inspection_kind` to a value that `inspectionKinds` does not hold
- **THEN** the database rejects it

#### Scenario: Every inspection kind column is the one enum

- **WHEN** the schema's `inspection_kind` columns on `topics`, `topic_repositories`, `inspections`, and
  `fix_prompt_model_recommendations` are inspected
- **THEN** each is of the pg enum `inspection_kind`, and none is free text

### Requirement: A Topic records its inspection kind

`topics` SHALL include `inspection_kind`, a nullable column of the `inspection_kind` enum. Null SHALL mean a Topic
that Scans, and every Topic created before this change SHALL read null. A value SHALL mark an inspection Topic and
SHALL be set when the Topic is created. A read that tells an inspection Topic from a Topic that Scans SHALL read this
column and SHALL need no join.

#### Scenario: Existing Topics read null

- **WHEN** the column is added to a database with Topics
- **THEN** every existing Topic's `inspection_kind` is null, and no other column of the row changes

#### Scenario: A new inspection Topic names its kind

- **WHEN** an inspection Topic is created for a Performance inspection
- **THEN** its `inspection_kind` is `performance`

### Requirement: A Topic Repository is the repository of one inspection Topic

The schema SHALL hold `topic_repositories`, one row for each inspection Topic and keyed by the Topic: GitHub's numeric
repository id, the repository's GitHub owner and name, its default branch, and its visibility, each as last read. The
entity SHALL be `TopicRepository` in code, with no `repo` in an identifier.

#### Scenario: An inspection Topic has one Topic Repository

- **WHEN** an inspection Topic is created from a public GitHub repository url
- **THEN** one `topic_repositories` row exists for the Topic, holding the repository's id, GitHub owner, name, default
  branch, and visibility

#### Scenario: A rename changes the stored owner and name alone

- **WHEN** the repository is renamed or transferred on GitHub and is read again
- **THEN** the row keeps its GitHub repository id and stores the new owner and name

### Requirement: An owner has one inspection Topic for each repository and inspection kind

`topic_repositories` SHALL hold a copy of the Topic's owner and of its inspection kind beside the GitHub repository
id. A unique index on those three columns SHALL keep an owner to one inspection Topic for each repository and
inspection kind. The copy exists for that index, because the owner and the kind are columns of `topics`.

#### Scenario: A Topic Repository copies its Topic's owner and inspection kind

- **WHEN** a Performance inspection Topic is created
- **THEN** its `topic_repositories` row holds the Topic's owner and the inspection kind `performance`

#### Scenario: A second Topic for the same repository and kind is rejected

- **WHEN** an owner who has a Performance inspection Topic for a repository inserts another for the same repository
- **THEN** the database rejects the second row with a unique violation

#### Scenario: Two owners inspect the same repository

- **WHEN** two users each create a Performance inspection Topic for the same public repository
- **THEN** both rows are stored, because the unique index includes the owner

### Requirement: A Topic Repository stores its module paths

`topic_repositories.module_paths` SHALL be a nullable `text[]`. Null SHALL mean the whole repository, which a create
that picks no module stores. Otherwise it SHALL hold the picked repository modules as repository-relative folder
paths, sorted, with `.` for the files at the root. No settings column on `topics` SHALL hold them.

#### Scenario: A create with no pick stores null

- **WHEN** an inspection Topic is created for a repository at or under the inspection size limit with no module picked
- **THEN** `module_paths` is null, and a repository module added later is inside what the next Inspection reads

#### Scenario: Picked module paths are stored sorted

- **WHEN** an owner picks the root files and the modules `packages/core` and `apps/api`
- **THEN** `module_paths` is `.`, `apps/api`, and `packages/core`, in that order

### Requirement: A Topic Repository and an Inspection store the measured size

`topic_repositories.inspectable_bytes` SHALL be a non-null `bigint`, the measured size of its module paths, or of the
whole repository if they are null, written at the create and at each pin. `inspections.inspectable_bytes` SHALL be a
nullable `bigint`, the size its pin measured, null until the pin stores it.

#### Scenario: A pin writes both

- **WHEN** an Inspection's pin measures 15,100,000 bytes
- **THEN** the Inspection's `inspectable_bytes` and its Topic Repository's `inspectable_bytes` are both 15,100,000

### Requirement: A Topic Repository records its last inspected commit and its last check

`topic_repositories` SHALL hold `inspected_commit_sha`, the commit SHA of the Topic's last succeeded Inspection, null
until one succeeds, and `commit_checked_at`, a nullable timestamp of when the sweep last read the default branch's
commit for a scheduled inspection Topic and started nothing. A failed Inspection SHALL NOT change
`inspected_commit_sha`.

#### Scenario: A succeeded Inspection stores its commit SHA

- **WHEN** an Inspection of the Topic succeeds
- **THEN** the Topic Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

#### Scenario: A failed Inspection leaves the commit SHA

- **WHEN** an Inspection of the Topic fails
- **THEN** the Topic Repository keeps the `inspected_commit_sha` of the last Inspection that succeeded

#### Scenario: An unchanged commit writes the check time alone

- **GIVEN** a scheduled inspection Topic whose module paths have not changed since its last succeeded Inspection
- **WHEN** the sweep reads the default branch and the commit equals `inspected_commit_sha`
- **THEN** `commit_checked_at` is written and no `inspections` row is

### Requirement: A Topic Repository records its skipped-for-budget notice

`topic_repositories` SHALL include `budget_notice_sent_at`, a nullable timestamp of when the owner was last sent the
notice that a scheduled Inspection was skipped for budget, null until the first one is sent. The sender SHALL read it
to send that notice once a UTC month for a Topic, as `email-delivery` states, because a skipped Inspection writes no
`inspections` row to record it.

#### Scenario: A first skip writes the notice time

- **GIVEN** a scheduled inspection Topic whose `budget_notice_sent_at` is null
- **WHEN** the sweep's budget gate refuses its scheduled Inspection and the notice is sent
- **THEN** `budget_notice_sent_at` holds that time, and no `inspections` row is written

#### Scenario: A second skip in the same UTC month writes nothing

- **GIVEN** a Topic Repository whose `budget_notice_sent_at` is in the current UTC month
- **WHEN** the sweep's budget gate refuses the Topic's scheduled Inspection again a day later
- **THEN** `budget_notice_sent_at` is unchanged

#### Scenario: An unchanged commit leaves the notice time alone

- **WHEN** the sweep reads a scheduled inspection Topic's commit and it equals `inspected_commit_sha`
- **THEN** the budget gate is not asked, and `budget_notice_sent_at` is not written

### Requirement: A Topic Repository records its pause

`topic_repositories` SHALL include `paused_at`, a nullable timestamp, and `pause_reason`, nullable, one of `archived`,
`unavailable`, or `oversized`. Both SHALL be null for a Topic Repository that is not paused, and both SHALL be set for
one that is. `unavailable` SHALL be the one reason for a private repository and a deleted one, which the repository
reader reads as the same not found. No column on `topics` SHALL record the pause.

#### Scenario: An archived repository pauses its Topic Repository

- **WHEN** a pin finds that the repository is archived
- **THEN** the row's `paused_at` is set and its `pause_reason` is `archived`

#### Scenario: The sweep's commit read pauses and writes no Inspection

- **WHEN** the sweep's once-a-day commit read gets not found for a repository that was made private
- **THEN** the row's `paused_at` is set, its `pause_reason` is `unavailable`, and no `inspections` row is written

#### Scenario: A deleted repository stores the same reason as a private one

- **WHEN** a pin gets not found for a repository that was deleted
- **THEN** the row's `pause_reason` is `unavailable`, and no row stores `private` or `deleted` as a reason

#### Scenario: A cleared pause clears both columns

- **WHEN** an editor's check finds that the pause reason no longer holds
- **THEN** `paused_at` and `pause_reason` are both null

### Requirement: An Inspection is one execution at one commit SHA

The schema SHALL hold `inspections`, one row for each Inspection: its Topic, its inspection kind, a trigger of
`creation`, `scheduled`, or `manual`, a status of `running`, `succeeded`, or `failed` with a failure reason, its
stage, its `commit_sha`, null until the pin stores it, when it started, its cost in dollars, whether its finding
pass stopped at its Budget, and `finding_usage`, a nullable `jsonb` of the pass's turns, compactions, and input, cache
read, cache write, and output tokens.

#### Scenario: A Topic's first Inspection

- **WHEN** an inspection Topic is created
- **THEN** an `inspections` row exists for it with the trigger `creation` and the status `running`

#### Scenario: A failed Inspection keeps its reason and its cost

- **WHEN** an Inspection fails during the stage `finding`
- **THEN** its row reads `failed` with the failure reason, and its cost holds what its model calls cost

#### Scenario: A pin that pauses the Topic Repository ends the row failed

- **WHEN** the pin of an Inspection, its workflow's first activity, finds that the repository is archived
- **THEN** the row reads `failed` with a failure reason that names the pause, and its cost is 0

### Requirement: An Inspection's stage is apart from its status

`inspections.stage` SHALL be one of `pinning`, `snapshotting`, `reading`, `finding`, `comparing`, `recording`,
`rendering`, and `done`. The stage SHALL be a column apart from the status: a failed Inspection SHALL keep the last
stage that it reached, and a `succeeded` Inspection SHALL read `rendering` until its topic video is ready or has
failed, as `repository-inspections` states.

#### Scenario: An Inspection that waited out the recording pause keeps its reason

- **WHEN** an Inspection fails after a day of waiting at its recording stage for an admin's recording pause
- **THEN** its row reads `failed` with the failure reason `recordingPaused`, and its stage is `recording`

#### Scenario: A succeeded Inspection may still be rendering

- **WHEN** an Inspection's podcast episode publishes while its topic video is still rendering
- **THEN** its row reads `succeeded` with the stage `rendering`, and the stage reads `done` once the topic video is
  ready or has failed

### Requirement: A Topic has at most one Inspection under way

`inspections` SHALL have a partial unique index on the Topic where the status is `running`, so a Topic never has two
Inspections under way. An insert that conflicts with it SHALL write no row, and the start SHALL return the Inspection
under way, as `repository-inspections` states. A `succeeded` or `failed` row SHALL be outside the index, so a Topic
keeps every earlier Inspection.

#### Scenario: A second start writes no second row

- **GIVEN** an inspection Topic whose Inspection is `running`
- **WHEN** a second start inserts an `inspections` row for that Topic as `running`
- **THEN** the insert conflicts with the partial unique index, and the Topic still has one `running` row

#### Scenario: Two starts a moment apart write one row

- **WHEN** the sweep and a member each start an Inspection of one Topic at the same moment
- **THEN** one insert is written and the other conflicts, so one workflow starts

#### Scenario: A finished Inspection leaves room for the next

- **GIVEN** an inspection Topic whose latest Inspection is `succeeded` or `failed`
- **WHEN** another Inspection of the Topic starts
- **THEN** its `running` row is written, and every earlier row stays

### Requirement: An Inspection writes no Scan

An Inspection SHALL write no `scans` row and SHALL reference none, so nothing that relays or reaps a Scan reads an
Inspection.

#### Scenario: An Inspection writes no Scan

- **WHEN** an Inspection starts, succeeds, or fails
- **THEN** no `scans` row is written for it, so nothing that relays or reaps a Scan reads it

### Requirement: An Inspection copies what it read and who started it

Each `inspections` row SHALL hold a copy of the module paths that it read, the repository's visibility and GitHub
owner as read at that time, the billed user, and `started_by_user_id`, which SHALL be null for an Inspection that the
sweep started. A later change to the Topic Repository SHALL NOT change a stored Inspection. `started_by_user_id` SHALL
be cleared if that account closes, and the row SHALL stay.

#### Scenario: A later pick leaves earlier Inspections alone

- **GIVEN** an Inspection that read the module paths `apps/api` and `packages/core`
- **WHEN** the owner picks other module paths for the Topic Repository
- **THEN** the stored Inspection still holds `apps/api` and `packages/core`

#### Scenario: A member's manual Inspection names both users

- **WHEN** a member of the owning Team starts a manual Inspection
- **THEN** the row's `started_by_user_id` is the member, and its billed user is the Topic's owner

#### Scenario: A scheduled Inspection names no starter

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null

#### Scenario: The member who started it closes their account

- **WHEN** a member who started an Inspection closes their account
- **THEN** the row stays with `started_by_user_id` cleared

### Requirement: An Inspection marks when its Inspection Findings were written

`inspections.findings_written_at` SHALL be a nullable timestamp, null until the comparison writes. It SHALL be set in
the transaction that writes the comparison's Inspection Findings and Inspection Finding Events, so a retry of the
comparison writes nothing twice.

#### Scenario: The comparison sets the mark with its rows

- **WHEN** the comparison of an Inspection commits
- **THEN** `findings_written_at` is set, and the findings and events it wrote exist

#### Scenario: A retry after the commit writes nothing

- **WHEN** the comparison is retried for an Inspection whose `findings_written_at` is set
- **THEN** no Inspection Finding and no Inspection Finding Event is written or changed

### Requirement: An Inspection records its restart

`inspections` SHALL include `restarted_at`, a nullable timestamp, null until the reaper restarts the Inspection's
workflow. The reaper SHALL read it to restart a row once and to fail it the next time, as
`stale-work-reaper` states.

#### Scenario: A new row has no restart

- **WHEN** an `inspections` row is written
- **THEN** its `restarted_at` is null

#### Scenario: A restart by the reaper is recorded on the row

- **WHEN** the reaper restarts an Inspection
- **THEN** that row's `restarted_at` holds the time, and no other row changes

### Requirement: An Inspection Finding is one row for each Topic and fingerprint

The schema SHALL hold `inspection_findings`: the Topic, the fingerprint, and what the finding names, which is the file
path, the symbol name as written, the finding type from its inspection kind's closed list, the start and end lines at
the commit, a one-sentence mechanism, the fix, and an impact of `high`, `medium`, or `low`. The Topic and the
fingerprint SHALL be unique together. The fingerprint SHALL hold the full symbol name as reported and no line number,
as `inspection-findings` states.

#### Scenario: A finding reported by two Inspections is one row

- **WHEN** two Inspections of a Topic report a finding with the same file path, symbol name, and finding type
- **THEN** `inspection_findings` holds one row for that Topic and fingerprint

#### Scenario: A symbol written with and without its class is one row

- **WHEN** one Inspection reports `OrderService.listOrders` and the next reports `listOrders` in the same file with
  the same finding type
- **THEN** the second report is treated as the stored row, as `inspection-findings` states, so the Topic holds one row
  with the fingerprint it was stored under

#### Scenario: A finding that moved ten lines keeps its row

- **WHEN** a later Inspection reports the same finding ten lines lower in its file
- **THEN** the row keeps its fingerprint and stores the new start and end lines

#### Scenario: A duplicate fingerprint is rejected

- **WHEN** an insert writes a second row with a Topic and fingerprint that a row already holds
- **THEN** the database rejects it with a unique violation

#### Scenario: A moved file is a second row

- **WHEN** a later Inspection reports the same symbol and finding type in a file that was moved to another path
- **THEN** a new row is written with its own fingerprint, and the stored row keeps its file path and its fingerprint

#### Scenario: Top-level code is named by the module symbol

- **WHEN** an Inspection reports a finding in top-level code that no function or method encloses
- **THEN** the row's symbol name is `<module>`

#### Scenario: A file holds one module row for a finding type

- **WHEN** top-level code of one file is reported twice with the same finding type
- **THEN** both reports have one fingerprint, so `inspection_findings` holds one `<module>` row for that file and
  finding type

#### Scenario: The entity is never a bare Finding

- **WHEN** the schema's entity, table, and type names are inspected
- **THEN** the entity is `InspectionFinding` and its table `inspection_findings`, and `findings` still holds a Scan's
  Findings alone

### Requirement: An Inspection Finding stores its focus line and an optional fix sketch

`inspection_findings` SHALL include `focus_line`, the line inside the start and end lines where the mechanism is, and
`fix_sketch`, nullable, at most 15 lines of replacement code that the model wrote. Both SHALL be written with the
finding's lines each time an Inspection reports it.

#### Scenario: A finding stores its focus line

- **WHEN** an Inspection reports a finding at lines 40 to 62 whose mechanism is at line 51
- **THEN** the row's `focus_line` is 51

#### Scenario: A finding with no sketch stores null

- **WHEN** an Inspection reports a finding with no `fixSketch`
- **THEN** the row's `fix_sketch` is null

#### Scenario: A later report replaces both

- **WHEN** a later Inspection reports the same fingerprint with another focus line and a `fixSketch`
- **THEN** the row holds the later focus line and sketch

### Requirement: An Inspection Finding stores the fix effort its report judged

`inspection_findings` SHALL include `fix_effort`, nullable, from the `inspection_fix_effort` enum of `small`, `medium`,
and `large`: how much work the finding's fix takes, as its report judged it. Each report of the finding SHALL rewrite it
with the fix. A row that no report judged SHALL hold null, which a Fix Prompt reads as `large`, as `fix-prompts`
states.

#### Scenario: A finding stores its fix effort

- **WHEN** an Inspection reports a finding whose fix effort is `medium`
- **THEN** the row's `fix_effort` is `medium`

#### Scenario: A later report rewrites the fix effort with the fix

- **WHEN** a later Inspection reports the same fingerprint with another fix and the fix effort `small`
- **THEN** the row holds the later fix and `small`

### Requirement: An Inspection Finding stores whether the latest Inspection inspected its file

Each `inspection_findings` row SHALL hold a not inspected mark. The comparison SHALL set it on a stored finding whose
file is in the commit's tree and not in the snapshot, and SHALL clear it once an Inspection's snapshot holds the file
again, as `inspection-findings` states.

#### Scenario: A module dropped from the module paths sets the mark

- **WHEN** an Inspection compares a stored `open` finding whose file is in the commit's tree and not in its snapshot
- **THEN** the row keeps the status `open` and holds the not inspected mark

#### Scenario: The mark is cleared

- **WHEN** a later Inspection's snapshot holds that file again
- **THEN** the row no longer holds the mark

### Requirement: An Inspection Finding stores its status and what last saw it

Each `inspection_findings` row SHALL hold a status of `open`, `fixedUnverified`, `fixed`, `dismissed`, or `reopened`,
which is `open` when the row is first written, and a dismissal reason of `wontFix` or `falsePositive`, set on a
dismissed finding. It SHALL also hold the Inspection that first reported it, the Inspection and commit SHA that last
saw it, a hash of the symbol's lines as last seen, and the note that a reopening wrote. No status of new SHALL be
stored.

#### Scenario: A first report is open

- **WHEN** an Inspection reports a finding that the Topic has no row for
- **THEN** the row is written with the status `open` and that Inspection as the one that first reported it

#### Scenario: A dismissal stores its reason

- **WHEN** a member dismisses an Inspection Finding as a false positive
- **THEN** the row's status is `dismissed` and its dismissal reason is `falsePositive`

#### Scenario: A reopening stores its note

- **WHEN** an Inspection at commit `abc1234` reports a finding that a member marked fixed on 2026-12-03
- **THEN** the row's status is `reopened` and its note reads "marked fixed on 2026-12-03, still present at abc1234"

#### Scenario: New is derived from the first Inspection

- **WHEN** a read asks which findings are new to an Inspection
- **THEN** it returns the rows that this Inspection first reported and reads no stored status of new

### Requirement: Inspection Finding Events record every status change

The schema SHALL hold `inspection_finding_events`, one row for each change to an Inspection Finding: the finding, a
kind of `reported`, `markedFixed`, `confirmedFixed`, `reopened`, `dismissed`, or `restored`, the user or the
Inspection that caused it, the commit SHA, the reason, and when it happened. A user's event SHALL hold the commit SHA
of the Topic's latest succeeded Inspection. Rows SHALL never be updated. A user reference SHALL be cleared if that
account closes, and the event SHALL stay.

#### Scenario: A member's mark is an event with its user

- **WHEN** a member marks an Inspection Finding fixed
- **THEN** an event of kind `markedFixed` is written with that user, no Inspection, and the commit SHA of the Topic's
  latest succeeded Inspection

#### Scenario: An Inspection's confirmation is an event with its Inspection

- **WHEN** an Inspection sets a finding to `fixed`
- **THEN** an event of kind `confirmedFixed` is written with that Inspection and its commit SHA, and no user

#### Scenario: A dismissal's event holds the reason

- **WHEN** a member dismisses an Inspection Finding as a false positive
- **THEN** the `dismissed` event's reason is `falsePositive`

#### Scenario: The event outlives the member's account

- **WHEN** a member who dismissed an Inspection Finding closes their account
- **THEN** the event stays with its user reference cleared, and the week's counts still include it

### Requirement: Fix Prompt Model Recommendations are one ordered list for each kind, case, and fix effort

The schema SHALL hold `fix_prompt_model_recommendations`: `inspection_kind`, `case_name`, `fix_effort`, `position`,
`coding_agent`, `model_name`, `effort_name`, an optional `note`, `updated_at`, and `updated_by_user_id`. The rows of
one inspection kind, case, and fix effort SHALL be one list in order of position, as the admin console shows it, and
those four columns SHALL be unique together. `fix_effort` SHALL default to `large`. A Fix Prompt sorts the lines, as
`fix-prompts` states.

#### Scenario: A list reads in position order

- **WHEN** the rows of the `performance` kind, the `default` case, and the `large` fix effort are read
- **THEN** they return in position order, the position 0 row first

#### Scenario: Two rows never share a position

- **WHEN** an insert writes a second row with an inspection kind, case, fix effort, and position that a row already
  holds
- **THEN** the database rejects it with a unique violation

#### Scenario: Each fix effort is its own list

- **WHEN** the `performance` and `default` rows hold Claude Code at position 0 for `large` and at position 0 for
  `small`
- **THEN** both rows are stored, because the fix effort is part of the unique index

#### Scenario: One coding agent holds two positions of a list

- **WHEN** the `performance`, `default`, and `large` list holds Claude Code at position 0 and Claude Code again at
  position 2
- **THEN** both rows are stored, because the coding agent is no part of the unique index

### Requirement: A recommendation's labels are stored as written

`coding_agent`, `model_name`, and `effort_name` SHALL be labels stored as written, with no enum behind them and no
list of them in TypeScript. `updated_by_user_id` SHALL name the admin who last saved the row and SHALL be cleared if
that account closes, and the row SHALL stay.

#### Scenario: A new coding agent is one row

- **WHEN** an admin adds a row with a `coding_agent` label that no other row holds
- **THEN** the row is stored at the next position of its list, with no migration and no code change

#### Scenario: The row outlives the admin who saved it

- **WHEN** the admin who last saved a row closes their account
- **THEN** the row stays with `updated_by_user_id` cleared

### Requirement: A recommendation's case name comes from its inspection kind

`fix_prompt_model_recommendations.case_name` SHALL be a name from the list of cases that its inspection kind defines
in code. The `performance` kind SHALL define `default` alone. A later inspection kind SHALL add its own case names
with no change to the table.

#### Scenario: Performance has the default case alone

- **WHEN** the cases of the `performance` inspection kind are read
- **THEN** the list is `default`

#### Scenario: A case name outside the kind's list is refused

- **WHEN** a save writes a `performance` row whose `case_name` is not `default`
- **THEN** the save is refused and no row is written

### Requirement: The migration seeds three Fix Prompt Model Recommendations for large fixes

The complete migration sequence for `fix_prompt_model_recommendations` SHALL leave these three rows once, each of the inspection
kind `performance`, the case `default`, and the fix effort `large`, in this order. A later deploy SHALL never overwrite
an admin's edit.

| Position | Coding agent | Model name | Effort name | Note |
|---|---|---|---|---|
| 0 | Claude Code | Fable 5.2 | high | null |
| 1 | Codex | GPT-6.2 Astra | high | null |
| 2 | Claude Code | Opus 5.5 | high | without Fable access |

#### Scenario: The table holds the large rows after the migration

- **WHEN** the migration runs against a database without the table
- **THEN** the table's `large` rows are exactly those three, with Claude Code and Fable 5.2 at position 0

#### Scenario: A later deploy keeps an admin's edit

- **GIVEN** an admin who changed the Codex row's `model_name`
- **WHEN** the next release deploys
- **THEN** the row still holds the admin's value

### Requirement: Small and medium fixes have two recommendations each

The Performance defaults SHALL use low reasoning effort for small fixes, medium for medium fixes and high for
large fixes. An upgrade SHALL preserve administrator edits, including changes to the effort or note.

#### Scenario: The medium rows after the migration

- **WHEN** the migrations finish on a new database
- **THEN** positions 0 and 1 hold Claude Code with Sonnet 5.5 and Codex with GPT-6.2 Sol, both at medium

#### Scenario: The small rows after the migration

- **WHEN** the migrations finish on a new database
- **THEN** positions 0 and 1 hold Claude Code with Haiku 5.5 and Codex with GPT-6 Luna, both at low

### Requirement: A Podcast Episode names its kind and its Inspection

`episodes` SHALL include `kind`, `scan` or `inspection`, not null and defaulting to `scan`, and a nullable
`inspection_id` under a unique index, so an Inspection has at most one Podcast Episode. A read that tells the kinds
apart SHALL read `kind`, never which columns are null. Deleting an Inspection SHALL clear it on its Podcast Episode
row, which stays.

#### Scenario: Existing Podcast Episodes read scan

- **WHEN** the column is added to a database with Podcast Episodes
- **THEN** every existing row's `kind` is `scan` and its `inspection_id` is null

#### Scenario: An Inspection has one Podcast Episode

- **WHEN** the recording of an Inspection's Podcast Episode is retried for an Inspection that already has a row
- **THEN** no second row is created

### Requirement: An inspection podcast episode stores its visuals apart from its script

`episodes` SHALL include `inspection_visuals`, a nullable jsonb column, null for a `scan` row and written when an
inspection podcast episode publishes. It SHALL hold the diagram stills' D2 text, each chapter's highlights, the code
stills' lines, and each `fixSketch`, as `inspection-topic-videos` states. It SHALL be a column apart from the script,
so a read of the script holds none of it, and no route SHALL return it.

#### Scenario: Existing Podcast Episodes read null

- **WHEN** the column is added to a database with Podcast Episodes
- **THEN** every existing row's `inspection_visuals` is null

#### Scenario: An inspection podcast episode stores its visuals at publish

- **WHEN** an inspection podcast episode publishes
- **THEN** its `inspection_visuals` holds the D2 text of each diagram still, each chapter's highlights, the lines of
  each code still, and each `fixSketch`

#### Scenario: The script holds no visual

- **WHEN** the stored script of an inspection podcast episode is read
- **THEN** it holds no D2 text, no code line, and no `fixSketch`

### Requirement: A Podcast Episode's kind limits which reference it names

A check on `episodes` SHALL hold that a `scan` row names no Inspection and an `inspection` row names no Scan. Either
reference MAY be null after a delete, so the check SHALL require neither.

#### Scenario: A row that names the other kind's reference is rejected

- **WHEN** an insert writes an `inspection` row with a Scan, or a `scan` row with an Inspection
- **THEN** the database rejects it with a check violation

#### Scenario: A row whose reference was deleted passes the check

- **WHEN** the Inspection of an `inspection` row is deleted
- **THEN** the row stays with the kind `inspection`, no Inspection, and no Scan, and the check holds

### Requirement: An inspection chapter names an Inspection Finding and no Resource

`episode_chapters.resource_id` SHALL be nullable, and the table SHALL include a nullable `inspection_finding_id`,
cleared if the Inspection Finding is deleted. A chapter of a `scan` Podcast Episode SHALL still name its Resource. A
chapter of an `inspection` Podcast Episode SHALL name no Resource and no Finding, and its finding chapters SHALL each
name their Inspection Finding. `source_url` SHALL stay not null.

#### Scenario: A finding chapter names its Inspection Finding

- **WHEN** an inspection podcast episode publishes with a chapter that narrates an Inspection Finding
- **THEN** the chapter row holds that `inspection_finding_id`, no Resource, no Finding, and as its source url the
  GitHub permalink of the code still's shown lines at the pinned commit

#### Scenario: An architecture chapter names no finding

- **GIVEN** an Inspection with no Inspection Finding to narrate
- **WHEN** its podcast episode publishes its one architecture chapter
- **THEN** the row holds no Inspection Finding and no Resource, and its source url is empty

#### Scenario: A Scan's chapter is unchanged

- **WHEN** a Podcast Episode of a Scan publishes
- **THEN** each chapter row names its Resource and holds no `inspection_finding_id`

### Requirement: A deleted Topic keeps its Inspections with the Topic cleared

Deleting a Topic SHALL keep its `inspections` rows with the Topic cleared, as a Scan's and a Podcast Episode's rows
are kept, so their cost stays in the owner's month and in the admin's weeks. It SHALL delete the Topic Repository and
the Inspection Findings with their Inspection Finding Events.

#### Scenario: A deleted inspection Topic keeps its cost rows

- **WHEN** an inspection Topic with two Inspections and five Inspection Findings is deleted
- **THEN** the two `inspections` rows remain with no Topic, each with its cost, its inspection kind, and its billed
  user

#### Scenario: Everything else of the Topic is deleted

- **WHEN** that inspection Topic is deleted
- **THEN** its Topic Repository, its Inspection Findings, and their Inspection Finding Events are gone

#### Scenario: Its checkpoint objects are deleted

- **WHEN** that inspection Topic is deleted
- **THEN** the finding pass's checkpoint objects of the Topic are deleted, as `inspection-findings` states

#### Scenario: The kept rows still count in spend

- **WHEN** the owner's monthly spend and the admin console's week are read after the Topic is deleted
- **THEN** both still include the cost of the Topic's Inspections

#### Scenario: Its Podcast Episodes keep their rows

- **WHEN** an inspection Topic with a published Podcast Episode is deleted
- **THEN** the Podcast Episode row remains with no Topic and still names its Inspection, its chapters remain with
  their titles and source urls and no Inspection Finding, and its cost still counts in the month's spend

### Requirement: Inspection rows that bill a user go with the account

Deleting a user SHALL delete the `inspections` rows that bill them, as it deletes the Podcast Episode rows that bill
them. An Inspection that the user started on another owner's Topic SHALL stay, with `started_by_user_id` cleared.

#### Scenario: Closing the owner's account deletes the rows that bill them

- **WHEN** the owner of an inspection Topic closes their account
- **THEN** the Topic is deleted through the Topic delete, and the `inspections` rows that bill the owner are deleted
  with the `users` row

#### Scenario: A member's Inspection on another owner's Topic stays

- **WHEN** a member who started an Inspection on another owner's Topic closes their account
- **THEN** the row stays with its billed user and with `started_by_user_id` cleared

### Requirement: Deleting a Topic or an account deletes no snapshot

Deleting a Topic and closing an account SHALL delete no snapshot and SHALL schedule none for deletion. A snapshot is
stored once for a repository, a commit SHA, and module paths, and Topics that inspect one repository share it. No
table and no column SHALL track a snapshot or a read of one, because the sweep's 90 day rule reads the object's own
last modified time. That rule and an `unavailable` pause, both of which `repository-inspections` states, SHALL be the
only things that delete a snapshot.

#### Scenario: A deleted inspection Topic leaves its snapshots

- **WHEN** an inspection Topic whose two Inspections each stored a snapshot is deleted
- **THEN** both snapshots stay in object storage, and no pending deletion names them

#### Scenario: Another Topic still reads a shared snapshot

- **GIVEN** two inspection Topics for one repository whose Inspections read the same snapshot of commit `abc1234`
- **WHEN** one of the two Topics is deleted
- **THEN** the other Topic's Inspection at `abc1234` still reads the snapshot

#### Scenario: No table tracks a snapshot

- **WHEN** the schema's tables and columns are inspected
- **THEN** none holds a snapshot's key, the time it was written, or a time it was read

#### Scenario: A closed account leaves its snapshots

- **WHEN** the owner of an inspection Topic closes their account
- **THEN** no snapshot is deleted with the account

### Requirement: The change includes the inspection migrations

The change SHALL include generated migrations that add `enterprise` to the `plan` enum, create the `inspection_kind` and
`inspection_fix_effort` enums, add `topics.inspection_kind`, `episodes.kind`, `episodes.inspection_id` with its check,
`episodes.inspection_visuals`, and `episode_chapters.inspection_finding_id`, make `episode_chapters.resource_id`
nullable, create each table that this delta adds, and seed the model recommendations. They SHALL rewrite no existing
row and need no backfill.

#### Scenario: The migrations create every inspection table

- **WHEN** the migrations run against a database at the current schema
- **THEN** `topic_repositories`, `inspections`, `inspection_findings`, `inspection_finding_events`, and
  `fix_prompt_model_recommendations` exist with their references and unique indexes

#### Scenario: The migrations apply to an existing database

- **WHEN** the migrations run against a database with users, Topics, Podcast Episodes, and chapters
- **THEN** no user's plan changes, every Topic's `inspection_kind` is null, every Podcast Episode's `kind` is `scan`
  and its `inspection_visuals` is null, and every chapter keeps its Resource

## MODIFIED Requirements

### Requirement: A Podcast Episode's chapters join it to Findings

The schema SHALL persist a Podcast Episode's chapters in `episode_chapters`: the Podcast Episode, the chapter's
position, the Finding that it narrates, that Finding's Resource, the chapter's title and source url, its start and end
times, and a user's rating of the chapter. A chapter's Finding SHALL be cleared if the Finding is deleted, and the
chapter SHALL keep its Resource, title, source url, and rating. Chapters SHALL be written only when their Podcast
Episode publishes. The Finding and the Resource are those of a chapter of a Scan's Podcast Episode. A chapter of an
inspection podcast episode SHALL name neither, as the requirement "An inspection chapter names an Inspection Finding
and no Resource" states.

#### Scenario: A filtered-out Finding leaves its chapter

- **WHEN** a Scan filters out a Finding that a published Podcast Episode narrated
- **THEN** the chapter remains with its title, its source url, and its Resource, and with no Finding

#### Scenario: A failed render has no chapters

- **WHEN** a Podcast Episode fails before publishing
- **THEN** no chapter rows exist for it

### Requirement: Podcast Episode is one recorded audio episode of a Topic

The schema SHALL persist a Podcast Episode in `episodes`: the Topic that it belongs to, the user that it bills, the Scan
that started it, a status of `recording`, `published`, `failed`, or `removed`, a failure reason, a title, a description,
a season, an episode number, the audio's object key, byte size, and duration, the speech model, the cost in dollars, the
checked script, when it published, and whether it was recorded as a short Podcast Episode. A Scan SHALL have at most
one Podcast Episode. A Podcast Episode's Topic, season, and number SHALL be unique together. Deleting a Topic SHALL
clear the Topic on its Podcast Episode rows instead of deleting them, the way a deleted Topic's Scans keep their spend
history. Deleting a user SHALL delete the Podcast Episode rows that bill them. The hosts' names SHALL NOT appear in the
schema. Every Podcast Episode created before this change SHALL read as not short. An inspection podcast episode SHALL
name the Inspection that started it and no Scan, as the requirement "A Podcast Episode names its kind and its
Inspection" states.

#### Scenario: A removed Podcast Episode keeps its row

- **WHEN** a Podcast Episode is removed by its Topic's owner or an admin
- **THEN** its row stays with the status `removed`, its season, its number, and its cost, and with no audio key, no
  script, and no chapters

#### Scenario: A replaced Podcast Episode keeps its chapters

- **WHEN** a later short Podcast Episode of the same Topic replaces a short Podcast Episode
- **THEN** the replaced row stays with the status `removed`, its season, its number, its cost, and its chapters, and
  with no audio key and no script

#### Scenario: A Scan has one Podcast Episode

- **WHEN** an episode workflow is retried for a Scan that already has a Podcast Episode row
- **THEN** no second row is created

#### Scenario: A deleted Topic's Podcast Episodes keep their spend

- **WHEN** a Topic with published Podcast Episodes is deleted
- **THEN** its Podcast Episode rows remain with no Topic, and their cost still counts in the month's spend

#### Scenario: Two Podcast Episodes never share a number

- **WHEN** two Podcast Episodes of one Topic publish in the same season
- **THEN** their numbers differ

#### Scenario: An inspection podcast episode names no Scan

- **WHEN** an inspection podcast episode's row is written
- **THEN** it holds the kind `inspection` and its Inspection, and it names no Scan

### Requirement: Users carry a billing plan

The `users` table SHALL carry a `plan` column, not null, defaulting to `free`, backed by a `plan` enum of `free`,
`plus`, `premium`, and `enterprise` — the entitlement axis from the roles-and-plans decision. The plan SHALL drive the
per-user entitlements resolved by the gate. The column SHALL be a projection of the user's active Billing
Subscription, kept in sync from Stripe webhooks: a user with no active billing subscription SHALL read `free`. The
`enterprise` value SHALL be added to the enum without rewriting an existing row, and the same enum SHALL back the plan
on `billing_subscriptions` and on an admin plan change.

#### Scenario: The plan defaults to free

- **WHEN** a user row is inserted without a plan
- **THEN** `plan` is `free`

#### Scenario: The plan projects the active billing subscription

- **WHEN** a user's active Billing Subscription changes or is cleared
- **THEN** the webhook updates `users.plan` to the derived plan, `free` when no active row remains

#### Scenario: An Enterprise subscription projects enterprise

- **WHEN** a user's active Billing Subscription is for the Enterprise plan
- **THEN** `users.plan` is `enterprise`, and the row's own plan column holds the same value
