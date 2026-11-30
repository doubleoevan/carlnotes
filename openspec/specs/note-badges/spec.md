# note-badges Specification

## Purpose
Show unread note edits and comments that the current user may see, and clear them consistently after acknowledged reads on web and mobile.

## Requirements

### Requirement: A note has two separate unread counts

Every note the user may see SHALL report an unread edit count and an unread comment count as two
separate numbers. The unread edit count SHALL be one for a note whose content changed since the user
last read it and zero otherwise, so a note counts once however many times or by however many people it
was edited. The unread comment count SHALL be the number of comments written on the note since the
user last read it, excluding the user's own comments and excluding deleted ones.

#### Scenario: A note edited by a teammate counts one edit

- **WHEN** another user edits a note the user has already read, however many times
- **THEN** that note reports one unread edit, not one per edit and not one per editor

#### Scenario: Comments count individually

- **WHEN** two teammates write three comments between them on a note the user has already read
- **THEN** that note reports three unread comments, separately from its edit count

#### Scenario: A user's own writing never counts

- **WHEN** a user edits a note and writes a comment on it
- **THEN** that note reports no unread edit and no unread comment to that user

#### Scenario: A deleted comment stops counting

- **WHEN** a comment written since the user last read the note is deleted
- **THEN** it no longer counts toward that note's unread comments

### Requirement: Reading a note clears its counts

A successful note open on either client SHALL clear its local counts and submit a server read record. Other clients
SHALL reflect that record on their next successful refresh. Notes SHALL retain the last editor, exclude that editor
from unread edit counts, and count never-read notes by others as unread. Failed opens or acknowledgements SHALL NOT
persist a false read or permanently hide counts.

#### Scenario: Opening a note clears it

- **WHEN** a user opens a note showing unread edits and comments
- **THEN** both of that note's counts go to zero and its badges stop showing

#### Scenario: The last editor is not badged for their own edit

- **WHEN** a user edits a note without having opened it in this session
- **THEN** that note reports no unread edit to that user, whatever their read time says

#### Scenario: A never-read note counts

- **WHEN** a user who has never opened a note, and did not write it, can see it
- **THEN** that note reports one unread edit
- **AND** existing notes are not backfilled as read

#### Scenario: A note fails to open

- **WHEN** a note read fails
- **THEN** its counts remain and no read record is submitted

#### Scenario: Mobile reading clears web counts

- **WHEN** a user opens a note on mobile and the server accepts the read record
- **THEN** the note row and Topic rollup clear locally, and the same account's web badges clear on their next successful refresh
- **AND** reading on web clears mobile counts through the reciprocal refresh path

#### Scenario: An acknowledgement fails

- **WHEN** the note opens but its read acknowledgement fails
- **THEN** tentative suppression is removed or retried while that note remains open, and no durable false read is recorded

### Requirement: Counts obey note visibility

A count SHALL include only notes the requesting user may see, resolved by the same rules that gate
reading a note. A visitor SHALL be given no counts at all.

#### Scenario: A private note badges only its owner

- **WHEN** a user other than the owner loads a page holding an unread private note
- **THEN** that note contributes nothing to any count they are shown

#### Scenario: A visitor gets nothing

- **WHEN** a signed-out visitor loads a page that shows badges for a signed-in user
- **THEN** no note badge renders

### Requirement: Counts roll up to a page and its every mention

A page's unread count SHALL be the sum of the unread edit and comment counts of every note on it
the user may see. That sum SHALL show on the topic title, on the team title, on the profile, and
beside a team in the teams menu and the teams index.

#### Scenario: A topic title sums its notes

- **WHEN** a topic holds one note with an unread edit and another with two unread comments
- **THEN** the topic title shows a badge of three

#### Scenario: The teams menu shows a team's own sum

- **WHEN** a team holds notes with unread edits or comments
- **THEN** that team's option in the teams menu shows the sum beside the team's name

### Requirement: An unread badge is outline where a mention badge is filled

The note badge SHALL render outlined and the chat mention badge SHALL render filled, both through one
shared count pill so they match in size and shape. Where both appear for one page they SHALL sit
next to each other without changing the layout of the option or title holding them.

#### Scenario: The two badges sit together

- **WHEN** a page has both unread notes and chat mentions waiting
- **THEN** an outline note badge and a filled mention badge render side by side, matched in size and shape

#### Scenario: A count over nine is shortened

- **WHEN** a badge's count is more than nine
- **THEN** it reads "9+", the same way the mention badge already does

### Requirement: A note badge's tooltip names what is waiting

Hovering an unread note badge SHALL list what is waiting in it: each note by name, the topic or team
holding that note, and whether the note was edited, took comments, or both. The list SHALL fold to a
remaining count past the same number of lines the mention badge's tooltip lists.

#### Scenario: The tooltip names the note and its page

- **WHEN** a user hovers a badge covering a note edited on one topic and commented on in one team
- **THEN** each line names that note, the topic or team holding it, and what changed in it

#### Scenario: A long list folds

- **WHEN** more notes are waiting than the tooltip lists
- **THEN** the remaining ones read as a count on a final line

### Requirement: Native note counts match web presentation

Mobile SHALL show separate unread edit/comment information on note rows and the combined count on rendered Topic titles and the Tasting Notes section. The menu button SHALL sum the unread note changes with the unread chat mentions and waiting invitations as the web's avatar does, the Profile item SHALL sum the topics' notes with their chats, and the Teams item SHALL sum the teams' own, as the web menu does. Count copy, outline treatment, and abbreviation SHALL match web. Accessible text and a press or long-press explanation SHALL expose the same details that web supplies by hover. Native Team pages SHALL use the same note counts and controls.

#### Scenario: A Topic has edits and comments waiting

- **WHEN** one Topic note has one unread edit and another has two unread comments
- **THEN** the Topic and section show three, and each note row identifies its own waiting changes

#### Scenario: A count exceeds nine

- **WHEN** more than nine changes are waiting
- **THEN** the compact badge reads "9+" and its accessible explanation retains the actual count

#### Scenario: The menu sums the notes

- **WHEN** a Topic note has one unread edit and a Team note has one unread comment
- **THEN** the menu button shows 2, the Profile item shows 1, the Teams item shows 1, and a long press on each lists
  the notes by name under a "notes" heading

### Requirement: Badge refresh belongs to the active account

Both clients SHALL refresh note badges through the shared badge poll and immediately after recording the user's own
read. Note badges SHALL have no separate timer. Mobile SHALL refresh on foregrounding, reconnection, and each active
polling interval. Failed reads SHALL retain confirmed counts. A session exit or replacement SHALL clear the old
account's badges and discard its late responses.

#### Scenario: A user changes accounts during a poll

- **WHEN** account A's badge response arrives after account B signs in
- **THEN** no count, note name, or Topic name from A appears for B

#### Scenario: A refresh fails

- **WHEN** mobile loses connectivity or a badge request fails
- **THEN** known counts remain until a successful refresh confirms different values

#### Scenario: New changes arrive after a read

- **WHEN** another user edits or comments after the read record was accepted
- **THEN** the next refresh can show those changes and an old local suppression does not hide them indefinitely

#### Scenario: The note badges ride the badges poll

- **WHEN** the badges poll runs in a signed-in tab or in the foregrounded app
- **THEN** the note badges refresh from the badges read, and no separate note badges request is sent on a timer
