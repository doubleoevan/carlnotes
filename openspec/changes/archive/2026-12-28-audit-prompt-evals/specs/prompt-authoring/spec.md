## ADDED Requirements

### Requirement: Every prompt declares its measurements

Every bundled prompt and fragment SHALL have a declaration naming its covering evals or giving a specific reason for having none. Preflight SHALL check the declarations and suite names offline without loading secrets, invoking writers, reading a database or changing prompt text. The prompt-authoring guide SHALL direct contributors to the eval skills and the project's rules.

#### Scenario: A new fragment lacks an entry

- **WHEN** a contributor adds a prompt or fragment without a declaration, gives a blank reason, or names a nonexistent suite
- **THEN** preflight fails with the file name and the correction needed

#### Scenario: A shared fragment has multiple readers

- **WHEN** the fragment changes
- **THEN** its declaration identifies each affected suite, including indirect readers, and keeps the five frontmatter keys and rendered prompt unchanged by the declaration

#### Scenario: Coverage has gone stale

- **WHEN** a declaration names a removed file or an eval no longer backed by a runnable command
- **THEN** the offline check identifies it and fails

#### Scenario: The prompt has a documented gap

- **WHEN** a prompt has a justified exclusion
- **THEN** preflight accepts the declaration and measurement reports show the gap without claiming a pass

### Requirement: Dashboard and attachment notes stay within their evidence

Dashboard notes SHALL distinguish a missing ranking from a measured zero. An unranked chart SHALL be described as quiet without deriving a read count from visitors. Attachment notes SHALL retain stated identifiers, exceptions and gaps without counting records, calculating unstated totals or describing cut-off entries.

#### Scenario: No ranked item

- **WHEN** there are no public rankings for the selected period
- **THEN** the facts say so and the fallback names the quiet category without claiming zero traffic

#### Scenario: A long register

- **WHEN** a record fits intact by moving a summary boundary to a nearby line break
- **THEN** the writer reads the record together and the extracted text and limits are preserved
