---
name: audit-structure
description: Audit the CarlNotes agent setup for drift and duplicate ownership. Report findings before proposing fixes and wait for approval before editing.
---

# Audit structure

Audit the agent-tooling file structure for drift risk and ownership
violations. Read-only first: produce the full findings report before proposing
any fix, and make no changes without approval.

The structure follows two rules. **Rule 1:** files we author have exactly one
canonical copy, symlinked where tools require their own path. Canonical homes:
`AGENTS.md` for standing rules, `.agents/skills/` for authored workflows and shared skills,
`.agents/commands/` for shortcuts, and `scripts/` for enforcement.
**Rule 2:** generated files stay where their generator puts them, untouched:
OpenSpec output (`.claude/commands/opsx/`, `.opencode/commands/opsx-*.md`,
`.agents/skills/openspec-*`, `.claude/skills/openspec-*`, `.opencode/skills/openspec-*`, `openspec/`),
shadcn components (`apps/web/src/components/primitives/`), tool caches
(`.opencode/package.json`, `node_modules`).

Check for:

1. **Duplicate real files where one should be a symlink**: any authored skill
   or command existing as a regular file in more than one of `.agents/`,
   `.claude/`, `.opencode/`. Verify with `ls -la` that the hand-authored
   entries (the authored and vendored skills in `.claude/skills/`, plus
   `ship.md` and `audit-structure.md` in each tool's commands dir) are actual
   symlinks resolving to existing `.agents/` targets, not copies and not
   broken links. Generated entries (Rule 2 paths, `openspec-*`, `opsx*`) are
   real files by design; do not flag them.
2. **Redundant mirrors**: skills symlinked into a tool dir when that tool
   already reads `.agents/skills/` natively (OpenCode, Gemini, Codex do;
   Claude Code does not). Keep generated OpenSpec copies intact. Check the agent table in
   `apps/docs/ai-scaffolding.md` for every required path, including the Grok terminal link.
3. **Legacy paths**: `.opencode/command/` (singular) must not exist; current
   is `commands/` (plural).
4. **Stale content drift**: grep all command files, skill files, `scripts/`,
   and `.coderabbit.yaml` for references to renamed or removed things. This
   list is append-only: when any tool flag, path, script, or file is renamed
   or removed in a change, add its old name to the list in the same change. Only
   names that reached `main` belong here. A name renamed within the branch
   that introduced it never shipped, so nothing can still reference it.
   Read the full [list of stale references](stale-references.md) and check every entry. Append new entries there.
5. **Cross-harness enforcement parity**: verify that `.claude/settings.json` (also read by
   Cursor and Grok Build), `.codex/hooks.json`, `.gemini/settings.json` and `.opencode/plugin/guardrails.mjs` run
   `scripts/check-edits.sh` after their edit, write and patch operations. Run `bun scripts/check-agent-parity.ts`.
   Check that `scripts/preflight.sh` uses the same command with `--all` and checks agent parity. Keep file selection out of the adapters.
   Confirm the command ignores hook input and calls `scripts/check-comment-groups.sh` and
   `scripts/check-structure.sh` for changed files. Preflight checks comments across all `.ts` files. Run `bun test ./scripts/editChecks.test.ts`.
6. **Gitignore coverage**: `.opencode/node_modules/`, `.opencode/package.json`,
   `.opencode/package-lock.json`, `apps/*/node_modules/`, `packages/*/node_modules/`, and any tool cache dirs
   must be ignored; confirm none are tracked or staged.
7. **Untracked strays**: anything in `git status` that is neither deliberate
   source nor covered by `.gitignore`; classify each as commit, ignore, or
   delete with a one-line reason.
8. **skills-lock.json integrity**: every skill it records exists on disk in
   `.agents/skills/`, and every vendored skill on disk is recorded.
9. **Always-on context matches canonical skills**: `domain-model/SKILL.md` is
   the single source for domain nouns and rejected terms; `AGENTS.md` points at
   it and repeats no noun list of its own. The AGENTS.md skills index lists
   every skill present in `.agents/skills/`, and every module AGENTS.md states
   only what is true of that module alone.
10. **AGENTS.md matches the tree**: every folder, entry point, and script the
    root AGENTS.md and each module AGENTS.md name exists as described, and no
    module has grown a subsystem its AGENTS.md omits. Spot-check by listing
    each module's folders against its doc's layout bullet.

11. **Prompts do not restate what the code already holds**: check each prompt
    body under `packages/models/prompts/` for a hand-typed list of source kinds,
    visibilities, frequencies, or findings limits, and compare it against
    `packages/contracts/sources.ts` and `packages/contracts/enums.ts`. A prompt takes such a list as a
    variable, the way `chat-glossary.md` takes `{{sourceOptions}}`. The
    `prompt-authoring` skill's Prompt fragments section is the rule.
12. **One wording, one prompt fragment**: when two prompts under `packages/models/prompts/`
    share the same paragraph or rule, it belongs in a prompt fragment that both prompts splice, as
    `chat-glossary.md` and `chat-conduct.md` are spliced. Diff the prompt bodies
    against each other for repeated sentences and flag any that a prompt fragment
    should own. The `prompt-authoring` skill's Prompt fragments section is the rule.

Report findings, affected files and violated rules in a table. Then propose fixes for approval.
Then stop.
