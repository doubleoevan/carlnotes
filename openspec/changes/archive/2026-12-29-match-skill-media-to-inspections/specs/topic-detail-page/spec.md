## MODIFIED Requirements

### Requirement: A Skill Topic explains what readers can install

On both clients the page SHALL show the Skill section only when the Topic has an assigned package and at least one published entry. Show the package, source-supported ranges, newest checked version per entry, entries with sources, published folder link and Skills CLI command selecting exactly that skill. Preserve every ordinary Scan section. Show no candidate, diagnostic, invented range or link to a missing skill.

#### Scenario: No entry has landed
- **WHEN** a marked Topic has no publication or its publication has no entries
- **THEN** omit the whole Skill section, including its heading and the standalone package name
- **AND** keep its Skill identity and ordinary Topic content

#### Scenario: Two disjoint ranges
- **WHEN** the published entries apply to two distinct intervals
- **THEN** preserve the gap and show each entry’s own range, consequence, fix and source

#### Scenario: Unmarked Topic
- **WHEN** a reader opens an ordinary Topic
- **THEN** keep its current sections, controls and labels
