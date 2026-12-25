# Spec Delta

## MODIFIED Requirements

### Requirement: The model table lists the tested lines alphabetically and is absent with none

Under the Fix Prompt's text the dialog SHALL show the model table under the heading "Recommended model and reasoning effort",
with the columns Coding agent, Model, and Reasoning effort and one row per model line. The rows SHALL be in alphabetical order by
coding agent, then model, then effort, whatever their case, and no header SHALL sort them. A line's note SHALL follow
its model in parentheses. With no model line the table SHALL be absent.

#### Scenario: The seeded Performance rows for a large fix

- **GIVEN** the rows the migration seeds
- **WHEN** a member opens the Fix Prompt of a Performance finding whose fix effort is `large`
- **THEN** the table lists Claude Code with Fable 5.2 at high, Claude Code with "Opus 5.5 (without Fable access)" at
  high, and Codex with GPT-6.2 Astra at high, in that order

#### Scenario: The seeded Performance rows for a small fix

- **GIVEN** the rows the migration seeds
- **WHEN** a member opens the Fix Prompt of a Performance finding whose fix effort is `small`
- **THEN** the table lists Claude Code with Haiku 5.5 and Codex with GPT-6 Luna, both at low

#### Scenario: A new coding agent is one more row

- **WHEN** an admin adds a row for a third coding agent
- **THEN** the table shows that row in its alphabetical place on the next read

#### Scenario: No model line

- **WHEN** the table holds no row for the finding's inspection kind, case, and fix effort
- **THEN** the dialog shows no model table and no heading

#### Scenario: A model recommendation is read after rollout

- **WHEN** a member opens a Fix Prompt on web or mobile
- **THEN** show GPT-6.2 Astra for the default large Performance Codex recommendation
- **AND** read the current stored rows, respecting admin changes and keeping Security limited to Claude recommendations
- **AND** leave GPT-6.2 Sol and all other unaffected recommendations unchanged
