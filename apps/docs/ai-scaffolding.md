# AI Scaffolding

How CarlNotes constrains AI-generated code. One canonical rule per concern,
deterministic gates at generation time, probabilistic reviewers layered on
top, and a human at exactly two decision points.

## The problem

AI agents write most of this codebase. Agents drift: they invent vocabulary,
duplicate structure, leave dead scaffolding, and skip conventions they were
told once. Review-time correction does not scale because the correction
itself is probabilistic. The fix is structural: enforce rules at generation
time with deterministic tools, use AI reviewers only for judgment, and keep
every rule in exactly one file so nothing can disagree with itself.

## Design rules

1. Determinism where possible, probability only where necessary. Formatters,
   type checkers, and hooks catch their rule set 100% of the time. LLM
   reviewers sample. When a reviewer finds the same issue twice, promote it
   to a deterministic rule.
2. Constraints at generation time, not review time. A hook that blocks a bad
   write beats a reviewer that flags it later. Advisory constraints drift;
   only exit-nonzero holds.
3. One canonical home per rule. Authored rules live in one file; per-tool
   paths are symlinks. Generated files stay where their generator puts them.
4. Gates fail loud, never hang, never fail open. Missing dependency: exit 2
   with a message. Wait loop: bounded with a timeout.
5. Independent reviewers with a triage protocol. Two engines agree: fix.
   Repeated nit: promote to a hook. Otherwise: dismiss with a reason. Two
   consecutive clean passes end review.
6. The human gates two moments: the staged changelist and the push. Agents
   stage every change as they make it. Agents never push.

## How it's built

### One canonical home for authored rules
Every authored rule is one file under `.agents/`; tools that read the open
standard get it natively, tools that don't get symlinks. Vendored skills pin
via a lockfile.
[domain-model](../../.agents/skills/domain-model/SKILL.md) ·
[ingester-authoring](../../.agents/skills/ingester-authoring/SKILL.md) ·
[git-discipline](../../.agents/skills/git-discipline/SKILL.md) ·
[skills-lock.json](../../skills-lock.json)

### Always-on context
[AGENTS.md](../../AGENTS.md) holds the rules that apply on every keystroke:
comment discipline, a package.json per workspace, the domain nouns, module boundaries,
script naming, and commit approval. [CLAUDE.md](../../CLAUDE.md) imports it and
adds only Claude Code specifics. A standing rule keeps package.json scripts
and the README in sync in the same change.

### Edit checks for coding agents

To add an agent, set its after-edit hook to run this line from anywhere inside the worktree.

```bash
root=$(git rev-parse --show-toplevel) || exit 2; bash "$root/scripts/check-edits.sh"
```

| Supported agents | Hook configuration |
| --- | --- |
| Claude Code, Cursor and Grok Build | [`.claude/settings.json`](../../.claude/settings.json) |
| Codex | [`.codex/hooks.json`](../../.codex/hooks.json) |
| OpenCode | [`.opencode/plugin/guardrails.mjs`](../../.opencode/plugin/guardrails.mjs) |

[`check-edits.sh`](../../scripts/check-edits.sh) ignores hook input. Git selects committed changes since the merge
base with `origin/main`, staged and unstaged edits, and untracked files outside Git's ignore rules. If `origin/main`
is unavailable, the command uses local `main`. CI compares against the pull request base or the commit before the push.

The command checks [comment groups](../../scripts/check-comment-groups.sh) in changed `.ts` files and
[workspace structure](../../scripts/check-structure.sh) for changed `package.json` files. Keep each group to
eight statement lines or fewer. Start each group with a single `//` comment in imperative voice.

The command exits 0 on success. On failure it sends diagnostics to standard error and exits 2.
Show those messages to the agent so it can fix every reported file. From the repository root, run
`bash scripts/check-edits.sh` to verify the fixes.

### A push gate no one can walk around
`git push` runs [preflight.sh](../../scripts/preflight.sh) through a
repo-routed [pre-push hook](../../.githooks/pre-push). It runs the same edit checks before Biome, the package boundary
check, the Knip dead-code check, the component parity, client parity, purchase
path, and contract freeze checks, tsc, the workflow bundle check, and the tests.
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
The `/ship` ritual runs CodeRabbit and Gemini locally; the CodeRabbit
GitHub App reviews every PR. [.coderabbit.yaml](../../.coderabbit.yaml) feeds
the project's own skills to the reviewer as guidelines, so review enforces
the same rules the skills set.
