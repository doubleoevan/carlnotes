# Spec Delta

## MODIFIED Requirements

### Requirement: A verdict depends on the guide lines that its judge was shown

A guide is a written rule file of the repository, such as AGENTS.md or a skill. A Quality verdict SHALL depend on each
guide up to the last line that its judge was shown, and on its other files as every verdict does. A guide that was shown
whole, or whose lines the judge asked for, SHALL count as a whole file. The lines after the last shown one and a guide
without a shown line SHALL NOT make the verdict outdated. A guide line that only a new request would show SHALL.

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

#### Scenario: A guide line that fits into the request only now

- **GIVEN** a line of the orders guide that was too long to be shown
- **WHEN** a commit shortens it, so that the request can show it
- **THEN** ask the leads in the folder of the orders guide again, and no lead in another folder

#### Scenario: A verdict from before this rule

- **GIVEN** a verdict that depends on every guide for its file as a whole
- **WHEN** one of these guides changes
- **THEN** ask the lead again and store the new verdict with the shown lines only

#### Scenario: A rollback

- **GIVEN** a verdict that depends on the first lines of a guide
- **WHEN** an earlier release starts the next Inspection
- **THEN** find a difference and ask the lead again

### Requirement: A second check depends on the guides of its request

The evidence of a Quality second check SHALL cover the first 12 guides that govern the cited files, which are the guides
that its request shows. Of each guide it SHALL cover what the request lets the judge read: the path, the folder, the
first 2,000 characters, whether the text is cut, and the headings. Any other change of a guide SHALL NOT ask for the
check again.

#### Scenario: A changed guide that the request shows

- **GIVEN** an open issue with a passed second check
- **WHEN** the first 2,000 characters or a heading of one of the 12 guides in its request change
- **THEN** check the issue again

#### Scenario: A changed guide that the request doesn't show

- **GIVEN** an open issue that 13 guides govern
- **WHEN** only the last of them changes
- **THEN** keep the passed check without a request

#### Scenario: A change after the text that the request shows

- **GIVEN** an open issue with a passed second check, and a guide of 9,000 characters in its request
- **WHEN** a commit adds a sentence to the last section of the guide
- **THEN** keep the passed check without a request
