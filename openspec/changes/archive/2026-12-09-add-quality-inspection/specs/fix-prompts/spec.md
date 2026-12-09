# Spec Delta

## MODIFIED Requirements

### Requirement: Code builds two formats from one Inspection Finding

For Naming and comments, return both formats for each of the two prompts in one read. Code SHALL build two formats from the finding's stored fields: `agentPrompt`, which is the default, and `githubIssue`.
One read SHALL return both, so a change of format SHALL send no second read and SHALL cost nothing.

#### Scenario: The dialog opens on the agent prompt

- **WHEN** a member opens a Fix Prompt
- **THEN** the text shown is the `agentPrompt` format

#### Scenario: A change of format is free

- **GIVEN** a Fix Prompt shown as `agentPrompt`
- **WHEN** the member picks `githubIssue`
- **THEN** the GitHub issue text shows with no second read and no charge

### Requirement: One dialog with a single Prompt tab shows a Fix Prompt on web and mobile

Within Prompt, show separate Rule and Sweep copy controls for paired guidance. One shared `FixPromptDialog` SHALL show a Fix Prompt in both apps, in a dialog on the web and a sheet in the mobile
app. Its tab row SHALL be drawn from a list of tabs that holds Prompt alone and SHALL be absent while Prompt is the only
tab, so a later tab is one entry and no change to the dialog's layout.

#### Scenario: The web dialog

- **WHEN** a member opens a Fix Prompt on the web
- **THEN** a dialog shows the Fix Prompt with no tab row

#### Scenario: The mobile app's sheet

- **WHEN** a member opens the same Fix Prompt in the mobile app
- **THEN** a sheet shows the same parts in the same order, from the same shared component

#### Scenario: A second entry in the list shows a tab row

- **WHEN** the dialog is drawn from a list of tabs that holds Prompt and one more entry
- **THEN** a tab row shows two tabs in both apps, and the Prompt tab's parts are unchanged

### Requirement: The export builds one agent prompt from every issue of the list's statuses

Quality Fix all SHALL keep the same 500-issue limit and dialog, omit uninspected issues and preserve each pair as one item in the default severity ranking. `GET /api/topics/:topicId/fix-prompt` SHALL build one agent prompt from at most 500 findings of the issues list's
statuses, every status if none, in the list's order, with no model call and no read of GitHub. The prompt SHALL open
with the untrusted data paragraph and the shape's steps once, then each finding under its numbered heading with its
fields and its quoted sketch. It SHALL return `issueCount`, `text`, and `modelLines`, and charge nothing.

#### Scenario: A member exports the open issues

- **GIVEN** an inspection Topic with 148 `open` and `reopened` findings, and the issues list's default filter
- **WHEN** a member opens the export
- **THEN** the read returns one agent prompt of 148 issues, the most severe first, and the model lines
- **AND** no model is called, GitHub is not read, no row is written, and nothing is charged

#### Scenario: A stop goes on to the next issue

- **WHEN** a member's coding agent reads the export
- **THEN** the prompt's opening tells the agent to take the steps for each issue in turn, and to go on to the next
  issue if a step says to stop

#### Scenario: The filter names the export's issues

- **GIVEN** an issues list filtered to `Fixed`
- **WHEN** a member opens the export
- **THEN** the prompt holds the findings an Inspection confirmed fixed alone

## ADDED Requirements

### Requirement: Quality chooses steps from the verified fix

Each Quality issue SHALL export in agent prompt and GitHub issue formats from encrypted guidance prepared during inspection. Keep existing permission checks, quoted evidence and current recommendation rows. Opening, copying or exporting SHALL require no model call, GitHub read or charge. Local fixes use plain steps. Coordinated multi-file changes ask for an OpenSpec proposal before edits.

#### Scenario: A split

- **WHEN** the fix separates several responsibilities
- **THEN** name each destination, what moves, the callers and imports to update, and verification steps

#### Scenario: A coordinated change

- **WHEN** a move, cycle break or concept rename spans files
- **THEN** produce an OpenSpec change prompt with scope and acceptance criteria in either format

### Requirement: Rule and sweep remain individually usable

One Naming and comments issue SHALL provide two independently copyable Fix Prompts in either format. Use `## Rule` and `## Sweep` as parser markers, in that order. Copy Rule copies instructions to change the written convention. Copy Sweep copies instructions to apply it within this module. The rule prompt targets the appropriate AGENTS.md or code-style skill in repository style. Keep the pair together in that order in exports and count one issue.

#### Scenario: A cross-file rename

- **WHEN** a sweep changes a public concept across several files
- **THEN** retain the rule prompt and make the sweep an OpenSpec change prompt listing consumers

### Requirement: A missing module guide includes a draft

For a qualifying module missing AGENTS.md, the prepared Fix Prompt SHALL include a draft grounded in module notes and authorized Codebase Takeaways, citing actual files for ownership, entry points, applicable commands and rules. Never invent commands or create files automatically.

#### Scenario: Incomplete notes

- **WHEN** a command cannot be verified
- **THEN** omit the unsupported command and retain the supported draft
