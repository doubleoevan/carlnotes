## MODIFIED Requirements

### Requirement: Fix all exports eligible issues in the inspection kind’s order

The overall **Fix all** action SHALL export counted open and reopened issues the latest inspection read. A subject row’s
**Fix** narrows the same export to its subject. Both kinds share the permission check, exclusions, limit, model lines
and dialog. The kind's order SHALL pick the issues that fill the limit: Quality keeps its default severity ranking, and
Performance sorts by severity starting with critical, then hot path first, then list order. The prompt SHALL then merge
the issues that share a fix and list the issues by file and line.

#### Scenario: Fix all for every open issue

- **GIVEN** 501 eligible open issues, one `high` off the hot path and the rest `critical` or `high` on the hot path
- **WHEN** a member presses the overall row's Fix all
- **THEN** the export leaves out the `high` issue off the hot path and lists the other 500 by file

#### Scenario: Fix all for one subject

- **WHEN** a member presses Fix all on the hot-path I/O row
- **THEN** the export holds that subject's open issues alone

#### Scenario: Fix all leaves out what the latest inspection did not read

- **GIVEN** an open issue the latest inspection marked not inspected
- **WHEN** a member presses the overall row's Fix all
- **THEN** the export leaves it out, as the report card's counts do

### Requirement: Quality Fix all keeps the default severity ranking

Every Quality row SHALL use the Performance dialog and limit of 500 eligible open or reopened issues from the latest
read, picked in the default severity ranking, restricted by subject where selected, and listed by file in the prompt.

#### Scenario: A large selection

- **WHEN** 502 open issues include one outside the latest read
- **THEN** export the first 500 eligible issues in rank order, listed by file, and score all 501 eligible issues

#### Scenario: One subject

- **WHEN** a reader selects Structure
- **THEN** the export picks in the same relative order and excludes other subjects, dismissed, fixed and marked-fixed
  items

### Requirement: Security Fix all keeps the Security ranking

Security Fix all and a subject row's Fix SHALL use the existing dialog, permission check and 500-issue limit over
eligible open and reopened issues from the latest read, picked in the Security ranking, restricted by subject where
selected, and listed by file in the prompt.

#### Scenario: One subject

- **WHEN** a reader selects Access control
- **THEN** the export picks in the same relative order and excludes other subjects, dismissed, fixed and
  marked-fixed issues
