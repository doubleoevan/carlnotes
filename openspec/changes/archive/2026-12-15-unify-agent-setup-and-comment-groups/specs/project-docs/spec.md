# Spec Delta

## ADDED Requirements

### Requirement: Contributors can look up and add a supported coding agent

The contributor guide in `apps/docs/ai-scaffolding.md` SHALL list each supported coding agent and the repository files it reads for rules, skills, hooks and workflows. It SHALL distinguish direct discovery, relative links, inherited settings and CLI-generated files. It SHALL explain how to register and verify an additional agent.

#### Scenario: A contributor changes tools

- **WHEN** a contributor looks up Claude Code, Codex, OpenCode, Gemini CLI, Cursor or Grok Build
- **THEN** the guide identifies the applicable files, any trust or compatibility settings, and how to run ship and audit-structure
- **AND** it links to the relevant agent documentation and explains where the shared edit command gets its paths

#### Scenario: A contributor adds an agent

- **WHEN** a contributor follows the guide for an additional agent
- **THEN** the steps cover confirming documented discovery paths, loading the shared rules, exposing skills, preserving generated OpenSpec files and connecting the edit hook
- **AND** the guide explains how to register the agent, exercise its hook and run the parity check and full gate

### Requirement: The comment rule names both verification scopes

The root `AGENTS.md`, the canonical code-style skill and the contributor guide SHALL distinguish changed-file edit checks from the repository-wide comment check in preflight and CI. Each SHALL describe the eight-line limit, the `.tsx` exemption and the review of logical groups.

#### Scenario: An edit passes before a full check fails

- **WHEN** a contributor investigates a violation in an unchanged file
- **THEN** all three references explain why preflight checks that file and how to run the full check locally
