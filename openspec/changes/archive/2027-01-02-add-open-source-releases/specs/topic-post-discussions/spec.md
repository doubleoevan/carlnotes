# Spec Delta

## MODIFIED Requirements

### Requirement: The first discussion records 15 minutes after the publish

Publishing a Topic Post SHALL start its first discussion 15 minutes after the publish, from the text as it then stands.
The link Topic Post that the app publishes by itself SHALL start none.
Until a Topic Post has any recording, a user who may publish on the Topic SHALL see the card with "Not recorded yet."
and Record, which starts the first recording at once with no hint and outside the month's count of regenerations. A
Topic Post deleted before the wait ends, or one with a recording made or on its way, SHALL record nothing then. A later
edit SHALL leave the recording as it is. The wait SHALL show anyone else no discussion, and a recording on its way its
recording state.

#### Scenario: The wait shows no recording state

- **WHEN** a reader and the author each open a Topic Post five minutes after it was published
- **THEN** the reader sees no discussion card, and the author sees the card with "Not recorded yet." and Record

#### Scenario: A Regenerate during the wait is the only recording

- **WHEN** an editor presses Record five minutes after a publish, and the wait then ends
- **THEN** the editor's recording is made, and the publish starts no second one

#### Scenario: Record is not a regeneration

- **WHEN** a Free user who has regenerated two discussions this month presses Record on a Topic Post with no recording
- **THEN** the recording starts, and the month's count stays 2 of 2

#### Scenario: An edit during the wait reaches the recording

- **WHEN** an author publishes, corrects a paragraph five minutes later, and the wait ends
- **THEN** the discussion is written from the corrected text, and only one recording is made

#### Scenario: An edit after the recording keeps it

- **WHEN** an author corrects a paragraph a day after the first recording
- **THEN** the recording stays as it is until an editor presses Regenerate

#### Scenario: A deleted post records nothing

- **WHEN** an author deletes a Topic Post eight minutes after publishing
- **THEN** no discussion is recorded and nothing is billed for one

#### Scenario: The explainer Topic Post

- **WHEN** the app publishes or updates its link Topic Post on a Skill
- **THEN** no discussion is recorded and nothing is billed for one, and a user who may publish on the Topic sees Record
