# Design

## Context

At `efb30eb8`, the shared edit command selects paths through Git. The CI gate already calls preflight with the pull request base or previous push tip.
OpenCode, Claude Code and Codex use different adapters. The repository already links the two command shortcuts to `.agents/commands/`.
The full baseline has 376 failing files out of 3,397. This change covers them all.

## Goals / Non-Goals

Keep project rules readable within the default instruction budget. Make a missing connection visible in an offline checkout.
Keep editor work proportional to changed paths. Preserve every source line in the sweep.
Leave application behavior, fixture semantics, generated OpenSpec instructions and personal settings alone.

## Decisions

### Put the rules first

Keep standing rules and the gate in the root guide. Move lengthy route lookup details to a linked contributor reference if needed.
The current root file exceeds the [default Codex instruction limit](https://developers.openai.com/codex/guides/agents-md/) of 32 KiB.
A local configuration override would leave other contributors exposed to truncation.

### Discover skills through supported project paths

Use the [Claude Code skill links](https://code.claude.com/docs/en/skills) and direct discovery for
[Codex](https://developers.openai.com/codex/skills/), [OpenCode](https://opencode.ai/docs/skills/),
[Gemini](https://geminicli.com/docs/cli/skills/), [Cursor](https://cursor.com/docs/skills) and
[Grok Build](https://docs.grok.com/build/agents-window/skills). Document the terminal client's separate search path.
Keep generated agent-specific OpenSpec skills intact. Redundant copies can shadow the generated version.
Move workflow bodies to the shared skills and reuse the current command links for short argument-preserving instructions.
Point shortcuts at the skill file to avoid recursive invocation.

### Check the effective adapter

Follow the client parity pattern. A thin Bun command reports all violations from a testable reader.
Record supported agents and the paths they actually use. Compare the inventory against discovered skills and authored command files in both directions.
Verify real targets, frontmatter and matching workflow names. Identify generated files narrowly.
Check executable hook entries and tool matchers. A substring search would accept a comment or an echo.
Use existing edit fixtures to run the hook commands from a subdirectory, including the OpenCode plugin.
Use Gemini's [AfterTool](https://geminicli.com/docs/hooks/reference/) event with its file tools and preserve context discovery.
Keep [inherited Claude hooks](https://docs.grok.com/build/agents-window/reference/third-party-hooks) for Cursor and Grok Build.

### Keep one counter with two selections

Retain the default Git diff and the changed-manifest check. Add an explicit full mode for preflight.
Use NUL-delimited Git paths and batch the counter in one process. Spawning thousands of interpreters would penalize large edits.
Keep the single-path shell interface. Use the existing parser to distinguish literal bodies and declaration continuations from statements.
SQL in `platformDashboard.test.ts` and embedded code in `pairedSnapshots.ts` would change value if edited as source.
Check the generated route tree without hand editing or exempting its path. Exercise nine real statements beside long declarations.
Keep the limit at eight and the existing reset cases. Review all original failures even when parsing corrects a false positive.

### Prove each batch against an immutable revision

Record the complete original failure set before changing the checker. Read original bytes from Git at `efb30eb8`.
Accept only new standalone line comments recognized by the parser. Reject changes to existing lines, directives, types, literals or layout.
Compile each version with comments removed and maps disabled. Compare bytes for every file, including unchanged false positives.
Checking emitted JavaScript alone misses changes to types. A text-only search mistakes comment-looking string data for comments.
Keep tooling edits outside the swept paths. Refresh the Quality fixture's tree hash separately and rerun the fixture tests without changing what they assert.

### Preserve saved animation plans

The renderer hashes raw files, so comments in four inputs change its identity even though the frames stay the same.
Add the new fingerprint to the existing compatibility branch in `renderVideoScene.ts`. Verify the final file
against the baseline plus exactly that condition. Remove the condition in memory and repeat the strict source
and compilation comparison against the original file. Require both comparisons and the published-build test.

## Risks / Trade-offs

- Agent releases change discovery behavior. Link official references and document trust settings. Offline validation covers repository configuration, while a user's local overrides remain outside the gate.
- A numeric limit cannot assess meaning. Read each affected group, then skim the resulting comments together before accepting the package.
- A full scan costs more than an edit check. Exercise both scopes in isolated repositories and measure the final scan.

## Migration Plan

1. Capture the baseline and prepare the proof. Connect the shared rules, workflows, hooks and parity tests.
2. Sweep each package, app, evaluation and script in this change. Reconcile the results against every baseline path.
3. Require zero failures before enabling the full mode in preflight. Run the same gate locally and through CI.
4. If the gate fails operationally, restore the previous preflight invocation while correcting the fault. Keep the verified comments and all edit hooks intact.

Run `bun scripts/verify-comment-sweep.ts openspec/changes/unify-agent-setup-and-comment-groups/sweep.txt` from the repository root. Append a package path to verify one batch.
