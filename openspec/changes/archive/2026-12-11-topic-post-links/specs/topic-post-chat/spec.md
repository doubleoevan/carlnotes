# Spec Delta

## MODIFIED Requirements

### Requirement: A Topic Post chat turn reads the post and its shared Comments

A Topic Post chat turn SHALL give the model the Topic Post's title and text and the Topic Post's Comments that are
shared with Carl and Vienna, each fenced as untrusted data. For a link Topic Post the text SHALL be its link, its
domain, its summary, and its note, and never its page text. It SHALL read no unshared Comment and no shared Comment by
an author under an admin block or in a block with the user. An answer that draws on a Comment SHALL credit its author by
username.

#### Scenario: Carl answers what people said

- **WHEN** a user asks what readers made of the Topic Post and one shared Comment exists
- **THEN** the answer draws on that Comment and names its author's username

#### Scenario: An unshared Comment is not read

- **WHEN** a Topic Post has only unshared Comments
- **THEN** the chat turn's context holds the Topic Post and no Comment

#### Scenario: A link Topic Post's chat holds no page text

- **WHEN** a user asks about a link Topic Post whose page text is stored
- **THEN** the chat turn's context holds the Topic Post's link, domain, summary, and note, and no sentence of the page
  text
