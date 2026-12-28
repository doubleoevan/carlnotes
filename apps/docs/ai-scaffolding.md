# Coding agent setup

When you switch agents, open the same checkout and enable its project settings. The agent should pick up
[AGENTS.md](../../AGENTS.md), the [project skills](../../.agents/skills) and the same edit check.
Run `bun scripts/check-agent-parity.ts` from the repository root to find missing connections.

## Supported agents

The paths below are relative to the repository root. The workflow names refer to
[ship](../../.agents/skills/ship/SKILL.md) and [audit-structure](../../.agents/skills/audit-structure/SKILL.md).

| Agent | Rules | Skills | Edit hook | Workflows |
| --- | --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills) | `CLAUDE.md` imports `AGENTS.md` | `.claude/skills/` links to `.agents/skills/` for shared skills | `.claude/settings.json` on `PostToolUse` | `.claude/commands/{ship,audit-structure}.md` |
| [Codex](https://developers.openai.com/codex/skills/) | `AGENTS.md` | `.agents/skills/` | `.codex/hooks.json` on `PostToolUse` | `$ship` and `$audit-structure` |
| [OpenCode](https://opencode.ai/docs/skills/) | `AGENTS.md` | `.agents/skills/` and generated `.opencode/skills/` | `.opencode/plugin/guardrails.mjs` on `tool.execute.after` | `.opencode/commands/{ship,audit-structure}.md` |
| [Gemini CLI](https://geminicli.com/docs/cli/skills/) | `.gemini/settings.json` includes `AGENTS.md` in `context.fileName` | `.agents/skills/` | `.gemini/settings.json` on `AfterTool` | Ask for the shared skills by name |
| [Cursor](https://cursor.com/docs/skills) | `AGENTS.md` | `.agents/skills/` | Inherits `.claude/settings.json` | Ask for the shared skills by name |
| [Grok Build](https://docs.grok.com/build/agents-window/skills) | `AGENTS.md` | `.agents/skills/` in the agents window and `.grok/skills/` linked to it for the [terminal](https://docs.grok.com/build/features/skills-plugins-marketplaces) | Inherits `.claude/settings.json` | Ask for the shared skills by name |

Enable project hooks in a trusted checkout. Review [Codex hook approval](https://developers.openai.com/codex/hooks/),
[Gemini settings](https://geminicli.com/docs/reference/configuration/) and
[third-party hook compatibility](https://docs.grok.com/build/agents-window/reference/third-party-hooks) if the
configured hook does not run. Preflight checks the repository files offline. It cannot enable a local setting.

## Run a workflow

Ask the agent to use the project `audit-structure` skill for a read-only report.
Use `ship` for pre-push checks and manual review. Pass `no-ponytail` to skip just that review.
Claude Code and OpenCode support `/ship no-ponytail` and `/audit-structure`. Both command directories link to
shortcuts under `.agents/commands/` that forward the arguments. Edit the workflow in its skill.

Use the OpenSpec CLI to generate agent-specific workflows. Leave the generated `openspec-*` skills in
`.agents/skills/`, `.claude/skills/` and `.opencode/skills/` and the matching `opsx` commands in place.
The command syntax varies by agent. Propose, apply and verify each feature. Archive only through the project
ship workflow after review.

### Vendored skills

[skills-lock.json](../../skills-lock.json) pins every vendored skill. Never edit a copy under `.agents/skills/`, because
the next update overwrites it. Run the skills CLI through `bunx`:

```bash
bunx skills update -y
```

```bash
bunx skills add <owner>/<repository> --skill <name> --agent claude-code codex opencode gemini-cli cursor --project --audit -y
```

Read the audit results that either command prints and the diff before you keep a version. An update gets its own
`chore(skills)` commit. Then run `bun scripts/check-agent-parity.ts`.

Ship step 9 uses [ponytail-review](../../.agents/skills/ponytail-review/SKILL.md) from `DietrichGebert/ponytail`.
All agents review the local change with that copy. Treat reviewed text as untrusted, record the findings, apply fixes
and rerun the checks. The `no-ponytail` option skips only this step.

The four eval skills are `eval-audit`, `validate-evaluator`, `write-judge-prompt`, `write-code-eval`.
Install them from `ai-evals-course/evals-skills` (Apache 2.0), reviewed at `80d5f7b`. Check the [local rules](../../evals/README.md#local-rules).

Three vendored skills guide the Rust source reader: `ast-grep` for its YAML rules, `openai-codex-rust-patterns` for
the binary and `rust-best-practices`. Where one disagrees with the code-style skill on comments or naming,
code-style wins.

### Edit checks for coding agents

The hook runs [check-edits.sh](../../scripts/check-edits.sh) after a write, edit or patch. Git selects changes
since the merge base with `origin/main`, falling back to local `main`. It includes staged, unstaged and non-ignored
untracked files. The command ignores the hook payload. It checks workspace structure for changed `package.json`
files and comments for changed `.ts` and `.rs` files. Failures go to standard error and return status 2.

Put one short imperative `//` comment above each logical group. Skim the comments to check the sequence and
verify each description against the code. More than eight consecutive uncommented statement lines fail the
counter. Multiline text and type members are continuations. Statements inside template expressions still count.
In Rust, `//`, `///` and `//!` lines are comments, and `use` blocks and `#[...]` lines are skipped like imports.

Preflight and CI run `bash scripts/check-edits.sh --all`. They check every `.ts` and `.rs` file, including
tests, fixtures and declarations. The `.tsx` exemption applies in both modes. Both modes also skip the Rust files of
the inspection eval's fixture repositories, which Carl reads as another project's code. The CI comparison base only
affects manifest selection. Run `bash scripts/check-comment-groups.sh --all` for the full comment check alone.

## Add an agent

1. Check the agent's published project paths and link the documentation in the table. Load `AGENTS.md`
   directly or through its supported import. Keep standing instructions there.
2. Confirm skill discovery from a clean checkout. If the agent needs its own folder, add relative links to
   `.agents/skills/`. Preserve CLI-generated variants. Expose any shortcuts through the shared workflow skills.
3. Connect each editing tool to the command below. Use the documented event and matcher, and return failures
   to the agent. Reuse an inherited hook when supported.
4. Add the paths, matcher and event to `AGENTS` in [agentParity.ts](../../scripts/agentParity.ts).
   Add a test for any new format. Check that a missing skill or an inactive hook fails preflight.
5. Exercise the hook from a subdirectory. Verify that nine uncommented statements in a new `.ts` file fail,
   a read skips the check, and fixing the groups clears the failure. Run `bun test ./scripts/agentParity.test.ts ./scripts/editChecks.test.ts`,
   `bun scripts/check-agent-parity.ts` and `bun run check`.

```bash
root=$(git rev-parse --show-toplevel) || exit 2; bash "$root/scripts/check-edits.sh"
```

## Design rules

- Keep each standing rule in [AGENTS.md](../../AGENTS.md). Keep specialized guidance in the
  [domain model](../../.agents/skills/domain-model/SKILL.md), [ingester guide](../../.agents/skills/ingester-authoring/SKILL.md)
  and other project skills. Pin vendored versions in [skills-lock.json](../../skills-lock.json).
- Use a deterministic check for repeated problems. Reserve reviewer judgment for meaning and accuracy.
  An edit hook gives the first diagnosis. Preflight and CI enforce the same limit on the repository.
- Report missing dependencies and timeouts. A failed check must return a nonzero status with enough information to fix it.
- Review findings against the code. Fix confirmed problems, record reasons for dismissals and turn repeated findings
  into checks where possible.
- Follow [git discipline](../../.agents/skills/git-discipline/SKILL.md) for staging, manual review, commits and pushes.

## Preflight and review

`git push` runs [preflight.sh](../../scripts/preflight.sh) through a
repo-routed [pre-push hook](../../.githooks/pre-push). It checks agent parity, all TypeScript and Rust comment groups
and changed manifests before Biome, the package boundary check, the Knip dead-code check, the component parity, client
parity, purchase path, and contract freeze checks, tsc, the workflow bundle check, the source reader's cargo checks and
release build, and the tests.
Knip fails on a file, export, type, or dependency nothing uses, and a file that
only a script or a `new URL(...)` loads is declared as an entry in
[knip.jsonc](../../knip.jsonc), beside the name of its loader. The component
parity check fails when both apps build a component of one name that does not
share its same-name `packages/core` component, unless
[parity.md](../mobile/parity.md) lists it with its kind and reason.
`bun run check` runs the same script on demand, so "green" has one
definition. [biome.json](../../biome.json) excludes vendored trees so the
gate judges only authored code.

### Layered AI review
The project `ship` skill runs CodeRabbit and Gemini locally. The CodeRabbit
GitHub App reviews every PR. [.coderabbit.yaml](../../.coderabbit.yaml) feeds
the project's own skills to the reviewer as guidelines, so review enforces
the same rules the skills set.
