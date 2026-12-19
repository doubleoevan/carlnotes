# agent-parity Specification

## Purpose
Keep the same project rules, skills, workflows and edit checks available when work moves between coding agents.

## Requirements

### Requirement: Every supported agent receives the same standing instructions

Claude Code, Codex, OpenCode, Gemini CLI, Cursor, Grok Build and each newly supported agent SHALL load the root `AGENTS.md` directly or by reference. It SHALL own all project-wide rules. `CLAUDE.md` SHALL retain `@AGENTS.md` and only Claude Code notes. The standing rules MUST fit within the supported agents' instruction budgets.

#### Scenario: A contributor switches agents mid-change

- **WHEN** a supported agent starts in the repository with project settings enabled
- **THEN** its instructions require Bun for the runtime, installation, scripts, package execution and tests, excluding npm, npx and Node
- **AND** they describe the Bun workspaces, TanStack Start on Vite, server rendering of public pages and the ban on Bun's HTML server scaffold
- **AND** they require Drizzle through `packages/db/` for Postgres, compliance with the project skills and a green `bun run check` before handoff

#### Scenario: The agent completes a feature

- **WHEN** an agent follows the shared OpenSpec instructions
- **THEN** it proposes, applies and verifies the change in order using its own command syntax
- **AND** it archives only through the project ship workflow with `openspec archive <name> --yes`, never through the direct archive shortcut

### Requirement: Each agent can discover every project skill

Each supported agent SHALL resolve every shared skill to its source in `.agents/skills/` through a documented project search path or a relative symlink. Only the OpenSpec CLI SHALL manage its generated skills and commands. Agent-specific OpenSpec skills SHALL remain available under their own generated names and syntax.

#### Scenario: A shared skill is added

- **WHEN** a contributor adds a skill under `.agents/skills/` and connects each agent that requires a link
- **THEN** all agents resolve the same skill and supporting files without any user-level installation

#### Scenario: OpenSpec uses different invocation syntax

- **WHEN** the CLI supplies different instructions for the same OpenSpec skill in different agent folders
- **THEN** the check accepts the generated versions without rewriting, linking over or requiring identical contents from them

### Requirement: Workflows have one portable definition

The `ship` and `audit-structure` skills SHALL own the complete workflows in `.agents/skills/`. Claude Code and OpenCode SHALL keep their slash commands as thin pointers. Calling a skill directly or through a shortcut MUST preserve the same arguments, step order, failure handling and approval boundaries.

#### Scenario: A skill-only agent runs ship

- **WHEN** a contributor invokes the project ship skill with `no-ponytail` in Codex
- **THEN** the workflow skips the optional Ponytail pass, runs the other applicable checks and stops for manual review before archival
- **AND** the existing commit and push approval rules still apply

#### Scenario: A contributor runs a slash command

- **WHEN** Claude Code or OpenCode receives `/ship` or `/audit-structure`
- **THEN** it reaches the matching project skill once with the supplied arguments
- **AND** the audit reports its findings before proposing fixes and leaves files unchanged without approval

### Requirement: All edit hooks use one Git-based command

Each supported agent SHALL invoke `scripts/check-edits.sh` from the current Git worktree after its file editing tools run. Adapters SHALL leave file selection to that command and surface failures to the agent. Gemini CLI SHALL register its hook in `.gemini/settings.json`. Cursor and Grok Build SHALL use the Claude Code hook in `.claude/settings.json`.

#### Scenario: Gemini edits a file from a subdirectory

- **WHEN** Gemini runs `write_file` or `replace` beneath the worktree root with an unrelated file in the hook payload
- **THEN** its `AfterTool` hook runs the shared command and reports the Git-selected violations
- **AND** a file read alone does not trigger the check

#### Scenario: An edit breaks two rules

- **WHEN** a supported editing tool leaves a misplaced package manifest and a failing TypeScript file
- **THEN** the shared command exits with status 2 and the agent receives both diagnostics
- **AND** fixing both violations makes the same command exit successfully

### Requirement: Preflight rejects agent drift

Preflight SHALL check all registered agents offline and fail on missing rule imports, inactive edit wiring, unreachable skills or workflows with no shared skill. It SHALL identify each affected agent, path and failed expectation. A newly registered agent SHALL face the same checks.

#### Scenario: A hook skips the command

- **WHEN** a hook matches only reads, echoes the command, points to a different script or ignores a failed check
- **THEN** preflight fails and identifies the hook and affected agents even if the correct path appears in the file

#### Scenario: A skill disappears from one agent

- **WHEN** one agent loses its required link, points at a different skill or loads a private copy
- **THEN** preflight fails with the agent, skill and expected source

#### Scenario: A workflow exists only as a command

- **WHEN** a contributor adds an authored command with no corresponding shared skill or replaces a shortcut with independent workflow steps
- **THEN** preflight fails and names the command and expected skill

#### Scenario: The repository is wired correctly

- **WHEN** preflight checks the complete repository with all registered agents wired
- **THEN** the parity check passes without installed agent clients, network access or personal settings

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
