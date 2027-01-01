# Spec Delta

## ADDED Requirements

### Requirement: A verdict depends on the guide lines that its judge was shown

A guide is a written rule file of the repository, such as AGENTS.md or a skill. A Quality verdict SHALL depend on the
judged file, on every file linked to it, and on each guide up to the last line that its judge was shown. A guide that
was shown whole, or whose lines the judge asked for, SHALL count as a whole file. The lines after the last shown one and
a guide without a shown line SHALL NOT make the verdict outdated.

#### Scenario: A changed line that the judge was shown

- **GIVEN** a verdict whose judge was shown the first 33 lines of `AGENTS.md`
- **WHEN** a small Inspection follows a change of line 2
- **THEN** ask the lead again

#### Scenario: A changed line after the shown ones

- **GIVEN** a verdict whose judge was shown the first 33 lines of `AGENTS.md`
- **WHEN** a small Inspection follows a change of line 34 and of nothing else
- **THEN** carry the verdict over without a request

#### Scenario: A changed guide that the judge was never shown

- **GIVEN** a verdict whose judge was shown no line of `.agents/skills/write-docs/SKILL.md`
- **WHEN** a small Inspection follows a change of that skill and of nothing else
- **THEN** carry the verdict over without a request

#### Scenario: A new written rule for an unchanged file

- **GIVEN** an unchanged file in `packages/users` that imports `packages/billing`
- **WHEN** `AGENTS.md` gets a rule after its shown lines that forbids the import
- **THEN** find the lead in the unchanged file and ask it

#### Scenario: A verdict from before this rule

- **GIVEN** a verdict that depends on every guide for its file as a whole
- **WHEN** one of these guides changes
- **THEN** ask the lead again and store the new verdict with the shown lines only

#### Scenario: A rollback

- **GIVEN** a verdict that depends on the first lines of a guide
- **WHEN** an earlier release starts the next Inspection
- **THEN** find a difference and ask the lead again

### Requirement: A changed guide asks for a small Inspection

The rules of a Quality read SHALL name each guide with its folder and not its text. A changed guide SHALL NOT by itself
ask for a full read. An added, moved or removed guide SHALL ask for a full read.

#### Scenario: A changed guide

- **WHEN** a push changes the text of `AGENTS.md` and no guide comes or goes
- **THEN** choose incremental, absent other triggers

#### Scenario: An added guide

- **WHEN** a push gives `packages/users` its first `AGENTS.md`
- **THEN** choose full and record `selection`, because no verdict of the folder depends on the new guide

#### Scenario: A removed guide

- **WHEN** a push deletes the `AGENTS.md` of `packages/users`
- **THEN** choose full and record `selection`

#### Scenario: A moved guide

- **GIVEN** `docs/rules.md` counts as a guide because the root's `AGENTS.md` links it
- **WHEN** a push moves the link to the `AGENTS.md` of `packages/users`
- **THEN** choose full and record `selection`

### Requirement: A second check depends on the guides of its request

The evidence of a Quality second check SHALL cover the first 12 guides that govern the cited files, which are the guides
that its request shows. A change of another guide SHALL NOT ask for the check again.

#### Scenario: A changed guide that the request shows

- **GIVEN** an open issue with a passed second check
- **WHEN** one of the 12 guides in its request changes
- **THEN** check the issue again

#### Scenario: A changed guide that the request doesn't show

- **GIVEN** an open issue that 13 guides govern
- **WHEN** only the last of them changes
- **THEN** keep the passed check without a request
