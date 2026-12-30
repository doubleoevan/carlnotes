# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: The mobile app keeps plain code blocks and their languages`
- TO: `### Requirement: The mobile app colors code blocks and keeps their languages`

## MODIFIED Requirements

### Requirement: The mobile app colors code blocks and keeps their languages

The iOS and Android Topic Post readers SHALL use the web reader’s language choices and Nightshift syntax colors in both themes. Code SHALL remain selectable and wrap within the card. The native editor SHALL keep each block’s language and each image’s alt text on save, without saving highlight markup.

#### Scenario: A reader opens a post with Auto blocks

- **WHEN** a post has untagged code and prose examples
- **THEN** each block uses the same language and token colors as on web, and a weak guess leaves the text plain

#### Scenario: A reader opens a named block

- **WHEN** a TypeScript block contains indentation, a multiline comment, a blank line and escaped HTML
- **THEN** the reader preserves the characters and line breaks, displays the HTML literally and colors the comment on both lines

#### Scenario: A reader opens a plain post

- **WHEN** a post has no code or only Plain text blocks
- **THEN** the reader loads no highlighter and gives the code no syntax colors

#### Scenario: A mobile edit keeps the language

- **WHEN** an author edits the text of a post with a TypeScript code block in the mobile app and saves
- **THEN** the stored code block still holds `data-language="typescript"`
