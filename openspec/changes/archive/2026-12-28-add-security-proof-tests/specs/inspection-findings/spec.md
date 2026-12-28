# Spec Delta

## ADDED Requirements

### Requirement: A Security Inspection Finding owns private test evidence

The Inspection SHALL encrypt expected behavior, its form, proof test result and supporting references with the Inspection Finding. It SHALL refresh expected behavior with guidance and invalidate stale results on replacement or reopening. A read SHALL never prepare or change this evidence.

#### Scenario: A changed fix or a retry

- **WHEN** a new judgment replaces the guidance
- **THEN** save its matching expected behavior and form together, clear superseded evidence and recover the same pair on retry without another charge

#### Scenario: Private reads

- **WHEN** a Topic reader receives an issue's fix or an authorized coding agent receives its Fix Prompt
- **THEN** include available expected behavior, test form and result on the corresponding API and MCP responses, including issue updates
- **AND** keep the extra Fix Prompt permission and exclude internal references, excerpts and model reasoning

#### Scenario: No access

- **WHEN** a visitor, nonmember or caller bound to a different Topic requests evidence
- **THEN** disclose none of the fields or counts through any read, cache, export or tool

### Requirement: An absent Security recheck reads proof tests once

For an issue with expected behavior, the same Security Opus recheck SHALL assess assertions per case when the weakness is absent. Use masked snapshot tests containing the exact sentence, or only if none match, tests directly linked to the issue's file by the repository map. Bound test evidence like recheck neighbors. Carl SHALL never execute tests. Test evidence SHALL NOT decide the mechanism, status, severity or score.

#### Scenario: Several tests mention the name

- **WHEN** more than four tests match in different files
- **THEN** send deterministic excerpts from at most four test files with at most 200 lines per file and keep existing mechanism evidence intact

#### Scenario: Every case is asserted

- **WHEN** the existing comparison accepts a model's absent judgment and cited tests exercise the affected behavior and check every required outcome
- **THEN** set fixed and record all cases asserted

#### Scenario: Only part is asserted

- **WHEN** the same judgment has support for a proper nonempty subset
- **THEN** set fixed and record some cases asserted, naming the missing cases from the stored list

#### Scenario: A weakened test or no test

- **WHEN** the judgment establishes absence but no candidate asserts a required outcome, even if a test name matches
- **THEN** set fixed and record no proof test

#### Scenario: Independent decisions

- **WHEN** code confirms a removal without a model, or a valid absent judgment lacks usable proof output
- **THEN** apply the original comparison without a proof result
- **AND** never award a result for a present, uncertain, unsupported or incomplete mechanism judgment

### Requirement: Later Security Inspections check credited tests locally

Each later Security Inspection SHALL compare the cited test path, actual name or label and whitespace-normalized digest. An unchanged linked test keeps its credit even without the sentence. Confirmed removal SHALL set no proof test without a model call.

#### Scenario: Disabled proof tests

- **WHEN** a test is disabled directly or by a visible skipped suite
- **THEN** give it no credit on first judgment or later checks and include contiguous decorators, annotations and attributes in the comparison

#### Scenario: A test moves

- **WHEN** the original file is gone and exactly one matching test remains in another test file in the snapshot
- **THEN** update the private location and keep its credit without a model call

#### Scenario: Changed assertions

- **WHEN** a credited test changes
- **THEN** clear its judgment and reassess just that test on Opus within the same Inspection’s guidance allowance without changing status
- **AND** suppress the mark while unjudged and remove credit for weakened assertions

#### Scenario: An incomplete selection

- **WHEN** a test still exists in the tree but its content was unavailable
- **THEN** do not infer removal from missing evidence

### Requirement: Only complete proof tests earn a mark

Web and mobile SHALL show one accessible “Proof test covers every case” mark on a fixed issue's row and popup only when every case was asserted. Both SHALL stay silent otherwise.

#### Scenario: Partial or missing coverage

- **WHEN** an issue has some cases asserted, no proof test, an unknown result or any status other than fixed
- **THEN** omit the mark, warning, dialog and placeholder on both clients
