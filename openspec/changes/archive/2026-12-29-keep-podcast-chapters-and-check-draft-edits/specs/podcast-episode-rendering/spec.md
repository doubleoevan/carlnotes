## ADDED Requirements

### Requirement: Preserve a Finding when repairing copied speech
After the ordinary drafts, the writer SHALL ask for one rewrite of only the affected chapter with the copied passage fenced as data. It SHALL retain checked speech, enforce the same quotation and copy limits on every replacement, and describe only the chapters listeners receive.

#### Scenario: One chapter copies
- **WHEN** the final draft of a two-Finding segment repeats a source passage in one chapter
- **THEN** only that chapter is requested again and its Finding identity and checks are preserved
- **AND** a successful repair leaves the other chapter unchanged

#### Scenario: The rewrite still copies
- **WHEN** there is no clean replacement
- **THEN** the writer keeps usable speech after removing offending sentences and checks the result again
- **AND** a forbidden passage never reaches recording

#### Scenario: The episode cannot keep a chapter
- **WHEN** a chapter has no usable speech or fails to record
- **THEN** the saved title and description cover the surviving chapters
- **AND** an episode without a usable chapter cannot publish
