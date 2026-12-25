# Design

## Context

`.vue` and `.svelte` are eligible text today. A page can call a script method from a template, reach a
helper through a framework convention and use a package without a single ordinary call at the import site.
The current reader misses those links. The npm source filter can omit the component altogether. A selection
saved before this change can therefore have the right files and still miss the caller.

See [the proposal](proposal.md) for the scope. The ten spec changes give the acceptance cases. The versions
below are relative to main with PHP support. Recheck them after rebasing.

## Goals / Non-Goals

**Goals**

- Make a report link open on the expression its owner needs to change, even across two scripts and a template.
- Use the same proof of a binding for incremental reads, local checks, verification, Quality and package uses.
- Keep the existing performance limits and privacy boundaries. Preserve usable work through a bad block,
  a failed lookup or a deployment in the middle of a read.

**Non-goals**

No project builds, framework execution, plugin loading, general type checker, generated framework output,
package installation, patching or patch verification. No new registry, report layout, public API field,
baseline format, database migration or service build stage. No real-repository Inspection, live notification,
backfill or prompt publication as part of this work.

## Decisions

### 1. Select the same files everywhere

Change the common path and test predicates in `inspectionFileRules.ts`, their use in `inspectableFiles.ts`
and the shared folder exclusions in `inspectionPackageChanges.ts`. Match whole path segments at every depth.
Preserve Git attributes, ignored paths, workspace selection, source roots, file size and binary checks.
Test the names in the [selection cases](specs/repository-inspections/spec.md), including `.test`, `.spec`,
`.story` and `.stories` before a component or companion suffix, test directories and recognized story
directories. Exempt real application routes named `stories` from a directory-only guess. Use one classifier
in prioritization, subject scopes, rechecks and expansion. A second selector in the reader could drift
from what the owner confirmed.

| Source | Performance | Quality | Security | Tech Stack |
| --- | --- | --- | --- | --- |
| Production component | Eligible | Eligible | Eligible | Eligible npm source |
| Test, spec or story | Omit | After production | Secrets in code only | Omit source, keep eligible metadata |
| `.nuxt/`, `.output/` or `.svelte-kit/` | Omit | Omit | Omit | Omit, including nested manifests |

Teach npm eligibility and `toPackageManifestName` that a component belongs to the nearest selected npm
workspace. Include `jsconfig.json` and the supported framework and bundler config inputs where needed, even
when the component is the only production file. Keep resolver metadata separate from executable evidence.
Carry eligibility through `inspectionFilePriority`, `inspectionSubjectPatterns.ts`, `inspectionScopes.ts`
and `inspectionStaticChecks.ts`. Test one ordinary path outside the usual page directories per applicable
subject. An incomplete filter restores that subject's eligible files. A filename alone proves no operation.

Raise `INSPECTABLE_FILE_RULES_VERSION` once per affected kind. On the reviewed main that means Performance,
Quality and Security 10 → 11 and Tech Stack (`upgrades`) 13 → 14 after the C# release.
Expire stale quotes through the current identity checks. Keep completed read evidence separate from the quote
version so unaffected projects can still use it. Increment only scanner versions whose output changes.

### 2. Keep one byte-for-byte source layout

Use the supplied `vue-reader.patch`. On 124 public apps the author compared 253,021 tags and 252,348
code regions to the official compilers. Blank markup in place and fit expressions, loops and handler
closures into the original byte spans. Keep every newline, script, import, location and excerpt in one
module at the original offset. Preserve original text for hashing, display, verification and secret checks.
Support Vue script, setup and external scripts, Svelte instance and both forms of module script. Use the
existing JS and TS grammars. Vue defaults to JS (including JSX) and Svelte defaults to the TS grammar for
valid export syntax such as `className as class`. Keep `.svelte.ts` and `.svelte.js` ordinary scripts.

Keep recovered syntax where usable. If the combined tree has errors retry scripts without transformed
markup. Isolate unsupported blocks such as CoffeeScript or Pug as text and keep independently readable
code. Preserve a single bounded file budget. An actual lost file remains a retryable gap.
Test CRLF, multibyte, same-line regions, malformed siblings and split batches.

### 3. Respect component scope

