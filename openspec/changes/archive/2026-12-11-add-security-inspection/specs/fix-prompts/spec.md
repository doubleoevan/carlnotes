# Spec Delta

## ADDED Requirements

### Requirement: A Security Fix Prompt is test first, by the testFirst shape

Security's one case, `default`, SHALL name `testFirst`. Every format SHALL give its steps in one order: check that the
weakness still holds, write a test that fails because of it, make the smallest fix, run that test and the affected
tests to show they pass, and report. Code SHALL assemble it from encrypted guidance prepared during the inspection.

#### Scenario: The agent prompt order

- **WHEN** a Security Fix Prompt is built as `agentPrompt`
- **THEN** the failing test step comes before the fix step, the passing test step follows the fix and the report step
  is last

#### Scenario: The weakness moved or is gone

- **WHEN** a coding agent follows the first step at changed code
- **THEN** the step tells it to find the named code as it is now and to say so and stop if the weakness no longer holds

#### Scenario: A committed secret

- **WHEN** the issue is `hardcodedSecret`
- **THEN** the steps also tell the team to rotate the credential and read it from configuration, and the prompt holds
  only the redacted value

#### Scenario: Opening costs nothing

- **WHEN** a reader opens, switches format, copies or exports a Security Fix Prompt
- **THEN** no model call, GitHub read or charge happens

### Requirement: The Security GitHub issue format says to track it privately

The `githubIssue` format of a Security Fix Prompt SHALL open, after the untrusted data paragraph, with “Track this in a
private security advisory or a private tracker, not a public issue.” An export has one format, so it has no such line.

#### Scenario: Copy the GitHub issue

- **WHEN** a reader copies a Security issue as `githubIssue`
- **THEN** the private tracking line comes before the issue's fields

### Requirement: Security model lines recommend Claude models alone

Security's Fix Prompt Model Recommendation rows SHALL name Claude Code lines alone. The admin console SHALL refuse a
Security row that names an OpenAI or Fable model.

#### Scenario: The dialog's model table

- **WHEN** a reader opens a Security Fix Prompt
- **THEN** the model table lists only Claude Code lines with Opus

#### Scenario: An admin adds a Codex row

- **WHEN** an admin saves a Security row for Codex
- **THEN** refuse the write and keep the existing rows
