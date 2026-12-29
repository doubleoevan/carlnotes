## ADDED Requirements

### Requirement: Subject sessions check linked map evidence

Carl SHALL prioritize real operations and related selected locations without allowing static evidence to create or dismiss a finding by itself. Existing models and subject coverage SHALL remain available.

#### Scenario: An operation and its evidence live in different files
- **WHEN** a selected operation links to another implementation, a binding guide, a consumer, a model control or the request it repeats
- **THEN** give the owning subject the relevant locations within its permitted scope
- **AND** keep unrelated lookalikes, queue producers and single-row lookups out of those checks
- **AND** preserve dispatch rechecks, prompt limits and ordinary reading of the selection

### Requirement: Naming and negative decisions cite visible evidence

Carl SHALL check the cited sites against the source the session saw. A valid rejection SHALL survive an explanation longer than 480 characters.

#### Scenario: An accurate comment or too few naming examples
- **WHEN** a comment accurately restates the operation or a complete file cannot provide the required ordinary examples
- **THEN** retain the reason and visible lines for the rejection
- **AND** keep the minimum of three ordinary examples, two breaches of a written naming rule, or one contradiction or unexplained non-obvious choice

#### Scenario: The evidence was not available
- **WHEN** a proposed decision depends on a blank, out-of-scope or unseen line
- **THEN** refuse the unsupported decision without counting the missing evidence as proof of absence