Use the patch's scoped bindings and exported component symbol. Svelte instance properties stay local.
Resolve `$orders` via `orders` only after a direct lookup fails, excluding runes and special double-dollar
names. Keep literal paths intact. Tag resolution checks local names and imports, options registrations,
self, Nuxt, committed `components.d.ts` and literal application registrations in order. Keep unknown dynamic
components, globs, context loaders and unresolved library names in scope without guessing edges.
Keep callback boundaries, watchers by key, lifecycle and effect registrations by call name, reactive
assignments by target and SvelteKit actions by enclosing declaration. Count loop and slot locals separately.
Handler references are real uses but run only on an event.

### 4. Prove imports without running configuration

Resolve against the whole selected tree. Pass the same supported config paths through `sourceReader.ts`
and the crate's resolver manifest predicate. Extend the existing path and workspace resolver. Interpret a
small set of literal declarations in syntax trees. Reject escapes, cycles, unresolved spreads, computed
keys, environment-dependent paths, arbitrary calls and competing targets. Do not import the config, invoke
a plugin, open an unselected file or fetch generated types. A repository-wide name search would connect
unrelated workspaces.

| Input | Proof of a target |
| --- | --- |
| Relative path or workspace package | Selected path, declared entry or uniquely matching export and subpath. Honor explicit suffixes, index resolution and supported extension settings. |
| TS or JS config | Nearest applicable static `baseUrl` and `paths`, including selected local inheritance. Preserve alias priority and match segment boundaries. |
| Bundler and framework config | Literal Vite or webpack `resolve.alias`, Nuxt `alias` or SvelteKit `kit.alias`, including a statically recognizable file-relative URL. Apply the declaring tool's base directory. |
| Nuxt | A confirmed project root, enabled discovery, a unique selected file or export and a use visible in that context. |
| SvelteKit | A confirmed root and default or statically configured library and route directories. Bind `$lib` to that library. Pair only applicable route files. |

