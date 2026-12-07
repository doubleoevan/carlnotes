# Spec Delta

## ADDED Requirements

### Requirement: An inspection Topic's edit form leaves out the Scan fields

The `repository-inspections` capability states what the edit form of an inspection Topic offers. Each requirement of
this capability that describes the prompt field, the Sources, the attachments, the frequency, or the max results in the
editor SHALL apply to a Topic that is not an inspection Topic, on the web and in the mobile app. An inspection Topic's
form shows its own schedule field.

#### Scenario: The Scan fields are absent from an inspection Topic's edit form

- **WHEN** the owner opens the edit form of an inspection Topic
- **THEN** the form shows no prompt field, no Sources, no attachments, and no Max results select, and its schedule
  field offers Monthly alone

#### Scenario: A Topic that is not an inspection Topic keeps its form

- **WHEN** the owner opens the edit form of a Topic that is not an inspection Topic
- **THEN** the form shows the prompt, the frequency, the Sources, and the Max results select as before

### Requirement: A save refuses a change to an inspection Topic's prompt, frequency, max results, or Sources

The api SHALL refuse an update that changes an inspection Topic's prompt, frequency, max results, or Sources, and SHALL
write nothing of that update. Code writes its prompt, its frequency is never read, and it has no Sources. An update of
its name, visibility, scheduled time and day, Team, image, or tags SHALL apply through the gate as any Topic's does. The
MCP `edit_topic` tool and the chat's Topic Tools SHALL get the same refusal for the same change.

#### Scenario: A prompt change is refused

- **WHEN** the owner of an inspection Topic sends an update that holds a new prompt and a new name
- **THEN** the api refuses the update, and the Topic's prompt and name are as they were

#### Scenario: A frequency or max results change is refused

- **WHEN** the owner of an inspection Topic sends an update that changes its frequency or its max results
- **THEN** the api refuses the update and writes nothing

#### Scenario: A Source is refused

- **WHEN** the owner of an inspection Topic sends an update whose source list holds an rss Source
- **THEN** the api refuses the update, and the Topic still has no Sources

#### Scenario: A new scheduled time and day apply

- **WHEN** the owner of an inspection Topic sends a settings edit of its scheduled time and day alone
- **THEN** the api applies it, and the Topic's next scheduled Inspection follows the new time and day

#### Scenario: A rename with new tags applies

- **WHEN** the owner of an inspection Topic sends an update that changes its name and its tags alone
- **THEN** the Topic has the new name and tags, and its prompt, its Topic Repository, and its schedule are as they were

#### Scenario: An AI Agent's edit is refused the same way

- **WHEN** an AI Agent calls `edit_topic` with a new prompt for an inspection Topic its user owns
- **THEN** the tool returns the refusal, and the Topic's prompt is as it was

## MODIFIED Requirements

### Requirement: Topic creation is capped per user
The api SHALL create a topic owned by the current user from the same validated payload as an update, inserting its
invitees and sources, capped at the caller's billing-plan topic limit (Free 3, Plus 10, Premium 25, Enterprise 25) —
the cap counts owned topics, so deleting one frees a slot. Requests past the cap SHALL be rejected, and the modal's
staged attachments SHALL upload against the new topic's id after creation. An inspection Topic SHALL count as an owned
topic, so it takes a slot and a create past the limit is rejected whichever kind of Topic it would make.

#### Scenario: A create past the topic cap is rejected
- **WHEN** a user already holding as many topics as their plan allows submits another
- **THEN** the api rejects it and no topic is created

#### Scenario: An Enterprise user's limit is Premium's
- **WHEN** a user on the Enterprise plan who owns 25 Topics submits another
- **THEN** the api rejects it and no topic is created

#### Scenario: An inspection Topic takes a slot
- **GIVEN** a user on the Enterprise plan who owns 24 Topics and one inspection Topic
- **WHEN** the user submits another Topic
- **THEN** the api rejects it and no topic is created

### Requirement: Deletion is its own confirmation dialog
The 🗑 icon SHALL open a small confirmation dialog separate from the edit modal, with the copy "Delete this topic?
'{name}' and its {N} findings and {M} scans go with it." and Keep it / Delete topic (destructive) buttons. Confirming
SHALL delete the Topic through the api authorized by `isAllowed(user, "topic:delete", topic)` — the owner or an admin
(rows cascade, stored attachment objects best-effort deleted) — and return the user to the homepage.

An inspection Topic's action menu SHALL say "Delete inspection", and its dialog SHALL count the Topic's Inspection
Findings and its Inspections and read "Delete this inspection? '{name}' and its {N} findings and {M} inspections go with
it." with Keep it / Delete inspection, in both apps. Which of its rows the delete keeps is the `domain-schema` rule.

#### Scenario: Delete confirms and navigates home
- **WHEN** the owner confirms the delete dialog
- **THEN** the Topic and its dependents are gone and the app navigates to the homepage

#### Scenario: An admin can delete any Topic
- **WHEN** an admin confirms deletion of a Topic they do not own
- **THEN** the gate allows it and the Topic and its dependents are gone

#### Scenario: An inspection Topic's dialog counts its findings and its inspections
- **GIVEN** an inspection Topic named "Shop Performance" with six Inspection Findings and two Inspections
- **WHEN** the owner picks "Delete inspection" in its action menu
- **THEN** the dialog reads "Delete this inspection? 'Shop Performance' and its 6 findings and 2 inspections go with
  it.", and it names no scans

### Requirement: Editing starts with a choice between the form and Carl
The Edit topic option in a Topic page's actions menu SHALL open a dialog with two choices, editing the Topic in the form
or editing it with Carl, and the second SHALL open the panel on the user's private chat about the Topic, unless the
Topic is an inspection Topic. The option SHALL stay limited to a user who may edit the Topic.

An inspection Topic has no private chat panel, so its Edit topic option SHALL open the edit form with no choice between
the form and Carl.

#### Scenario: An editor chooses Carl
- **WHEN** the owner picks Edit topic and then editing it with Carl
- **THEN** the dialog closes and the panel opens on the private chat about this Topic

#### Scenario: An editor chooses the form
- **WHEN** the owner picks Edit topic and then editing it themselves
- **THEN** the edit modal opens pre-filled with the Topic's fields

#### Scenario: An inspection Topic's edit opens the form
- **WHEN** the owner of an inspection Topic picks Edit topic
- **THEN** the edit form opens pre-filled with the Topic's name, visibility, Team, image, and tags
- **AND** no dialog offers a choice between the form and Carl
