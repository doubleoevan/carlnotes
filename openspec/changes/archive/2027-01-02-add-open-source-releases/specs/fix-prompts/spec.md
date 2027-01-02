# Spec Delta

## MODIFIED Requirements

### Requirement: The model table lists the tested lines alphabetically and is absent with none

Under the Fix Prompt's text the dialog SHALL show the model table under the heading "Recommended model and reasoning
effort", with the columns Coding agent, Model, and Reasoning effort and one row per model line. The rows SHALL be in
alphabetical order by coding agent, then model, then effort, whatever their case, and no header SHALL sort them. A
line's note SHALL follow its model in parentheses. With no model line the table SHALL be absent.

#### Scenario: The seeded Performance rows for a large fix

- **GIVEN** the rows the migration seeds
- **WHEN** a member opens the Fix Prompt of a Performance finding whose fix effort is `large`
- **THEN** the table lists Claude Code with Fable 5.2 at high, Claude Code with "Opus 5.5 (without Fable access)" at
  high, and Codex with GPT-6.3 Astra at high, in that order

#### Scenario: The seeded Performance rows for a small fix

- **GIVEN** the rows the migration seeds
- **WHEN** a member opens the Fix Prompt of a Performance finding whose fix effort is `small`
- **THEN** the table lists Claude Code with Haiku 5.5 and Codex with GPT-6 Luna, both at low

#### Scenario: A new coding agent is one more row

- **WHEN** an admin adds a row for a third coding agent
- **THEN** the table shows that row in its alphabetical place on the next read

#### Scenario: No model line

- **WHEN** the table holds no row for the finding's inspection kind, case, and fix effort
- **THEN** the dialog shows no model table and no heading

#### Scenario: A model recommendation is read after rollout

- **WHEN** a member opens a Fix Prompt on web or mobile
- **THEN** show GPT-6.3 Astra for the default large Performance Codex recommendation and for each default Tech Stack one
- **AND** read the current stored rows, respecting admin changes and keeping Security limited to Claude recommendations
- **AND** leave GPT-6.2 Sol and all other unaffected recommendations unchanged

### Requirement: The copy control copies the Fix Prompt text alone

The copy control SHALL copy the chosen format's text and nothing else: not the commit line and not the model table. It
SHALL copy the format's markdown as the read returned it. It SHALL read "Copied" once the clipboard accepts the text.

#### Scenario: A copy leaves the model table out

- **GIVEN** a Fix Prompt with three model lines
- **WHEN** the member uses the copy control
- **THEN** the clipboard holds the text of the chosen format alone, and the control reads "Copied"

#### Scenario: A copy follows the chosen format

- **WHEN** the member picks `githubIssue` and uses the copy control
- **THEN** the clipboard holds the GitHub issue text

#### Scenario: A copy keeps the raw markdown

- **GIVEN** a Fix Prompt whose fix sketch shows colored as TypeScript on the web
- **WHEN** the member uses the copy control
- **THEN** the clipboard holds the format's markdown unchanged

#### Scenario: A phone copies the prompt of 258 issues

- **GIVEN** an export of 258 issues with about 507,000 characters, opened in Safari on a phone
- **WHEN** the member presses Copy while the prompt's code blocks still get their colors
- **THEN** the clipboard holds the whole prompt, and the control reads "Copied"

### Requirement: Each feature has an accessible Fix Prompt

Each verified adoption SHALL offer both existing formats through the normal read gate. Name its commit, target version,
feature, changes by call site, relevant release notes, manual steps and repository checks. Read model recommendations
from the existing rows on demand.

#### Scenario: Small adoption

- **WHEN** a minor release fits nine sites with no other migration trigger
- **THEN** show scoped edits, with Sonnet 5.5 and GPT-6.3 Astra at medium from the configured rows

#### Scenario: Migration

- **WHEN** a change crosses a major version, touches at least ten sites or replaces a package
- **THEN** request an OpenSpec proposal and approval before applying, with Opus 5.5 and GPT-6.3 Astra at high

#### Scenario: No permission

- **WHEN** a reader can see the Topic but lacks Fix Prompt access
- **THEN** withhold individual and combined Fix Prompts on every client

### Requirement: The issues list offers the export beside its status menu on web and mobile

Whoever passes `fixPrompt:read` SHALL see an `Export prompt` button beside the issues list's status menu while the
list shows an issue. Its dialog SHALL show the count line, the text, and the model table, with Copy, which copies the
whole prompt, beside a save. On the web that is Download, which saves `<topic-slug>-fix-prompt.md`, or Share on a phone
whose share sheet takes the same file. In the mobile app it is Share, which opens the share sheet with the text.

#### Scenario: The web download

- **GIVEN** a member on the web on the page of the Topic `Bean Market performance`
- **WHEN** the member opens the export and presses Download
- **THEN** the browser saves `bean-market-performance-fix-prompt.md` with the prompt's markdown

#### Scenario: The web's share on a phone

- **GIVEN** a member on a phone's browser whose share sheet takes files
- **WHEN** the member opens the export and presses Share
- **THEN** the share sheet opens with the file `bean-market-performance-fix-prompt.md`
- **AND** if the sheet doesn't open, the browser downloads the file instead

#### Scenario: The mobile app's share

- **WHEN** a member in the mobile app opens the export and presses Share
- **THEN** the share sheet opens with the prompt's markdown

#### Scenario: A list that shows no issue

- **GIVEN** an issues list whose filter shows no issue
- **THEN** the list shows no `Export prompt` button

#### Scenario: A visitor sees no export

- **WHEN** a visitor opens an inspection Topic's page
- **THEN** the issues list shows no `Export prompt` button
