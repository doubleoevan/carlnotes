## ADDED Requirements

### Requirement: A podcast episode's chapter list reads its chapters' Inspection Findings in one request

On the web, the chapter list of an inspection podcast episode SHALL read the Inspection Findings of its shown chapters
in one request to `GET /api/topics/:id/inspection-findings/by-id`, for a reader who may rate them. Each row SHALL show
its finding from that read. Rating or updating one finding SHALL read no other chapter's finding again. If the chapter
list's read fails, each shown row SHALL read its own finding.

#### Scenario: Thirty chapter rows read their findings in one request

- **GIVEN** an inspection podcast episode with 30 finding chapters
- **WHEN** a reader who may rate opens its expanded chapter list
- **THEN** the page sends one request for the 30 findings and no request for a single finding

#### Scenario: Rating one chapter's finding reads no other chapter's finding

- **GIVEN** a chapter list of 30 rows that has read its findings
- **WHEN** the reader rates one row's finding, or marks another row's finding fixed
- **THEN** the page sends only the rating or the update, and no row reads its finding again

#### Scenario: A failed read lets each row read its own finding

- **WHEN** the chapter list's read of its 30 findings fails
- **THEN** each of the 30 rows reads its own finding

#### Scenario: A read by ids returns only the Topic's findings that the reader may see

- **WHEN** a member reads two of the Topic's findings and a finding of another Topic by id
- **THEN** the response holds the two findings, each with the member's own thumbs, and leaves out the other Topic's
- **AND** a user who may not view the Topic gets not found, and a read that names no id, or more than 50, is rejected
