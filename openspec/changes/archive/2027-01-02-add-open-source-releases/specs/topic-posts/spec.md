# Spec Delta

## MODIFIED Requirements

### Requirement: Published Topic Posts join the Topic's Scan context

A Scan's review context SHALL include the Topic's published Topic Posts after its attachments, newest first, each under
its title and cut at the length an attachment is read to, with the cut marked: a written Topic Post's text, and a link
Topic Post's summary and note, never its page text. They SHALL sit inside the review context's existing length limit
and its untrusted data fence. A draft, a deleted Topic Post and the
link Topic Post that the app publishes by itself SHALL never be included.

#### Scenario: A post steers the next Scan

- **WHEN** a Topic's owner publishes a Topic Post and the Topic's next Scan scores a page
- **THEN** the scoring context holds the Topic Post's title and text inside the fence

#### Scenario: A long post is cut

- **WHEN** a Topic Post's text is longer than the attachment read length
- **THEN** the context holds its text up to that length and a mark that it was cut

#### Scenario: A link Topic Post steers with its summary and note

- **WHEN** a Topic's next Scan follows the publish of a link Topic Post whose summary is written
- **THEN** the scoring context holds the Topic Post's title, its summary, and its note, and no sentence of the page text

#### Scenario: The explainer Topic Post publishes

- **WHEN** the app publishes or updates its link Topic Post on a Skill or on Open Source Releases
- **THEN** the review context and its hash stay the same, and no page is reviewed again because of it

### Requirement: A Topic Post starts as a draft that only its author reads

A new Topic Post SHALL be a draft, unpublished and readable by its author alone. A draft on an Inspection SHALL be
readable only while its author may open that Inspection. A draft SHALL be saved with the version its editor opened at,
and a save against a newer version SHALL be rejected as a conflict that names the version. Only the author edits a Topic
Post, so the editor SHALL then save its words again once at the named version, with no notice. A draft SHALL appear in
no list, count, news, or model context.

#### Scenario: A draft survives a second device

- **WHEN** an author saves a draft on the web and opens the Topic in the mobile app
- **THEN** the draft shows there, to the author alone, with the saved words

#### Scenario: The Topic's owner cannot read a member's draft

- **WHEN** the Topic's owner asks for a team member's draft
- **THEN** the request is answered as for a Topic Post that does not exist

#### Scenario: A stale save is a conflict

- **WHEN** an author saves a draft from a tab that opened it before another save
- **THEN** the api rejects the save as a conflict, and the editor saves its words again at the newer version and shows
  no notice

#### Scenario: A draft on a closed Inspection

- **WHEN** an author asks for their draft on an Inspection that they can't open any more
- **THEN** the request is answered as for a Topic Post that does not exist, and the draft stays stored
