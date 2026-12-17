# Spec Delta

## MODIFIED Requirements

### Requirement: The widget route renders a public topic's card

`GET /embed/topics/<topicId>` SHALL render a public topic’s image, name and short description from the page head.
The card SHALL show one **Follow** link, followed by its five newest findings with their titles, Carl’s
relevance lines and chapter pills, film first. The latest Coffee Break film and podcast episode SHALL appear below
in the same two labeled rows as the topic popover. The brand mark SHALL link to CarlNotes on every plan.
The embedded card and both live previews SHALL place **Follow** at the top right beside CarlNotes at every width.

#### Scenario: Follow shares the brand row

- **WHEN** a public widget opens in a narrow, medium or wide frame
- **THEN** **Follow** sits at the right of the CarlNotes header on the same row
- **AND** the linked topic name starts level with the top of the image below the brand row

#### Scenario: The description wraps below the topic image

- **WHEN** the description extends past the bottom of the image
- **THEN** it starts immediately below the title and continues at the left edge beneath the image without a line limit
- **AND** the findings begin below both the text and image, even when the description is absent

#### Scenario: A reader resizes the widget

- **WHEN** the reader widens or narrows the widget while **Follow** has keyboard focus
- **THEN** the same link stays focused at the top right with the same destination
- **AND** exactly one Follow link appears in the document and in the tab order

#### Scenario: A public topic renders its card

- **WHEN** a browser requests `/embed/topics/<topicId>` for a public topic with findings and a published podcast episode
- **THEN** the response is a 200 page with the topic's image, name, Carl's short line, Follow, the five newest
  findings with their relevance lines in a card, and below them the film and podcast episode rows

#### Scenario: A topic with no findings yet

- **WHEN** the widget renders a public topic that has no findings
- **THEN** the card shows Carl's line that the first findings land after the first scan, and no empty table

#### Scenario: A topic with no podcast episode

- **WHEN** the widget renders a public topic with no published podcast episode
- **THEN** the card leaves out the film and podcast episode rows and the findings' chapter pills

#### Scenario: A podcast episode with no film

- **WHEN** the latest podcast episode has no ready film
- **THEN** the card shows the podcast episode's row and no film row

#### Scenario: A finding row has no table columns

- **WHEN** the widget lists its findings
- **THEN** each row shows the title, the relevance line, and the chapter pills, with no header, source, or date

### Requirement: The widget dialog copies a chosen format and theme

The Add Widget option SHALL open a dialog titled **Inspection Widget** for an inspection Topic and **Topic Widget**
for any other Topic. The dialog SHALL offer a theme choice of Auto, Light, and Dark that
starts on Auto above the live widget in the chosen theme, a format choice of HTML, Embed URL, and Prompt that starts
on HTML, the chosen format's text, and a Copy button that confirms a copy only after the clipboard took it.

#### Scenario: The title follows the Topic type on web and mobile

- **WHEN** a user activates Add Widget on a public inspection Topic
- **THEN** the heading reads **Inspection Widget** even when the client does not recognize the Inspection kind
- **AND** a Topic with no Inspection kind opens **Topic Widget**

#### Scenario: The dialog shows the theme above the live widget

- **WHEN** a user activates Add Widget on a public topic
- **THEN** the dialog shows Auto, Light, and Dark above the topic's live widget

#### Scenario: The live widget follows the theme

- **WHEN** the user chooses Dark
- **THEN** the live widget reloads at the widget path with `?theme=dark`

#### Scenario: The dialog opens on Auto and HTML

- **WHEN** a user activates Add Widget on a public topic
- **THEN** the dialog shows Auto and HTML chosen and the HTML snippet with no theme

#### Scenario: Changing the theme rewrites the shown format

- **WHEN** the user chooses Dark and then Prompt
- **THEN** the dialog shows the Prompt holding the HTML snippet with `?theme=dark`

#### Scenario: Copy confirms a copy that happened

- **WHEN** the user activates Copy and the clipboard takes the text
- **THEN** the button reads Copied, and it does not if the clipboard rejected the copy

### Requirement: Web and mobile share one copy dialog

Web and mobile SHALL render the widget dialog from one shared implementation over each app's own controls, and the
mobile share sheet SHALL open it as the web share menu does. The inspection README badge's dialog SHALL be the same
copy dialog on both apps, unchanged for its reader.

#### Scenario: The mobile app opens the same dialog

- **WHEN** a user presses Add Widget in the mobile share sheet of a public topic
- **THEN** the sheet closes and the same dialog opens, with the same choices, formats, and text as on the web

#### Scenario: The README badge dialog is unchanged

- **WHEN** a user opens an inspection's README badge dialog on web or mobile
- **THEN** it shows the same title, line, formats, and Copy as before
