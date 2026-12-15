# licensing Specification

## Purpose
TBD - created by archiving change relicense-agpl. Update Purpose after archive.

## Requirements

### Requirement: The declared license is AGPL-3.0-only everywhere it's declared
The project's license SHALL be AGPL-3.0-only, and every file that declares it — `LICENSE`, `package.json`'s `license` field, and `README.md`'s License section — SHALL agree with each other. `LICENSE` SHALL hold the complete, unmodified AGPL-3.0 text.

#### Scenario: A reader checks any one declaration
- **WHEN** a reader opens `LICENSE`, `package.json`, or `README.md`
- **THEN** each names AGPL-3.0-only, and none names MIT or any other license

### Requirement: The hosted app gives network users a path to the source
Every page SHALL show, in the footer, the current license name and a link to the project's source repository, satisfying AGPL-3.0's network-use source-availability clause.

#### Scenario: A visitor reads the footer on any page
- **WHEN** a visitor views the footer of any page of the hosted app
- **THEN** it names the AGPL-3.0 license and links to the source repository

### Requirement: The Privacy and Terms pages accurately state the current license
The Privacy page and Terms page SHALL name whichever license the project is actually released under. Neither SHALL name a license the project has since moved away from.

#### Scenario: A user reads the Privacy or Terms page after a relicense
- **WHEN** a user views the Privacy page or the Terms page
- **THEN** every license mention on that page names the project's current license, not a prior one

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
