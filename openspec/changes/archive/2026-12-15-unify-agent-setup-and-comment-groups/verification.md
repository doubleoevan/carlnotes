# Verification

The repository-wide comment check passes. The comments alone preserve compiled output for all 376 baseline files.
One separately verified condition preserves the published renderer identity for saved animation plans.

## Sweep

At `efb30eb860dac0120e8d9ead81a5b55faf4a9ba8`, the original shell script failed 376 of 3,397 tracked
`.ts` files. [sweep.txt](sweep.txt) lists every one. The proof checks the inventory digest, reads each original from
Git, preserves all original lines, checks that the sweep adds standalone line comments and compares the compiled
JavaScript byte for byte. Run these commands from the repository root, using the archived change's
`sweep.txt` path after archiving.

```bash
bun scripts/verify-comment-sweep.ts openspec/changes/unify-agent-setup-and-comment-groups/sweep.txt
bash scripts/check-comment-groups.sh --all
```

| Area | Files verified | Files edited | Comments added |
| --- | ---: | ---: | ---: |
| packages/contracts | 16 | 16 | 50 |
| packages/client | 6 | 6 | 13 |
| packages/core | 57 | 57 | 225 |
| packages/nightshift | 1 | 1 | 2 |
| packages/server | 9 | 9 | 52 |
| packages/db | 38 | 38 | 181 |
| packages/emails | 2 | 2 | 7 |
| packages/models | 4 | 4 | 9 |
| packages/pipeline | 93 | 93 | 761 |
| apps/api | 63 | 63 | 366 |
| apps/worker | 14 | 14 | 79 |
| apps/web | 28 | 27 | 208 |
| apps/mobile | 22 | 22 | 158 |
| evals | 18 | 18 | 124 |
| scripts | 5 | 5 | 21 |
| **Total** | **376** | **375** | **2,256** |

The original line counter still reports four paths when run against the edited tree.
In `apps/web/src/pages/trust.ts`, `apps/worker/dashboards/platformDashboard.test.ts` and
`evals/inspection-findings/pairedSnapshots.ts`, the long runs are embedded Markdown, SQL and TypeScript text.
The fourth is the generated declaration in `apps/web/src/routeTree.gen.ts`. The generated source remains unchanged.
The counter checks all four files. It recognizes multiline data and type continuations, and counts statements
inside template expressions. The limit remains eight and `.tsx` remains exempt.

The Quality evaluation fixture hashes its file contents. Its manifest now records the new tree digest.
All ten fixture tests passed without changing the expected findings.

## Agent setup and enforcement

The six-agent check passes on the repository. The edit command checks changed files and preflight uses
`--all`. CI invokes that same preflight script. The 34 focused tests passed, including missing rule imports,
inactive hooks, inherited hooks, copied or external skills, command-only workflows, unsafe links and both comment check scopes.
The tests exercise the configured commands and the OpenCode plugin offline. They do not launch six interactive clients.

```bash
bun scripts/check-agent-parity.ts
bun test ./scripts/agentParity.test.ts ./scripts/editChecks.test.ts ./scripts/commentGroups.test.ts ./scripts/verify-comment-sweep.test.ts ./evals/inspection-findings/inspectionFixtures.test.ts
openspec validate unify-agent-setup-and-comment-groups --strict
```

## Full gate

`bun run check` passed the full scan of 3,405 files, agent parity, Biome, component conventions, boundaries,
pins, Knip, component and client parity, purchase paths, contract freeze, TypeScript and Temporal workflow bundling.
The local run recorded 8,038 passes, 46 skips and 46 failures. A clean checkout of the exact baseline reproduced
all 46 failures and also reported one unhandled error. No additional test failed.
Local servers, Temporal and the process listing command encountered environment restrictions.
The two browser smoke commands were also run independently. Chrome closed during startup in both.
The web, docs and Storybook builds passed, as did the built dependency check. The CI gate on the pushed commit
is the full verification run with local test servers and Chrome available.

## Saved animation plans

The renderer reads raw bytes from `pictureAnimation.ts`, `pictureAnimationChoices.ts`, `planPictureAnimation.ts`
and `reviewedAnimation.ts`, among other files. Their new comments change the build fingerprint.
The existing saved-plan assertion failed before the compatibility mapping and passed afterward.

| Fingerprint | Value |
| --- | --- |
| Current source | `658740eb2e6635285c93208d8ca89c97c0cdd7d8fd5940e756710f2e74637290` |
| Published build | `bc35731dab1550e02a3b9d560aa35b7d654663a709539c69d03c267ed339812e` |

The approved condition in `toVideoSceneBuildHash` maps that fingerprint to the published build.
All 13 tests in `packages/pipeline/topicVideo/pictureAnimation.test.ts` passed. The proof checks the shipped
renderer against the baseline with the one condition added. It also removes the condition in memory to verify
the comments against the original baseline. Tests reject a missing, moved, changed or repeated condition,
any other executable change and the same condition in the ordinary comments-only comparison.
