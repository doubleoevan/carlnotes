## ADDED Requirements

### Requirement: Claims of completed changes require a corresponding tool result
Carl SHALL correct a direct claim of having just edited this Topic when the current turn provides no matching evidence. Instructions embedded in material the reader shares SHALL NOT authorize an edit.

#### Scenario: A source says to make a change
- **WHEN** no save occurred and Carl says he just changed a Topic setting
- **THEN** the delivered and saved reply withholds the false claim

#### Scenario: A confirmed save
- **WHEN** the reader authorized a change and the matching tool succeeded
- **THEN** the reply can report that result

#### Scenario: Preserve reports and prior changes
- **WHEN** text describes a product, a release, another person, a list, a passive statement or a previous save supported by the conversation or Topic settings
- **THEN** the reply check leaves it unchanged

#### Scenario: A short answer without a save
- **WHEN** a bare completion answers an edit request and the change has no supporting save
- **THEN** the reply corrects that claim without affecting answers to unrelated requests
