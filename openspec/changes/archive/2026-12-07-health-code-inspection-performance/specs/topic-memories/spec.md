# Spec Delta

## MODIFIED Requirements

### Requirement: Readers and authorized raters use the Journal

The Journal SHALL read one page of active topic memories at a time. It SHALL show numbered claims with the most recently
added claims first across pages. A displayed duplicate group SHALL use its earliest saved date among eligible rows. The
Topic's owner MAY rate a topic memory, and so MAY a leader of the team that owns the Topic while the owner is an active
member of it. A team that only holds a share of the Topic SHALL NOT rate. A rating SHALL count only while its rater may
still rate. A count of a Journal's groups SHALL read only the rows that can join a group.

An inspection Topic SHALL have no Journal. An Inspection SHALL write no Topic Memory, and the inspection Topic's page
SHALL show its Binder button in the place of the Journal button on web and Expo.

#### Scenario: A newly added claim appears first

- **WHEN** a reader opens the Journal after Carl adds a claim
- **THEN** the claim appears ahead of older entries, including those from more recent brews or with positive feedback
- **AND** later evidence for an existing group does not advance its position ahead of a newly added claim

#### Scenario: A Topic has no topic memories

- **WHEN** a reader opens a Topic that is not an inspection Topic and has no visible topic memories, including a Topic
  with no Scans
- **THEN** the Brew diary SHALL show the Journal button and a count of zero on web and Expo
- **AND** opening the Journal SHALL show an empty state in Carl's voice

#### Scenario: The owner provides feedback

- **WHEN** the owner or a leader of the owning team submits a rate-limited rating and optional note together
- **THEN** the rater's saved note returns when they reopen the topic memory
- **AND** the Journal and MCP show the stored claim. Other readers cannot see the rating note.
- **AND** a thumbs-down rejects the topic memory when the note is blank or keeps it as a correction when it contains
  text
- **AND** the note is saved on one line
- **AND** a thumbs-down with a blank note rejects every statement of the fact that the Journal shows as one

#### Scenario: The owner reaches the saved topic memory limit

- **WHEN** an owner or team lead rates another active topic memory after reaching the former threshold of thirty
  endorsements
- **THEN** the Journal SHALL save the rating and its optional note
- **AND** the rater SHALL be able to see and edit that feedback on reopening the Journal, including for a topic memory
  outside Carl’s ranked prompt selection

#### Scenario: A guest opens a private Topic's Journal

- **WHEN** the caller lacks permission to read the Topic
- **THEN** the caller cannot get its topic memories or submit feedback

#### Scenario: A leader of a team that only holds a share

- **WHEN** a leader of a team that shares a public Topic rates one of its topic memories
- **THEN** the rating SHALL be refused and the Journal SHALL show that person no rating control

#### Scenario: A rater loses the role

- **WHEN** a leader who rated a topic memory becomes a member, or the Topic's owner leaves the owning team
- **THEN** that leader's rating SHALL stop counting as a correction, as a saved mark, and in every prompt and search
- **AND** it SHALL count again if the leader may rate again

#### Scenario: A newer statement joins a rated fact

- **WHEN** a later Scan adds a statement that the Journal groups with one the caller rated
- **THEN** the Journal SHALL show the caller's own rating and note on that fact, under the id of the statement they
  rated
- **AND** a correction on any statement of the fact SHALL mark the fact and reach Carl's prompts

#### Scenario: An inspection Topic has no Journal button

- **GIVEN** an inspection Topic whose Inspections reported six Inspection Findings
- **WHEN** a reader opens the Topic's page on web or Expo
- **THEN** the page SHALL show the 📙 Binder button and no Journal button
- **AND** the Topic SHALL hold no Topic Memory

## ADDED Requirements

### Requirement: The Binder's field notes are rated like topic memories

An inspection Topic's Binder SHALL show its active field notes under "Field Notes 🔍". The Journal's raters SHALL rate
them with the same thumbs and notes. A thumbs-down with no note SHALL reject the field note, and a thumbs-down note
SHALL show it as a correction. The next Inspection SHALL read the raters' notes and SHALL NOT write a rejected note
again. MCP reads SHALL show no rating controls.

#### Scenario: The owner rejects a field note

- **GIVEN** an inspection Topic whose Binder holds the field note "Jobs run through worker/jobs.ts."
- **WHEN** its owner gives the field note a thumbs-down with no note
- **THEN** the Binder SHALL no longer show it
- **AND** the next Inspection's field notes pass SHALL read it as rejected and SHALL NOT add it again

#### Scenario: A leader corrects a field note

- **WHEN** a leader of the owning team gives a field note a thumbs-down with the note "Jobs run through
  worker/queue.ts."
- **THEN** the Binder SHALL show the field note as a correction
- **AND** the next Inspection SHALL read the field note with the correction in its place

#### Scenario: A visitor reads the Binder

- **WHEN** a visitor opens a public inspection Topic's Binder
- **THEN** the Binder SHALL show its field notes with no rating controls
