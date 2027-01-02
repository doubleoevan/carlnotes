# Spec Delta

## MODIFIED Requirements

### Requirement: The list holds only the notes the visibilities allow

The listed notes SHALL be: the user's own private notes, team notes when the user is a member of a team holding the page
(the team itself for a team page; an owning or holding team for a topic), and public notes for everyone including
visitors. Another user's private note SHALL never appear or be readable, except to an admin, who lists every note on the
page so the ones they moderate are reachable. The notes of an Inspection SHALL stay closed to an admin who can't open
it.

#### Scenario: A member sees own private, team, and public notes

- **WHEN** a member of a team holding the page loads the Tasting Notes section
- **THEN** the table lists their own private notes, the page's team notes, and its public notes, and no one else's
  private notes

#### Scenario: A visitor sees public notes only

- **WHEN** a visitor loads the Tasting Notes section on a page with private, team, and public notes
- **THEN** only the public notes list

#### Scenario: An admin asks for the notes of a closed Inspection

- **WHEN** an admin asks for the notes of an Inspection that they can't open
- **THEN** the answer is that of a missing page

### Requirement: Visibility permissions govern each note

A private note SHALL be visible and editable by its owner only. A team note SHALL be visible and editable by every
member of a team holding the page. A public note SHALL be visible to everyone and editable by the page owner and
members of a holding team; all other signed-in users and all visitors SHALL get the body rendered read-only, SHALL see
its comment thread, and SHALL NOT be able to comment. Renaming follows edit access; changing a note's visibility SHALL
be its owner's alone, and a visibility change SHALL be limited to visibilities the owner may create in. Deleting a
note SHALL be its owner's or an admin's. An admin SHALL read and delete every note whatever its visibility, including
on a page they could not otherwise open, so that no note is beyond moderation; an admin SHALL NOT thereby gain edit
access or the owner's visibility change. An admin SHALL reach the notes of an Inspection that they can't open only
through a report. All permission checks SHALL be enforced server-side; client-side state is presentation only. Deleting
a note SHALL remove it with its comments and read records.

#### Scenario: Another user cannot read someone's private note

- **WHEN** a request for a private note arrives from a user who is neither its owner nor an admin
- **THEN** the server rejects it

#### Scenario: A non-member cannot edit a public note

- **WHEN** a signed-in user who is neither the page owner nor a member of a holding team attempts to write a public
  note
- **THEN** the server rejects the write and the client shows the body read-only with the thread and no composer

#### Scenario: Only the owner changes visibility or deletes

- **WHEN** a team member who does not own a team note attempts to change its visibility or delete it
- **THEN** the server rejects the change, while their content edits remain accepted

#### Scenario: An admin reads and deletes any note

- **WHEN** an admin opens a page holding another user's private note, including a page their own membership would not
  open
- **THEN** the note lists, reads, and deletes for them, while its visibility stays the owner's to change

#### Scenario: An admin writes no note of somebody else

- **WHEN** an admin who doesn't own a private or team note, and is in no Team that holds the page, sends a change of it
- **THEN** the server rejects the change

#### Scenario: A reported note on a closed Inspection

- **WHEN** a reader reports a note on an Inspection that the admin can't open
- **THEN** the report shows the admin the note's text, and the admin can delete the note from the report
