# Spec Delta

## ADDED Requirements

### Requirement: A copy that the browser refuses shows its text

Every copy control on the web SHALL go through one helper. The copy SHALL start within the press, also if its text still
loads. If the browser refuses the clipboard, the helper SHALL copy through the page, also inside an open dialog. If the
browser refuses that too, a dialog SHALL show the whole text, selected, to copy by hand. The control SHALL read "Copied"
only after the browser took the text.

#### Scenario: Safari refuses the clipboard inside a dialog

- **GIVEN** an open dialog with a copy control, in a browser that refuses the clipboard
- **WHEN** the user presses Copy
- **THEN** the text is copied through the page, the focus returns to the control, and it reads "Copied"

#### Scenario: A browser refuses every copy

- **WHEN** the browser refuses the clipboard and the copy through the page
- **THEN** the dialog "That didn’t copy" shows the whole text, selected, above whatever is open
- **AND** closing it returns to what was open

#### Scenario: An invite link is created by the press

- **WHEN** a user presses Copy link for an invite that the server still creates
- **THEN** the copy starts within the press and takes the link once it is created
- **AND** nothing is copied if the server creates none

### Requirement: No style rule slows down every change of a page in Safari

No style sheet of the web SHALL place a pseudo-class for a child's place, such as `:last-child`, inside a `:has()` that
stands before a sibling combinator. Safari checks such a rule against the whole page after each change of it.

#### Scenario: A long Fix Prompt gets its colors

- **WHEN** Safari on a phone colors about 5,000 words of an export, one change of the page for each
- **THEN** no style rule adds a check of the whole page to these changes, and the export reacts to a press

#### Scenario: A new rule breaks this

- **WHEN** a style sheet of the web gets such a rule
- **THEN** a test fails and names the file and the selector

## MODIFIED Requirements

### Requirement: A card section's count sits beside its title where the cards do not fill the row

On the web, an open section of cards whose cards do not fill one row of its grid SHALL show its count right after its
title instead of at the far right: with one card where the grid has two columns or more, and with two cards where it
has three. A closed section, a section whose cards fill the row, and every section on a phone's single column, SHALL
keep the count at the far right.

#### Scenario: Apply the count rule across card rows

- **WHEN** the web renders a card row such as Coffee Break cinema
- **THEN** The rule SHALL hold for every web card row, the topic page's Coffee Break cinema
included, and SHALL come from the one Nightshift module that also holds the card grid's columns.

#### Scenario: One film on a wide screen

- **WHEN** a user opens the home on a wide screen with one film in Featured films
- **THEN** "1 film" sits right after the "Featured films" title, above the one card

#### Scenario: A closed section keeps the far right

- **WHEN** a user closes a section of one card on a wide screen
- **THEN** its count moves back to the far right of the title row

#### Scenario: Three cards fill the row

- **WHEN** a user opens the home on a wide screen with twelve topics in Featured topics
- **THEN** "12 topics" sits at the far right of the title row

#### Scenario: A phone keeps the far right

- **WHEN** a user opens the home on a phone with one film in Featured films
- **THEN** "1 film" sits at the far right of the title row

#### Scenario: Two films on the topic page

- **GIVEN** a Topic with two ready films
- **WHEN** a user opens its topic page on a desktop, where the card grid has three columns
- **THEN** "2 films" sits right after Coffee Break cinema's theme song credits, and on a tablet's two columns it sits
  at the far right
