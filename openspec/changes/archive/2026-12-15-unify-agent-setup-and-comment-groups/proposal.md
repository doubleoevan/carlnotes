# Proposal

## Why

When one coding agent runs out of credits, switching agents can drop project rules, workflows or edit checks.
The shared edit check covers changed files. At `efb30eb8`, 376 of 3,397 tracked TypeScript files fail the repository-wide scan.

## What Changes

- Put the Bun, workspace, TanStack Start, Drizzle, verification and OpenSpec rules in `AGENTS.md`. Keep its import and Claude Code specifics in `CLAUDE.md`.
- Make `ship` and `audit-structure` shared skills. Keep the existing slash commands as shortcuts and preserve their arguments, review steps and approval boundaries.
- Give Claude Code, Codex, OpenCode, Gemini CLI, Cursor and Grok Build access to every shared skill. Keep agent-specific OpenSpec output under CLI ownership.
- Connect Gemini to the existing Git-based edit check. Fail preflight if an agent loses a rule source, skill, workflow or edit hook.
- Review failing files one package at a time. Add accurate, single-line imperative comments above logical groups. Prove that the comments preserve compiled output for every file.
- Keep existing animation plans valid by mapping the renderer's new source fingerprint to its published build. Verify this one approved condition separately from the comments.
- Check every `.ts` file in preflight and continuous integration (CI) after the sweep. Keep edit checks local to changed files, the eight-line limit and the `.tsx` exemption.
- Document the supported agents, their project files, how to add an agent and the difference between an edit check and preflight.

## Capabilities

### New Capabilities

- `agent-parity` covers shared instructions, skill discovery, portable workflows, edit hooks and preflight diagnostics for missing or incorrect wiring.
- `comment-groups` covers readable TypeScript groups, file selection, the eight-line check and proof that the sweep preserves source and compiled output.

### Modified Capabilities

- `project-docs` adds the supported-agent reference and onboarding procedure to the contributor guide.

## Impact

The change affects project instructions, agent configuration, skills, command shortcuts, contributor docs, checks under `scripts/`, their tests and the existing CI gate.
The sweep spans packages, apps, scripts and evaluation fixtures. It preserves application behavior, public interfaces, database schema and fixture content.
