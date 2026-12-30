## MODIFIED Requirements

### Requirement: The Tasting Notes section renders on topic pages and individual team pages only

The Tasting Notes section SHALL render on topic pages and on individual team pages, and nowhere else. The section header SHALL read "Tasting notes" on an ordinary Topic, "Skill notes" on a Skill, the capitalized kind followed by "notes" on an Inspection, and "Team notes" on a team page. The section SHALL be expanded by default on every load. On the topic page the section SHALL sit at the bottom of the right column, below the topic settings.

#### Scenario: The section appears expanded on a topic page

- **WHEN** a user opens an ordinary Topic page
- **THEN** the section renders expanded without any interaction, headed "Tasting notes"

#### Scenario: The section appears expanded on a team page

- **WHEN** a user opens an individual team page
- **THEN** the section renders expanded without any interaction, headed "Team notes"

#### Scenario: No Tasting Notes section elsewhere

- **WHEN** a user opens a page that is neither a topic page nor an individual team page
- **THEN** no Tasting Notes section renders

### Requirement: Note copy follows the product voice

The section header SHALL read "Tasting notes" on an ordinary Topic, "Skill notes" on a Skill, the capitalized kind followed by "notes" on an Inspection, and "Team notes" on a team page. An empty section SHALL invite writing with "Write a note on \<page\>." where \<page\> is the page’s name. An empty note SHALL show the placeholder "TODO: a note about \<page\>." Toasts raised by note actions MAY have Carl personality in the body per the Persona and Voice guidance. Keep visibility tooltip copy verbatim.

#### Scenario: An empty section invites writing

- **WHEN** a user who may create notes opens a page whose Tasting Notes section has no visible notes
- **THEN** the section shows a card reading "Write a note on \<page\>." with the page's name substituted, which opens the create flow

#### Scenario: An empty note names its page

- **WHEN** a user with edit access opens a note with no content
- **THEN** the editor's placeholder reads "TODO: a note about \<page\>." with the page's name substituted

#### Scenario: Verbatim copy is not rewritten for voice

- **WHEN** any visibility tooltip renders
- **THEN** its text matches the specified copy exactly
