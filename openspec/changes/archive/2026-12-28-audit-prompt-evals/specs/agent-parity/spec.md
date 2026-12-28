## ADDED Requirements

### Requirement: Every coding agent can use the four eval skills

Every supported coding agent SHALL discover the same pinned copies of `eval-audit`, `validate-evaluator`, `write-judge-prompt` and `write-code-eval`. The setup guide and root instructions SHALL list them. The eval guide SHALL state the local rules once. Use TypeScript checks, a different model for grading and synthetic case data.

#### Scenario: A contributor changes agents

- **WHEN** any supported agent opens a trusted checkout
- **THEN** it can find all four reviewed skills and their supporting files without installing personal copies or the other five skills
- **AND** preflight rejects a missing skill or a broken required link

### Requirement: Ship checks the final measurement

Ship SHALL keep its step numbers and add a conditional measurement check within step 4 for changes to prompts, model bindings or settings, model tools and evals. It SHALL verify current covering results at three repeats, require review of every failure and repeat the check in step 11 after a relevant change. Existing Inspection release rules SHALL take precedence.

#### Scenario: Only unrelated files changed

- **WHEN** a change has no relevant inputs
- **THEN** ship runs its mechanical gates without a paid eval

#### Scenario: A fix changes shared wording after review

- **WHEN** a later step edits a shared prompt or changes another measured input
- **THEN** step 11 checks the final diff, refreshes affected calibration and suites in order and confirms that saved measurements match
- **AND** results from unchanged inputs remain usable

#### Scenario: Evidence is missing or a gate fails

- **WHEN** a required suite cannot run, misses its gate or lacks a current complete result
- **THEN** ship records the reason and the failed outputs for review, fixes and remeasures misses where possible and never reports success for missing or failing work

#### Scenario: A finding pass changes

- **WHEN** an Inspection release rule applies
- **THEN** its existing before-change timing, suite selection, scoring and spending rules apply instead of a generic three-repeat run

#### Scenario: Only the shared harness or promptfoo changed

- **WHEN** writer and suite-specific grading inputs still match
- **THEN** ship runs calibration alone and marks retained results as measured with an older harness

#### Scenario: A ship check would exceed its allowance

- **WHEN** a plan estimates paid work
- **THEN** it prints the estimate first, prioritizes risk, honors one configurable default of $15 and lists unavailable suites as not run
