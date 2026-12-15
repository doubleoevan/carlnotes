# Spec Delta

## MODIFIED Requirements

### Requirement: The Privacy page states that an administrator can read a private topic

Privacy SHALL explain under Public and shared topics that an administrator can open ordinary private Topics,
including context documents, attachments and findings. It SHALL explain the support and abuse investigation purposes,
the limits on routine access and how manual Scans are recorded. It SHALL distinguish private inspections and sender-only Personal sources.

#### Scenario: The page says an administrator can open a private topic

- **WHEN** a user reads the Privacy page
- **THEN** it states that an administrator can open an ordinary private Topic to answer a Scan support question or investigate reported abuse
- **AND** it says administrators do not routinely read private Topics
- **AND** it explains that a manual Scan an administrator starts is recorded against that administrator instead of the owner

#### Scenario: Private inspection access stays distinct

- **WHEN** a reader compares Public and shared topics with Security
- **THEN** neither section implies an administrator can use admin tools to open a private inspection
- **AND** another sender's private Personal sources, summaries and annotations remain outside administrative access
