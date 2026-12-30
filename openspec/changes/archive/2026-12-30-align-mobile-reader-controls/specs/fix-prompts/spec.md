# Spec Delta

## MODIFIED Requirements

### Requirement: The Fix Prompt's text renders its markdown in the standard scroll box

The Fix Prompt's text SHALL render its markdown as a chat reply does, in the standard scroll box with headings, lists, and
paragraphs in normal text. In both apps a code block SHALL be bare, with no language header, no copy or download button,
and no outer frame, and the fix sketch SHALL be colored in the Nightshift syntax colors of the language its fence names.

#### Scenario: A fix sketch of a TypeScript file on the web

- **GIVEN** a Fix Prompt whose fix sketch's fence names TypeScript
- **WHEN** a member opens it on the web
- **THEN** the sketch is colored as TypeScript in the Nightshift syntax colors, with no language header, no copy or
  download button, and no outer frame
- **AND** its headings, lists, and paragraphs read in normal text inside the scroll box

#### Scenario: A fix sketch of a file of no known language

- **WHEN** a sketch's file extension names no language that `toCodeBlockLanguage` in `packages/contracts/codeBlockLanguages.ts`
  knows
- **THEN** its fence names no language, and its code shows bare and uncolored

#### Scenario: The same Fix Prompt in the mobile app

- **WHEN** a member opens it in the mobile app
- **THEN** its markdown renders through the app's chat renderer in the scroll box, and a TypeScript sketch has the same colors and bare presentation as on web

### Requirement: Carl's chat replies on the web color their code blocks as a Fix Prompt's fix sketch is

Both apps SHALL color standalone code blocks in Carl's replies with the syntax colors of the named language or
alias. Unknown and unnamed languages SHALL stay plain. The header SHALL offer Copy and Download on web and Copy
and Share on mobile. Actions SHALL carry only the code.

#### Scenario: A chat reply with a TypeScript block

- **WHEN** Carl's chat reply holds a code block that names TypeScript
- **THEN** on the web its code is colored in the Nightshift syntax colors, under its language header with its copy and
  download buttons

#### Scenario: A streaming reply on mobile

- **WHEN** a reply starts a ts fence and sends code before the closing fence
- **THEN** the app shows the code in TypeScript colors and preserves its text for Copy and Share
