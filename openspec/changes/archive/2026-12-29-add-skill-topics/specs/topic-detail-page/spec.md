# Spec Delta

## ADDED Requirements

### Requirement: A Skill Topic explains what readers can install

The page SHALL show the package, source-supported ranges and the newest checked version per entry, entries with sources, a link to the published package folder and a Skills CLI command selecting exactly that skill. Preserve every ordinary Scan section. Show no candidate, diagnostic, invented range or link to a missing skill.

#### Scenario: No entry has landed

- **WHEN** a marked Topic has only candidates
- **THEN** display the package without install instructions, an empty folder link or unpublished advice

#### Scenario: Two disjoint ranges

- **WHEN** the published entries apply to two distinct intervals
- **THEN** preserve the gap and show each entry’s own range, consequence, fix and source

#### Scenario: Unmarked Topic

- **WHEN** a reader opens an ordinary Topic
- **THEN** keep its current sections, controls and labels
