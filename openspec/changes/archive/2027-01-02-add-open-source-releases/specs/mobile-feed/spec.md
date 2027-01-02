# Spec Delta

## MODIFIED Requirements

### Requirement: The reading pages preserve the web toolbar and Topic cards

Home and Topic screens SHALL show the web search bar with Filters, Sort, and page actions. Home SHALL show Tags and New
Topic. The Topic page SHALL preserve the web card order and Nightshift styling in one native scroll area. Unfinished
native workflows SHALL state their web destination before opening it.

#### Scenario: A user searches from Home

- **WHEN** the user enters at least two characters and submits the search
- **THEN** the app searches the existing API with the active filters, shows loading/error/empty states, and opens Topic
  results natively

#### Scenario: A user browses a Topic page

- **WHEN** the user scrolls below the Findings of an ordinary Topic
- **THEN** Topic roast, Artisanal Blend, available podcast episodes, Brew diary, Tasting notes, and Similar topics
  remain available in the web’s order

#### Scenario: A user browses a Skill

- **WHEN** the user opens a Skill Topic on mobile
- **THEN** show New discoveries, Specs, Configuration, Checkpoints with Notebook, and Skill notes in the same order as
  web
- **AND** put the published Skill immediately below New discoveries and keep the same glow behind 💻 in the Notebook
  title
- **AND** match the Update button, running messages and separate update and note counts on web, with Release notes
  inside Notebook
- **AND** keep the podcast and related Topics in their usual positions when available