For Nuxt, distinguish the older project layout from the `app/` layout and honor literal directory overrides.
Build names from [component paths](https://nuxt.com/docs/4.x/directory-structure/app/components) with
directory prefixes, repeated segment removal, kebab and Pascal spellings and supported client, server
and lazy forms. Follow the selected [composable exports](https://nuxt.com/docs/4.x/directory-structure/app/composables),
including default names and explicit index re-exports. Respect default scan depth and disabled imports.
Limit [server utilities](https://nuxt.com/docs/4.x/directory-structure/server) to the server context.
Allow both client and server variants of the same component, including lazy names. Follow layers,
literal imports directories and export stars. Index exports in `reading_linker.rs` after all files arrive.
In app code take direct files of composables, utilities and Nuxt 4 app types. In server code use nested
server utilities. Both see direct shared utilities and types. Prefer declarations to re-exports and
camel-case default file names. A visible local binding takes priority. Detect a naming conflict before accepting any implicit reference.

For SvelteKit, follow the [project layout](https://svelte.dev/docs/kit/project-structure),
[route files](https://svelte.dev/docs/kit/routing) and [loader dependencies](https://svelte.dev/docs/kit/load).
Connect a page to its applicable `+page` and layout loaders, including server data, and follow actual parent
layouts and route resets. Treat `+server` endpoints as their own entries. Keep framework data dependencies
as references. A route relationship by itself is no JavaScript call. Record actual uses at the consuming
expression. Do not assume every export in `$lib` is globally visible.

Use the discovered loader as the implicit caller in SvelteKit. Exclude generated `./$types` and
framework virtual modules from missing imports. Read committed `auto-imports.d.ts` and `components.d.ts`
as resolver metadata. Retain the patch's static bundler settings in every selection.

A consumer whose resolution remains uncertain stays eligible. Retain its path and the cause in the current
read. Include affected unresolved consumers conservatively when their project or config changes. If the
affected set cannot be bounded safely, use the existing wider selection for that subject. No guessed edge,
unused-code finding or package recommendation can depend on an unresolved use.

### 5. Keep callers across batches and baseline changes

Keep all syntax and rule matching in Rust. Ordinary reads make one join after all selected files arrive.
After a reader failure splits a selection, supply the selected component, export and registration files
alongside each source batch so the same Rust code can resolve implicit references, index modules and row
requests. The parent counts each file only in its own batch. Limit optional companions to 1,024 paths
and 2 MiB per batch. If they exceed either bound omit the set, and if an additional input fails retry
the batch without companions. In those recovery cases a convention-only edge outside the batch can be
missing. Written imports, Nuxt component names and SvelteKit loaders still see the selected path list.
Check split parity with config, importer, helper, index and component in different batches.

- A real cross-file use emits the immediate import reference and a live call with its original line. Keep
  a tag and a handler as uses even without parentheses. A proven implicit import behaves like a written one.
- For `export { default as Card } from "./OrderCard.vue"` and a second rename, keep the caller's index path.
  Normalize the call to the unique underlying exported name for the existing re-export walk. A component's
  implicit default can use its source-derived component identity. If the default is anonymous or the name
  collides, retain a proved direct reference to the resolved target as well as the index. Never match the
  generic word `default` across unrelated files. Ambiguity stays unresolved.
- Keep `toStoredInspectionMap` unchanged in meaning. Store distinct `(name, path)` pairs only when the
  referenced file does not declare the name and a selected file exports it. Store no call lines, local
  calls, direct calls, template bodies or separate framework graph. Retain full evidence only for the live read.
- Expand from changes, additions and removals through imports, callers and re-export calls in both maps
  using `inspectionReadNeighbors.ts` and its existing walk limits. Compare effective references for unchanged
  consumers after alias or convention changes. Use the old map for deleted links and the new map for current
  links. Filter every result against the current selection. Test a TS importer of a component and the reverse,
  a template-only child, an auto-import, two index files, deletion, duplicate basenames, cycles and unrelated files.

Append `vue` and `svelte` to `SYNTAX_LANGUAGES`. Extend `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` with only
the final component suffixes. Continue using `needsSyntaxBaseline` in planning and rechecks with the
selected snapshot. Keep legacy evidence decoding, every earlier syntax language and map version 2. No new
per-language marker. An untouched Topic, generated output and `.svelte.ts` alone have no new refresh cost.

| State when support changes | Action |
| --- | --- |
| No previous Inspection | Keep `first`. |
| Completed baseline lacks syntax for a selected component | Preview and execute one full read with reason `baseline`. Bypass stale unchanged-evidence shortcuts. |
| Incremental pass resumed before its selection was pinned | Re-plan as full before any finding spend and continue on the same Inspection. No early close or gap from replanning. |
| Selection already pinned | Resume the pinned paths and excerpts, reuse finished steps, record the `baseline` gap and publish. Keep the last complete baseline. |
| Refresh finishes | Only a complete read advances the baseline and inspected commit. A gap leaves the next eligible read full. |

Reuse `inspectionReadBinding.ts` and the existing checkpoints. Test the two resume paths around the pin
and the first charge. Keep Temporal command order unchanged. Any necessary workflow command change must
preserve replay with `patched()` and a history test.

### 6. Match operations and verify what they cost

Reuse JavaScript and TypeScript syntax walks and ast-grep rules with their existing names. Run them on
the relevant code regions, including expressions, with their enclosing template context. Preserve evidence
for model and worker registrations and the existing operation checks. Avoid treating a client render as
a server request. Add bounded observations for operations only the framework establishes.

| Static check | What qualifies | Report type | Evidence that keeps a control clear |
| --- | --- | --- | --- |
| `loopQuery` | A Vue `v-for` or Svelte `{#each}` evaluates a request per item directly or through a proven helper | `nPlusOneQuery` | Batch load, shared result, effective cache, click-only invocation |
| `unboundedRead` | A growing input reaches a loop in full with no upstream or rendering bound | `unboundedQuery` | Constant items, effective page size, window or virtualization |
| `unboundedRead` | Repeated updates traverse a growing list through a deep watch that writes or sends the whole list | `deepWatchOnGrowingData` | Fixed small object, narrow getter, effective depth bound or no repeat evidence |
| `blockingRequest` | A page loader, async setup or setup with top-level await delays the second independent read until the first settles | `sequentialPageRequests` | Data, auth, control or ordering dependency, side effects, prestarted promises or parallel work |

Include requests by a row component reached through a tag or index, a direct helper or lifecycle hook.
For adjacent independent result-bearing reads in loaders, setup, `useAsyncData` and mount hooks, cite the
second await and the first. Exclude control-flow breaks, writes, authorization and response decoding.
Use path and export evidence for declared Kit and Nuxt projects only. Components declare no routes.
Ignore `$state.raw`, fixed browser URLs and sanitized HTML. Check dynamic server fetch and SQL text,
raw HTML sinks and exposed browser secrets. Protect discovered entries and pattern-loaded components
from cleanup, and keep markup out of structure and logic duplication.

For each candidate carry the originating loop, watcher or wait and the source of growth, repeated work or
second request. Check that a request result is needed for the page and safe to start sooner. A second
`await` or a `deep: true` flag alone proves nothing. Resolve a local method or imported helper through
its binding. Bound traversal and stop on cycles. Keep a lead for review when proof is incomplete and
withhold a finding until all required evidence is verified.

The last two cases need two additions to the closed Performance finding list. Labeling an asynchronous
page wait as synchronous I/O would tell the owner to fix the wrong thing. Add both types to the contracts,
subject defaults, validation and versioned `inspection-performance-findings` prompt (v20 → v21 on this
base). Only include the extra type names, schema options and wording for snapshots with components.
Prove byte-identical model requests for every other repository. Use `frontendRenderingAndBundle` for these two types. Keep the four existing types, all controls,
model routes and labels. The first two rows already fit the prompt's existing request and list meanings.
No new check name or report section is needed.

In `performanceCandidates.ts` keep the existing request-root filter and same-line suppression for
synchronous work. Accept the page case only with proven loader or setup scope, the frontend subject and
a bounded, reader-produced observation with the two locations. Carry it through the candidate conversion
instead of discarding everything except worker observations. A page wait cannot suppress an unrelated
query on the same line. Cross-check the original spans during verification. Update script-only path
filters for real component script operations. Preserve separate mechanisms when a list has both problems.

- **Quality** uses whole-selection reachability before claiming an unused file, declaration or dependency.
  Account for template uses, route entries, auto-imports and local re-exports. Base `functionStructure` on
  the actual method and duplication on verified code spans. Ignore framework scaffolding alone.
- **Security** reuses script checks and follows raw HTML bindings (`v-html` and `{@html}`) through the
  existing input and effective-control checks. Keep escaped interpolation and sanitized values clear.
  Run Secrets in code across the original selected text and mask before excerpts, model requests and output.
- **Every kind** keeps the same verified-evidence merge, including across files. A decision that could
  remove a verified finding requires the kind's finding model (Fable, Opus for Security) and a concrete
  contradiction in pinned code at the cited path and line. Otherwise keep the finding and record the doubt.
  Save stage, reason and location for corrections, rejections and removals. A cheaper Fix Prompt writer has
  no veto. Test the released client's existing unknown-value decoding, frozen contracts and the report
  surfaces before exposing either new type. Preserve all old identities and stored values.

### 7. Join component uses to existing npm evidence

Feed verified imported symbols, aliases, re-exports, tags and handler uses to `readNpmDependencies` and
the current npm call-site path. Respect the selected direct declaration, compatible lock resolution,
installed version, runtime and peers. Resolve project aliases and local overrides first. Keep the import
line and actual use, including original path, member and range. A tag spelling, filename resemblance,
ambiguous barrel export or dynamic binding is insufficient proof. A skipped use is no recommendation.

Keep main's private npm eligibility and registry behavior unchanged. Preserve its archive evidence and
known-version checks. A stricter rule requiring external proof for a canonical archive is an owner choice.
Use committed declarations before the measured catalog of 9,600 names. Only for an unowned tag compare
case- and hyphen-insensitively against declared packages up the workspace chain, then one `bringsIn`
hop if none matched. Require one owner. Test ambiguity, real call lines and no private data leakage.

Keep registry access behind `readRegistryDocument` and `runWithRetries`. Reuse compatible release
evidence, ranking and Fix Prompts for features to adopt, replacements and changes to review. Isolate a
failed dependency. Continue other packages, retry with backoff and use the existing recovery path.
A lasting gap gets a reason and incomplete coverage. Keep every verified finding, Fix Prompt and report
card. Grade only completed areas. With none finished, show issues and coverage without a numeric score.
Test interim updates, final media and one report email through stubs only. No real delivery.

### 8. Prove the reader before paying for findings

Freeze `event-tickets` (Nuxt) and `library-loans` (SvelteKit). Plant a script, template and discovered
caller problem in each with matched controls. Build using Nuxt and Svelte check plus Vite in isolated
fixture copies. Test all static evidence and both incremental directions offline. Grade both full reads
and the Nuxt paired change, with a fresh predecessor. Add an actual component operation to the existing
npm fixture. Keep the legacy denominators, clean controls, extra limits and repeat rules.

Record all model requests with the provided local recorder on main and on the finished branch. Compare
sorted hashes by suite, including call counts and model. Only new and changed suites need payment.
Name every unchanged suite with its before and after proof. Order new suites first, then affected JS and
TS, then remaining changes. A missing recording cannot count as equality. Repeat the comparison against
the integrated base if C# or Ruby lands. Save local source snapshots at steps 4, 7 and 10.

**Spending and recovery**

- Use an unpaid component release rehearsal beside the existing root scripts.
  Set `INSPECTION_EVAL_LIMIT_DOLLARS=60`. Keep one new `INSPECTION_EVAL_LEDGER` throughout. Read prior
  prices only from `INSPECTION_EVAL_PRICE_LEDGER` and the existing recorded results. Keep the price
  history read-only. The rehearsal makes no paid calls and prints the price source and total.
- Use the latest complete matching result, then the existing recorded fixture references. Until each new
  suite has its own result, use full `freight-gateway/performance`, incremental `model-calls` or full
  `tech-stack` as appropriate. Take the greater of recorded receipt spend and receipt count times the
  mean of the latest 200 settled charges. Add predecessor cost and round up to cents. Missing usable
  prices block paid work. Never invent a price from a token guess.
- Start paid work only after offline proof, with the same command without `--plan`. Before each attempt
  account for settled spend, all active holds, the next estimate and one extra hold of at least $5 or the
  largest admitted reservation, whichever is larger. Stop before the sum reaches $60. Keep the atomic
  per-call reservation check, including for concurrent calls. Never raise the limit automatically.
- Save inputs, attempts, labels, misses, extras, controls, decision reasons and locations, model receipts,
  estimates, actual costs, holds and any refused call and amount. A refusal or cap stop blocks a pass.
  Resume only compatible unfinished attempts on the same record under the existing owner-controlled rules.
  End a capped hand-off with every unrun suite and attempt, its estimate, their total and the lowest
  whole-dollar cap strictly above spend plus pending holds, remaining estimates and the extra hold.
  Name the ledger ceiling if no permitted cap suffices.

### 9. Keep real work in the size test

Use `scripts/inspectionReaderBenchmark.ts` and the current measurement flags. Repeat whole projects at
unique roots with their own config, manifests, aliases and indexes. Finish the last project. If many tiny
files hit the archive entry bound, scale valid repeated operations inside script bodies and template lists
with distinct local names, preserving single headers, declarations, control flow and component boundaries.
Keep existing per-file and repetition limits. Repeating the entire component inside one file would mostly
measure invalid markup. Never use comments or filler to reach the target.

Run the Nuxt tree, the SvelteKit tree and the combined fixture repositories of every supported language.
Include the owning npm metadata and actual component call sites for Tech Stack. Run all four kinds on
each tree. For each of the 12 combinations start a fresh, network-disabled Linux amd64 worker container
with 8 GiB and the matching release reader. For example, measure the Nuxt Performance case with

```sh
bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/event-tickets/tree --kind performance --scaled --size-mb 345 --slots 2 --static-checks --snapshot-child --idle-worker-mb 450 --runs 3 --json
```

Require three completed cold repetitions, two concurrent slots each reading at least 345,000,000 prepared
bytes, all reads and applicable checks under 45 seconds, each limited process or tree below 384 MiB and
the container below 4 GiB including 450 MB of idle worker usage. Check each peak as well as the medians.
Retain raw results, input size, process times, peaks, stored-map decoding, mapped files, symbols, calls,
candidates and package uses. Compare sentinel locations and copy-local edges with an unscaled read.
A missed measurement, text fallback on a valid fixture, stopped series or partial read is unverified.
Profile and fix the limiting stage, then repeat at the same size.

## Risks / Trade-offs

- **Malformed or dense markup** → Bound all attempts per file. Exercise deeply nested blocks, long strings,
  expression storms and cyclic names. Retain independent blocks and record real gaps.
- **Overconfident imports** → Separate proof from eligibility. Ambiguity can cost a wider read, but cannot
  authorize a removal, package lookup or a guessed call.
- **Extra memory for bindings** → Intern repeated names, discard temporary facts early, enforce walk
  budgets and compare split and single-batch results. Use the existing collection points in check children.
- **Version overlap** → Keep language additions local, rebase, compare the shared lists, regenerate rule
  digests and retest both stories. Verify released readers before a new finding type can reach them.

## Shared Mac

Work only in this isolated worktree. Use Redis port 1 for checks and the shared directory lock for
heavy work. Leave other sessions, model proxy and databases alone. Check the supplied folder and run
the planted cases after each step. No UI changes. Before the full gate, fetch main and take the next available rule numbers, even
if C# or Ruby is still pending. Report any pending integration. Apply structure fixes without deleting files.
List proposed removals for Evan. Stop at ship step 12 before archive, commit or push.

## Migration Plan

1. Rebase on main. Preserve every other language's entries. Take the next selection versions and the next
   matching Rust and contract rule versions (both 6 → 7 after C#). Register changed rule inputs and
   refresh their digest. Keep the map at 2. No historical row or stored episode changes.
2. Run the offline suites, contract checks, size measurements, priced gate, strict proposal validation
   and `bun run check`. Record exact results and gaps. Check the existing 30-minute `source-reader` job's
   disk and resource budget with a clean release build. No Dockerfile change. The existing CI job tests
   and builds the crate, then `publish-source-reader` publishes its content-tagged binary for image copies.
   CI measures the actual runner when the owner releases.
3. For a later authorized release, deploy matching reader, contracts, pipeline and bundled prompt before
   publishing the matching prompt revision. Check the deployed tag and prompt against the tested ones.
   Observe existing timing, coverage, gap and receipt measurements. Evan performs real-repository checks.
4. To roll back, restore the prior compatible prompt and paired worker and reader images. Preserve pins,
   checkpoints, charges, reports and both old and new evidence. Verify downgrade behavior for already stored
   component finding types first. If an older worker cannot decode them, keep the compatible decoder and
   revert only the component production paths. Never clear all Topics' baselines or repeat paid work.

## Integration decisions and checks

At `22a53ab6`, PHP is the newest supported language. Take reader version 6, selection versions 10
(Performance, Quality, Security) and 13 (Tech Stack). Include the published tag catalog in the embedded
rules digest. Leave the map at 2. Retain main's npm evidence policy and its handling of canonical tarball URLs.

Match a component's Performance vocabulary to the actual selected files, including the small-repository
session that omits a directory map. A file-derived component name can be verified at its first line without
a matching declaration token. Preserve the earlier session limits, model roles and verification rules.
The first trial exposed both cases. After correcting them, only the three new fixture requests changed.
Rerun those on the original ledger. Keep the npm results from the first trial.

Use the nearest package boundary to keep a component loader in a sibling package from hiding a Cleanup
candidate. Treat generated type names as metadata. Bound static config expansion across sibling calls and
constants. A local HTML sanitizer protects only an unmodified binding in its own scope. A safe operation
can never clear a separate unsafe operation on the same line. A module script runs once and a setup or
instance script runs for each row. Retain every rendering line and share repeated observations.

The local host runs Linux arm64 containers natively. Record emulated amd64 separately. An emulated
time is not a production timing claim. Compare the native run against the original resource bounds,
and leave native amd64 CI confirmation explicit if no matching runner is available.

### Review decisions

At `83a6affb`, C# and Ruby have not reached main. The new versions still follow PHP. Preserve the
package names and ownership data from the supplied catalog exactly. Apply the project's JSON formatting
and compute the version 6 digest from the formatted bytes. No npm public-package eligibility rule changes.
A credential or an explicit port can identify a server even when its name ends like a source file.
Mask it before model input. The recorded requests remain the comparison for unrelated languages.

Bound a path helper before collecting its arguments and count each intermediate path against the expansion
budget. Treat unquoted Vue HTML directives like quoted ones. Split reads still cap each response at the
remaining allowance. Charge only the batch's retained entries against subsequent reads. An interrupted or
different paid checkpoint still blocks execution. A dry comparison writes a separate proof by revision.

Keep a bounded, per-thread index of up to 1,024 possible matches for repeated framework source. Check
the actual unresolved names and page request facts for equality before sharing storage. Resolve every
destination against the current file's own package. Identical files can call different helpers in different
packages. Test that only the project whose helper makes a request receives the row finding.

Make prompt and verification eligibility agree when a partial symbol map omits a component. Consult
both the selected files and the supplied map. A loader by itself still has no component finding types.

### Follow-up checks

Count the full text of nested request and watcher arguments against the script's existing scan budget.
Cache a row's startup lookup even when it has no matching request. In Svelte, track each block's item
and index separately from the list and the optional key. A raw HTML expression using an item cannot
inherit a trusted constant from outside the loop. Its empty branch sees the surrounding bindings.
Treat ambiguous destructuring conservatively in this check.

Keep the original four saved comparisons frozen. Reconstruct their earlier npm input by omitting only
the new Preview.vue file, then check the original input and predecessor digests. Continue validating
the current fixture in its own tests. When a changed baseline Performance fixture reports extras,
a missing same-mode peer makes the combined cap unproven. Never buy unchanged peer runs to fill that gap.

Use the reader's script pattern walker for a destructured Svelte item. Only the declared alias can
hide a trusted outer binding. Do not treat the key, the default expression or the optional list key
as a declaration. In the Quality child, index only reportable script exports and nonempty import
edges. Build indexes in one pass and release the lookup table before checking reachability. A script
without an importer could never produce an unused-export lead. Its file can still be unused.

Fast-forward to `efaa00c2` for final review. Calendar and a PHP test timeout are the only incoming
changes since `83a6affb`. The complete pending change matches byte for byte across the fast-forward.
The PHP test changes the image tag without changing release source. Neither C# nor Ruby has landed.

Take in `273db21d` before the integrated gate. Its dismissal history goes to field notes and uses a
separate eval. None of the 928 recorded inspection finding requests changed after integration.
C# and Ruby are still absent, so keep the versions above.

### Main now defaults to Opus

Take in `33c4c151` before the full gate. Its shared Performance and Security response fragment
remains in both prompts. Insert the two Performance types and component fragment only for eligible
snapshots. Resolve the overlap by keeping both variables. The saved Vue additions and removals
match after the merge. No reader, selection or map version changed on main. Neither C# nor Ruby
was present at the gate.

Rebuild the stock reader and capture main again before restoring the component change. Compare that
recording to a new one with the same Opus default. The 28 unchanged suites have 850 matching requests.
All five affected suites changed their model requests since the last paid pass, so price and run
those five with `anthropicStandard` on the original ledger. Keep the earlier Fable checkpoints for
comparison. Bind all decisions to the new recording. Keep the limit at $60.

### Limits and reliability after integration

Count every byte examined while looking for a regular expression's closing slash against one linear
allowance per Svelte expression, including failed attempts. A division does not spend this allowance.
Test malformed patterns on a long line as well as ordinary division and regular expressions.

Require all three reports before scoring a repeated suite. A partial report earns a failed round.
The two other rounds can still meet the existing two-of-three rule. A single partial attempt, a missing
round, an interrupted checkpoint, a refused reservation or a budget stop cannot pass. Only finished
reports may contribute a peer's count of extras.

### Measured outcome

All 12 combinations completed. The slowest step took 33.435 seconds against a 45-second limit.
The largest process tree used 375.25 MiB of 384 MiB. The highest container peak was 3.20 GiB of 4 GiB.
These are the native Linux arm64 runs in the [measurement table](../../../apps/docs/deployment.md#vue-and-svelte-checks).
Production linux/amd64 runner disk and native timing remain unverified.

### Integrate the live C# release

Rebase on `f2c0e743` after all five production services report that revision. Use reader rules 7,
Health Code selection 11 and Tech Stack selection 14. Set Cleanup to 10, Structure to 11,
Duplication to 6 and Secrets to 12. Keep map 2. Ruby has not landed.

Keep C# declarations, designer files and component companions separate in split reads. A query
can cite a component companion in another batch of the same selection. Exclude locations from
unselected build and designer files. Keep the generated C# exclusion before measuring scripts,
and run the component fixture checks in their own runner.

The C# revision excludes `in` from source terms that prove a clipped module citation. The recorder's
generic explanation no longer matches the `v-for` at `pages/index.vue:7` on that word alone.
Keep that check. The full and incremental Nuxt recordings change, so price both again on the
original ledger. All 31 unchanged suites match the C# stock recording. The SvelteKit and two npm
recordings match the previous paid results.
