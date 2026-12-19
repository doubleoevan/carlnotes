# Spec Delta

## ADDED Requirements

### Requirement: Vendored Rust skills reach every agent and yield to code-style

The `ast-grep`, `openai-codex-rust-patterns` and `rust-best-practices` skills SHALL be installed in the project for
every supported agent and pinned in the skills lockfile. The standing instructions SHALL say that code-style decides
comments and naming where one of them disagrees. A pinned skill's installed copy SHALL never be edited by hand.

#### Scenario: A skill disagrees on a comment

- **WHEN** a vendored Rust skill asks for a comment or a name that the code-style Rust rule forbids
- **THEN** every agent follows code-style

#### Scenario: A Rust skill is missing for one agent

- **WHEN** one agent cannot discover one of the three skills
- **THEN** the agent parity check fails in preflight and names the skill and the agent

#### Scenario: A contributor updates the skills

- **WHEN** a contributor needs to install or update a skill
- **THEN** the agent setup guide names the command and the lockfile that pins the result
