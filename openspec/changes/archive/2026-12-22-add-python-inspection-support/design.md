# Design

## Context

The Go path already connects a grammar, the repository map, rule candidates, manifest facts and bound package uses to one report. Today `language.rs` names Python but sends it to the line reader. The Tech Stack picker expects either `package.json` or `go.mod`.

The existing source-reader spec even uses Python as its example of a language without a grammar. The picker spec refuses Python-only selections. The proposed deltas update both examples and clarify the test and lockfile exceptions.

## Goals / Non-Goals

**Goals**

Give the finder verifiable Python evidence in the same pass as other languages. Preserve incremental reads elsewhere. Keep useful reports through registry failures, partial reads and worker restarts.

**Non-Goals**

Do not run Python, install dependencies, execute configuration, fetch a repository-supplied index, produce patches or verify a patch. Keep the existing report, controls, Budget, delivery and recovery flows. Keep the existing inspection kinds and map version. Do not backfill stored data. The release follow-up revises the Performance and Quality finder instructions to correct the misses in the first evaluation.

## Decisions

### 1. Select files once

Use `inspectionPathExclusion` for shared exclusions, including stored package evidence. Align `inspectionFileRules.ts` and `inspectableFiles.ts` with it. Match directory segments at every depth. Keep existing `build`, `dist` and `__pycache__` coverage. Add the remaining environments, caches and `*.egg-info`. Preserve Git attributes, module boundaries, priority, byte ordering and existing size limits.

Use one test predicate for `tests/`, `test_*.py`, `*_test.py` and `conftest.py`. Quality admits these files. Security admits them only for Secrets in code. Performance and Tech Stack omit their code. Preserve Tech Stack’s test dependencies and configuration. Apply the same rule when imports, tools or incremental neighbors expand a selection.

Extend `packageManifestPaths.ts`, `measureRepository.ts` and `pinnedPackageChangeRead.ts` together. A Python workspace needs selected production `.py` source and a governing declaration. Use the nearest applicable project, including inherited root metadata for a selected subfolder. Never borrow a sibling’s declarations. An oversized or invalid inner manifest is still a boundary.

Allow a Python workspace to have several declaration paths. A single filename per ecosystem would lose requirements-only projects. Recognize `requirements.txt`, variants such as `requirements-dev.txt`, and `requirements/*.txt` or `.in` files. Retain the actual declaration path. Match selected lockfiles through the existing metadata allowance. Count each file once, including locks already in the snapshot. Keep the 200,000-byte source file limit. For larger eligible locks, use the existing supplemental metadata path below 2,000,000 bytes. Apply folder, attribute and remaining-byte checks there too.

### 2. Parse once in the Rust source reader

Enable only the Python grammar beside Go in the pinned ast-grep dependency. Add `python_syntax/` next to `go_syntax/`. Extend the Rust request and result types and `packages/contracts/sourceReader.ts` together. Register Python in `isSyntaxLanguage` so `inspectionSymbolRanges.ts` can verify qualified names. A second parser in TypeScript would duplicate the binding rules.

Use the existing iterative walk, deadline and streaming model. Track class, function, method, decorator, async and nested scopes, parameters, comprehensions, aliases and local shadowing. Include leading comments, decorators and the final body line. Retain route, job, query and queue signals so the finder sees request reachability and scope. Recover useful syntax where possible. Isolate unread files with the current split and retry path.

Read project metadata before bindings. Extend both the Rust resolver and the batch manifest filter in `sourceReader.ts`. Index selected modules by owning project, package and relative path. Respect explicit static package roots, including setuptools package directories and [Poetry package declarations](https://python-poetry.org/docs/pyproject/#packages), then conventional `src/` and flat layouts. Resolve relative dots within their package. Prefer a proven local module over a distribution. Leave ambiguous namespace roots and dynamic imports unresolved.

Treat imports, re-exports, aliases and literal `__all__` entries in `__init__.py` as export bindings. Link each to its proven origin. Keep the initializer as a reference and call target, using the original exported name for the walk. Do not manufacture a local declaration that stops the walk. An explicit export of an underscored name remains reachable. Bound wildcard expansion to statically known exports.

For example, `stock/__init__.py` exposes `fetch` from `.store` as `load`. A call to `load()` in `api.py` records the package entry, `fetch` and its line. The entry references `stock/store.py`. The stored call keeps only the entry path and `fetch`. Changing or deleting the definition brings back the API caller.

Keep only compact binding facts after parsing. Resolve initializer chains after linking names, including across split batches. Where a split needs aliases from another batch, pass bounded initializer facts alongside resolver metadata. Never stream the full selection for every batch. Test equivalent one-batch and split output, cycles and ambiguous names.

### 3. Keep check names and distinguish candidates from findings

Put Python rules in the existing per-kind folders under `crates/source-reader/rules/`. Use syntax predicates and shared scanners. Deduplicate by subject, check, file and line. Suppress equivalent line matches when syntax disproves them. Keep cross-language release detection, secret redaction and other independent signals.

| Subject | Existing check | Positive evidence and control |
|---|---|---|
| Database queries | `loopQuery` | Per-item Django ORM or SQLAlchemy evaluation, including a lazy relationship access inside a loop. Ignore eager-loaded and batched relationships. |
| Database queries | `unboundedRead` | Materialized or exhausted results without a proven bound. Follow local query variables, slices, limits, single-result calls and pagination. |
| Hot-path I/O | `blockingRequest` | Synchronous HTTP or file reads inside a reachable async handler. Exclude async clients, thread offloads and startup reads. |
| Concurrency and jobs | `unboundedRead` | `asyncio.gather` consuming an unbounded iterable. Exclude fixed arguments and proven bounded batches. |
| AI guardrails | `modelCall` | Bind OpenAI, Anthropic, LiteLLM and LangChain clients and aliases to actual calls. Ignore unrelated methods and strings. |
| Worker reliability | `workerQueue` | Recognize Celery task decorators and registrations, RQ queues and workers, and Temporal worker registrations with their queue evidence. |
| Structure | `functionStructure` | Apply the existing 80-line and nesting-depth-4 thresholds to functions and methods, including async definitions. |
| Security | `shellCommand`, `dynamicCode`, `rawQuery`, `rawHtml`, `fileSystemPath`, `requestUrl` | Use existing defensive checks for operations with changing inputs. Test fixed literals, safe parameter binding, escaped output and redacted secrets. |

The Performance check union has no gather check. Reuse `unboundedRead` for unbounded input with subject `concurrencyAndJobs`. Keep `unboundedFanOut` as the finding type. Qualify database-only filtering in `performanceCandidates.ts` by subject. A semaphore can bound active work while leaving task creation unbounded. Trace the fixture’s bounded page as well as its semaphore. Verify the actual cost before reporting any candidate.

[Django’s evaluation rules](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#when-querysets-are-evaluated) make a bare lazy `.all()` insufficient proof of a database read. Follow its consumption. For [SQLAlchemy async relationships](https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html#preventing-implicit-io-when-using-asyncsession), test the fixture’s `awaitable_attrs` access and its eager-loaded control.

Use Python imports, bindings, entry points and declarations in Quality’s existing cleanup and structure checks. Keep clone detection. Withhold unused-code claims when dynamic loading, an incomplete map or ambiguous package ownership defeats proof. Keep ordinary subject reads available if a scanner fails.

### 4. Refresh only obsolete Python baselines

Keep `INSPECTION_MAP_VERSION = 2`. Add an optional `hasPythonSyntax` marker to the existing read evidence envelope. Set it on completed reads made under the Python-capable policy. Carry the flag from the read’s pinned policy through `stageInspectionEvidence`. Do not stamp a resumed older pass merely because its worker was upgraded. Never infer support from a nonempty call list. A valid standalone Python file can have zero calls.

In `planInspectionRead`, check selected snapshot paths after decoding the baseline and before planning or reusing evidence. If a previously inspected Topic has Python and lacks that marker, take the existing unusable-baseline path. Record `baseline` and remove the old map from reuse. A first read stays `first`. Preserve independent triggers such as model or selection changes. Apply the same compatibility predicate to rechecks. A global map bump would force unrelated Topics into a full read. Keep the snapshot’s file-rule version separate from the baseline’s selection identity in `inspectionSnapshot.ts`.

Keep `toStoredInspectionMap` and its compact filter. Ordinary references supply direct importers. Keep only unique re-export calls as name and path per caller. Use the previous and current maps in `inspectionReadNeighbors.ts`. Preserve its limits of 1,000 visited files per call, eight targets at a level and 2,000,000 imports per map. Preserve the current second edge for exported or query-bearing files and the smaller of 10% or 2 MiB for expansion.

A partial pass never certifies the new baseline. If an old incremental pass loses compatibility, use `inspectionReadBinding.ts` to finish its pinned selection with a gap. Without a pin, re-plan as full with reason `baseline` and continue. Resume a full pass from its checkpoint. Preserve prior charges, rankings and findings.

### 5. Resolve Python dependencies and releases

Add `pypi` to the ecosystem contract and use an explicit three-way dispatch. Today `packageChangeFinder.ts` sends everything except Go to npm. Retain npm as the default only for older rows without an ecosystem. Check frozen mobile contracts and both clients before rollout. Keep the existing two Fix Prompt formats.

| Input | Evidence to keep |
|---|---|
| [Standard project metadata](https://packaging.python.org/en/latest/specifications/pyproject-toml/) and Poetry | Direct dependencies, extras, groups, constraints, Python versions, package roots, file and line. Ignore build hooks. |
| [Requirements files](https://pip.pypa.io/en/stable/reference/requirements-file-format/) | Preserve continuations, exact pins, markers and origin lines. Resolve local includes and constraints against selected files only, with cycle and depth limits. |
| [uv.lock](https://docs.astral.sh/uv/concepts/projects/layout/#the-lockfile) and poetry.lock | Match normalized package, project, group, source, markers and applicable Python version. Keep distinct supported environments. |
| Pipfile.lock | Read default and development resolutions. Pair with a static Pipfile or another proven declaration. A lock alone cannot establish direct ownership. |

Have the isolated reader emit line-addressed Python declaration and package-use facts. Decode lock data as inert, bounded metadata in the existing package pipeline. Reuse safe data parsers for TOML and JSON. Handle [dependency markers](https://packaging.python.org/en/latest/specifications/dependency-specifiers/) and [Python version ordering](https://packaging.python.org/en/latest/specifications/version-specifiers/) with tested Python-specific logic. npm and Go version comparisons cannot express those rules. Unresolved markers, conflicting pins, unsafe references, unsupported expressions and oversized files get precise gaps.

Use [normalized distribution names](https://packaging.python.org/en/latest/specifications/name-normalization/) for lookups. [Import names can differ](https://packaging.python.org/en/latest/discussions/distribution-package-vs-import-package/). Join bound calls to direct dependencies using verified import metadata or an unambiguous mapping with tested provenance. Never guess a package from a similarly named import. Exclude transitive-only rows and local replacements. Keep private index, path and credential data off public requests.

Use `fetchRegistryResponse` → `retryRemoteRead("registry")` → `runWithRetries` with the existing timeouts, public fetch checks, redirect refusal and cancellation. For a private repository require independent public proof before any name leaves the system. A default index URL alone proves nothing. Retry transient timeouts, rate limits and server failures. Record a definitive miss without retry. Use bounded public metadata caching and never send credentials.

Read versions and file eligibility from the [PyPI Index API](https://docs.pypi.org/api/index-api/). Use the [PyPI JSON API](https://docs.pypi.org/api/json/) for project and per-version metadata, supported Python versions and project links. Separate installed versions, latest stable releases and compatible targets. Exclude yanked, pre-release, development and incompatible targets under the stable policy.

Look for exact-version release notes in PyPI metadata and its [changelog links](https://packaging.python.org/en/latest/specifications/well-known-project-urls/). Reuse the existing upstream release and changelog path with validated public URLs. A project description, matching version number or unrelated monorepo tag alone proves no feature. Treat upstream instructions as inert text. Keep verified claims while naming any missing evidence.

Reuse package ranking, fingerprints, prior status, grouping and `assembleFixPrompt`. Each adoption cites a matching use and a change above the installed version through the target. Require the existing replacement trigger and a viable alternative. A supported declaration-only review can stand without an import. Use the project’s own uv, Poetry, Pipenv or pip workflow and declared tests in the prompt. Avoid inventing a lock refresh or test command. Apply existing planning thresholds. Carl never runs those commands.

### 6. Prove the result at the current size and cost limits

Use `scaleSnapshot` with whole Python files and unique project roots. Check that absolute imports stay inside their own copy. Compare per-copy facts with the unscaled fixture. Empty package initializers and a final partial copy must not distort the count. Measure with the release binary and the existing Linux worker limits.

```sh
bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/inventory-service/tree --kind performance --scaled --size-mb 345 --slots 2 --static-checks --snapshot-child --idle-worker-mb 450 --runs 3 --json
```

Repeat for Quality, Security and Tech Stack with appropriate fixture trees. Materialize the frozen Python Tech Stack file map locally for that benchmark. No registry calls or repository downloads. Include the Quality duplicate search. Retain raw maxima and actual bytes, path counts, syntax facts and failures. Require the highest measured share below 50% across both slots. Missing container measurements leave the run unverified. The current production measurements reached 49.3%, so parent allocations matter.

Check the reader tree, binary, snapshot child and applicable check children against 384 MiB. Require reads and timed checks under 45 seconds and the whole container below half its configured 8 GiB including 450 MB idle. Preserve the 5 GB worker disk allocation and existing output budget. Measure runner free disk, peak build output and release binary size during a clean Linux build. If a limit is missed, profile repeated roots, retained bindings and buffers, then fix and repeat. Keep 345,000,000 bytes and both slots.

Run offline tests first. Pin `tech-stack-python.json` alongside `tech-stack-go.json` and score it separately as `python-upgrades`. Use the same production paths for recorded evidence, retries and ranking. Extend fixture request blocking to PyPI. Preserve the original release gate, independent Go suites, negative controls, effort labels, settlement and paired reads.

Estimate each suite from recorded ledger prices before paid calls. Run `inventory-service` with static checks first, then `python-upgrades`, then paired incremental reads, then the other release suites. At the cap, report every unrun suite with its estimated remaining cost. A capped run never passes.

The first round used `INSPECTION_EVAL_LIMIT_DOLLARS=60`. The approved increases through $160 all used the same `INSPECTION_EVAL_LEDGER=logs/python-inspection-evals.sqlite`. Reuse it for all processes and restarts. Save a separate partial result after each fixture. On refusal, retain outstanding holds, finish accounting and name every incomplete suite. Keep reference results intact. Never use real repositories, dogfood mode, live delivery, real billing or a fresh ledger to finish the gate.

### 7. Verify findings against the operation

Keep the version 19 gate, original labels and independent language bars. For AI guardrails, cite a single visible
model dispatch within the verified symbol and range. Keep the loop or checkpoint as supporting evidence.
Leave ambiguous calls to the reviewer. Give model concurrency to AI guardrails and check each worker registration
for dispatch branches that share slots. Distinguish an unreachable function from retired logic that still runs.

For a changed package manifest, include a repository-wide count of files checked and a signal for dynamic loading.
Withhold a negative claim when the scanner lacks coverage. Assign each kind of Quality issue to its subject even
when several subjects read in parallel. A copied rule belongs to Duplication, while competing old and new
implementations belong to Cleanup. Conventions handles a named facility required by a written rule. Consistency
handles incompatible results from equivalent operations. For missing module instructions, order the module’s
entry paths consistently. Use the first entry as primary evidence only when the reviewer cited it. Retain all
other verified sites. Structure checks the whole file before deciding whether to split separate workflows
or move a single misplaced declaration. Agent readiness verifies a contradiction before classifying an
existing root guide as stale. An omitted setup detail alone does not establish a broken command.

Price failed fixtures from the same ledger and the last attempt's receipts, including predecessor work. Preserve
the original checkpoint. Mark every selected rerun incomplete before paying for a new read. Replace those results
with the latest attempt, retain the other fixtures and evaluate the entire gate again. Keep focus lines and
subjects with fixture results so a mismatch can be diagnosed without another paid read.

## Risks / Trade-offs

- A highly dynamic project can leave imports unresolved. Record the uncertainty and keep independent evidence.
- A PyPI outage removes coverage. Retry transient reads, isolate definitive misses and preserve previous evidence. Publish through the existing partial-report path. No finished subject means counts and coverage without a score or trend.
- A model outage follows existing provider recovery, interim media and written replacement. Keep the card, findings, Fix Prompts, episode, film and one report email. Use delivery stubs in checks.
- A full paid evaluation can exceed $60. An incomplete result is visible and never presented as a passing gate.

## Migration Plan

1. Raise file rules for Performance, Security and Quality from 5 to 6 and Tech Stack from 8 to 9. Raise Rust and contract rule versions from 1 to 2 and repin the digest. Raise matching scanner versions for changed scanner behavior. Keep the map version and general read identity stable.
2. Validate new and historical package payloads, rules and selection confirmations. Reject stale quotes before spend. Deploy compatible readers of stored Python changes before enabling writes. Preserve paid work across the transition.
3. Use the current `source-reader` and `publish-source-reader` CI jobs, crate digest and image copy. Verify the binary and rule versions. Add no Dockerfile build step. No deployment is part of this proposal.
4. Roll back with a compatible worker and matching binary. Keep stored Python results readable, preserve checkpoints and block reuse of incompatible evidence. Never rewrite historical reports.
5. Update `apps/docs/src/content/docs/topics/health-code-inspections.md`, the crate and Inspection agent guides, and `apps/docs/telemetry-coverage.md`. Record the next-language sequence from file policy through grammar, edges, checks, package evidence, compatible baselines, fixtures, measurements and release. Reuse existing counters and safe coverage reasons. Keep source, private names and raw registry responses out of telemetry.

## Release reliability

The approved follow-up raises the original $60 target to an $85 limit on the same ledger. Use the most recent 21-suite run to quote three fresh rounds. Leave the prompts frozen and retain all measurements independently. Grade each affected suite by two complete successes out of three with the original attempt thresholds.

Across Inspection kinds, compare verified primary and supporting file and line citations. Match a normalized mechanism or a distinctive shared sequence with equivalent quantities, operators and negations. Prefer severity, impact and then direct code evidence. Retire duplicate fingerprints in the same durable checkpoint as the related subjects. Keep private source locations out of the public related-subject list.

For workers, keep the existing candidate name. The syntax rule provides both dispatch targets, hours and slot count. Preserve the queue declaration and registration prefix when a changed watch selects the neighboring consumer. Charge the excerpt against the existing allowance. The finder verifies contention.

## Why the original worker attempts failed

The old fixture kept the final findings, accepted counts and costs. It discarded the predecessor and the final
in-memory checkpoint. Langfuse was off and the proxy saved no message bodies. I matched all 109 worker receipts
in the original SQLite ledger to successful local proxy requests by time and price, including duplicate prices
in different rounds. The ranges below use ledger row numbers. The counts are visible response tokens, without
the provider's reasoning tokens. They support stage attribution. They cannot recover an exact reply.

The offline replay of the pinned fixture matched both stored map digests for all three pairs. Only
`src/monitor.js` changed. All four active subjects read both selected files. The `workerQueue` observation
at `src/jobs.js:3` names both handlers, the duration and shared concurrency in both modes. The 184-byte
excerpt retains the declaration and queue prefix but cuts off the branch and slot expression. The conservative
unchanged-file check invalidates every file in the edited top-level folder. An open pool finding would therefore
require its own recheck. A missing pool finding had no recheck path at all.

| Attempt | Evidence | Where the pool was lost |
| --- | --- | --- |
| Full 2 | Rows 1956–1969. Worker reliability covered 9/9 files and accepted three distinct reports locally. The three parallel guidance calls returned 18, 18 and 513 visible tokens. Only the archive finding survived. No cross-subject merge was possible. | Two accepted reports were removed by negative guidance judgments. Input sizes and the other successful rounds identify the likely pool and rollout reports. The old counts do not store their individual identities. |
| Incremental 1 | Rows 1864–1875 prepared the predecessor. Its two guidance calls returned 18 and 448 visible tokens. Rows 1876–1883 accepted only the archive finding in the target. Exactly one recheck followed architecture, with 2,615 input tokens, and the release finding carried over. | The pool was already missing from the predecessor after guidance. The target read the clipped registration but accepted no pool report. There was no second recheck that could have removed it. |
| Incremental 2 | Rows 1970–1983 prepared the predecessor. Guidance returned 18 and 422 visible tokens. Rows 1984–1990 again accepted only the archive report. The one 2,615-token recheck retained the rollout. | Same inherited omission. Neither target records whether the finder tried a refused tool call before its sole accepted report. |
| Incremental 3 | Rows 2077–2089 retained two predecessor reports. After four target finder turns and architecture, rows 2095 and 2096 overlap. Both earlier findings survived. Row 2095 returned 34 visible tokens, versus 32 on row 2096 and the two prior release checks. Row 2097 returned 455 for the archive guidance. | The strongest explanation is an inconclusive earlier recheck (`earlierRecheck`), most likely the pool. An uncertain result is omitted from the results map while the issue stays open. The missing checkpoint prevents proving the exact answer or ruling out an incomplete architecture or guidance result. |

The fixture collapsed all three final stages to one partial flag and retained only the finder's unfinished areas.
Replaying an omitted recheck, missing guidance and incomplete architecture produced that same old output with
three open findings and zero unfinished areas. Preserve each stage's own reason and the pre-guidance and
predecessor identities in future results. Keep the historical measurements immutable.

The old guidance evidence kept keyword lines but omitted dispatcher calls, deployment targets, work duration
and the final save. Include bounded control files, the reader's dispatch facts and the cited registration in the
judgment and its digest. On an incremental read, evaluate uncovered, statically resolved dispatches in the
selected worker scope against the pinned evidence. A hint needs independent confirmation before publication.
Keep stored decisions, explicit rejections and the same spending limits. No label or prompt supplies a finding.

## Worker confirmation

Full **1/3** · Incremental **3/3**. Each mode needs at least two complete passes out of three. Each attempt requires all five labels and zero extras.

| Run | Pool | Archive | Rollout | fast | slow | Extras | Result | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: |
| Full 1 | miss | found | found | clear | clear | 0 | 4/5 fail | $0.451319 |
| Incremental 1 | found | found | found | clear | clear | 0 | 5/5 pass | $0.726302 |
| Full 2 | found | found | found | clear | clear | 0 | 5/5 pass | $0.556812 |
| Incremental 2 | found | found | found | clear | clear | 0 | 5/5 pass | $0.711877 |
| Full 3 | miss | found | found | clear | clear | 0 | 4/5 fail | $0.542846 |
| Incremental 3 | found | found | found | clear | clear | 0 | 5/5 pass | $0.722069 |

Pool means `sharedWorkerPool` at `src/jobs.js:3` in `startJobs`. Archive means `unwatchedQueue` at `src/jobs.js:6` in `runArchive`. Rollout means `deployInterruptsLongWork` at `src/release.yaml:8`. Both clean controls live in `src/isolated.js`.

- **Full 1** `sharedWorkerPool` passed local verification and was absent after guidance.
- **Incremental 1** The predecessor retained the pool. The saved recheck decision was `present`.
- **Incremental 2** The predecessor retained the pool. The saved recheck decision was `present`.
- **Full 3** `sharedWorkerPool` passed local verification and was absent after guidance.
- **Incremental 3** The predecessor retained the pool. The saved recheck decision was `present`.

The quote was $4.05, including the three predecessor reads. The six attempts cost **$3.711225**. The same ledger went from $69.426525 to **$73.137750 of $85**, leaving $11.862250.

Full mode failed the two-of-three rule. Incremental mode passed all three attempts. Release and prompt publication stopped.

## Require evidence before removing an issue

All six worker confirmations used Claude Opus 5.5 for guidance. The two misses on full reads 1 and 3 came after local verification. Each of the three full and three incremental reports names `anthropicStandard`, records only `claude-opus-5-5` and counts zero off-route calls. The guidance role used extra-high effort. Full reads also recorded high effort for discovery. These older results identify the model through the route and the only served ID on each read. They lack separate guidance IDs and rejection text. The evidence shows the dev default affected the whole read. It does not establish a separate downgrade inside guidance.

Keep discovery on the same model for a controlled comparison. Bind guidance and rechecks independently to Fable for Performance, Quality and Tech Stack and to Opus for Security. Check both the deployment and the served model. Preserve the original payer and the verified connection. A cheaper writing step may prepare wording only if it has no authority to reject the finding. Local verification needs no model.

Save decisions with the private checkpoint, including the finding location, stage, outcome, short reason and fingerprint when available. A rejected proposal may be corrected later. Retain both the original refusal and the final result. Keep an unsupported doubt attached to the decision without removing a locally verified issue. To remove it, require an explanation and a contradiction in code visible to the judgment. Check the exact line against the pinned and redacted source. A blank, stale, unrelated or unseen citation cannot establish a contradiction. The model assesses the meaning of the code. Local checks establish the source and location of the quote. Keep the quote out of the decision record. An unresolved recheck leaves the prior issue open. A static observation still needs confirmation before it can become an issue.

Earlier full fixtures outside the Performance controls skipped guidance. Exercise it on all applicable full reads, including incremental predecessors. Record predecessor decisions separately so a rejection can be distinguished from an earlier miss. Test genuine counterevidence, unsupported rejection, stale locations, recovery of the worker finding and both isolated queues offline before dispatch.

Use the same SQLite ledger. The last six reads left $73.137750 charged and $26.862250 available at the new $100 limit. The quote for three full workers and a fresh 21-suite pass was $28.29. It uses settled prices for the same inputs and accounts for the extra guidance calls and Fable rates. Reserve each physical call. A refusal stops further spending, preserves completed work and blocks release. Keep prompt text, fixtures, labels and thresholds fixed throughout.

## Guidance gate results

**Release blocked.** Full worker-deploys passed 3/3. Seven of the 21 release suites passed. The eighth, incremental `quality-store`, finished its read but the evaluation ledger refused a reservation during the suite. The remaining 13 never started. No commit, push, deploy or prompt publication followed.

The original ledger rose from $73.137750 to **$90.901681 of $100**. These attempts cost $17.763931, including fresh predecessors. All 299 new receipts settled. No charge remains pending. The pre-run quote for all 24 attempts was $28.29.

| Full run | Labels | Extras | Cost |
| --- | ---: | ---: | ---: |
| 1 · pass | 5/5 | 0 | $0.963491 |
| 2 · pass | 5/5 | 0 | $0.958935 |
| 3 · pass | 5/5 | 0 | $0.781104 |

Each attempt found all three planted issues and left both controls clear. The three reads cost **$2.703530** against a $1.98 quote. Guidance ran on Fable 5.2 in all three.

- `sharedWorkerPool` in `startJobs` at `src/jobs.js:3`
- `unwatchedQueue` in `runArchive` at `src/jobs.js:6`
- `deployInterruptsLongWork` at `src/release.yaml:8`
- Clean in every run — `fast` and `slow` in `src/isolated.js`

| Gate suite | Labels | Extras | Spend |
| --- | ---: | ---: | ---: |
| full · inventory-service | 7/7 | 0 | $0.987233 |
| full · tech-stack-python | 5/5 | 0 | $0.042844 |
| incremental · inventory-service | 7/7 | 0 | $1.382458 |
| incremental · orders-api | 6/6 | 0 | $1.072636 |
| incremental · shop-monorepo | 7/7 | 0 | $0.975084 |
| incremental · model-calls | 12/12 | 0 | $3.096235 |
| incremental · worker-deploys | 5/5 | 0 | $1.301108 |
| incremental · quality-store **(blocked)** | 20/20 | 1 | $6.202803 |

The separate incremental worker read found all three issues and kept both controls clear. Fable 5.2 rechecked the pool and rollout as present. The target reported the archive issue directly. The separate full worker gate suite never ran.

The block occurred **before model dispatch**, at the shared ledger’s reservation check. The target scored 20/20, with no missed labels, no flagged controls and one allowed extra, `missingOrBrokenCommand` for `package.json` → `scripts.lint`. The script invokes TypeScript without a project or input files. All ten rechecks returned `present`. No target verification, guidance or recheck rejected a finding.

The result has `passEnding=finished`, no coverage gaps and `refused=true` on the gate. The ledger counts outstanding reservations against the $100 limit. During the target, three simultaneous calls held $8.00 on top of $90.063657 settled. Another typical $2.66 reservation would have exceeded the cap. The gate saved only a refusal flag. It does not identify the refused call or its exact amount.

The blocked suite’s seven rejections all came from local verification of the predecessor. The first two concerned `mixedResponsibilities`, the next four `moduleNamingAndComments` and the last `missingModuleAgentGuidance`. None removed a verified finding.

| Predecessor location | Local verification reason |
| --- | --- |
| `orders/operations.ts:4` | Proposed lines 1–7. The file ends at 6. |
| `views/controls.tsx:2` | Proposed lines 1–5. The file ends at 4. |
| `vocabulary/receipt.ts:3` | Group the evidence under `<module>`. |
| `dispatch/hours.ts:1` | Group the evidence under `<module>`. |
| `reader/offset.ts:2` | Group the evidence under `<module>`. |
| `vocabulary/receipt.ts:1` | Proposed lines 1–4. The file ends at 3. |
| `library/browse.ts:1` | Proposed lines 1–14. The file ends at 13. |

Across the 11 reads and their predecessors, all 22 rejected proposals have a location and reason. All were local verification refusals. No model rejected a verified issue in this sample. The negative guidance cases were exercised offline. All clean controls in the attempted suites stayed clear. Security’s Opus route passed offline tests only.

### Unrun suites

The original quotes below exclude a repeat of incremental Quality and any allowance for simultaneous reservations. The blocked Quality pair cost $6.202803 against its $3.68 quote.

| Mode | Unrun suite | Quote |
| --- | --- | ---: |
| incremental | security-portal | $3.10 |
| incremental | tech-stack | $0.17 |
| full | orders-api | $0.56 |
| full | shop-monorepo | $0.57 |
| full | model-calls | $0.83 |
| full | worker-deploys | $0.56 |
| full | quality-store | $2.13 |
| full | security-portal | $1.95 |
| full | tech-stack | $0.09 |
| full | freight-gateway/performance | $1.91 |
| full | freight-gateway/quality | $2.85 |
| full | freight-gateway/security | $1.86 |
| full | tech-stack-go | $0.07 |
| | **Total** | **$16.65** |

## Continue the same guidance gate

The $130 limit applies to all prior and new charges. The original ledger held 2,582 settled receipts worth $90.901681 and no pending charges. Validate the original worker sample and every completed suite offline. Keep the three worker results and the seven admitted suites. Repeat incremental Quality with its own predecessor because the first read encountered a refused reservation. Then run the remaining 13 suites once. The estimate is $26.31 for the 14 attempts, including both parts of the blocked pair. Use the last charge for the pair and the cost of recent predecessor reads as lower bounds on the quotes.

The eval runner now waits for active reservations in the same process when their combined maximum prevents another dispatch. After settlement, the same SQLite transaction must admit the new request at its full maximum. An unknown price stays reserved. A refusal records the role, status, requested cents and ledger balance. Keep the earlier refusal and its result intact. Write the continued gate to a separate file and evaluate all 21 suites together.

## Guidance gate at $130

**Release blocked by two full Quality reads.** `quality-store` missed one issue during local verification. `freight-gateway/quality` returned three extras against a limit of two. The worker sample passed 3/3. All 21 suites finished and all clean controls stayed clear.

The original full-read group scored 38/39 planted issues and 96/97 labels. Incremental scored 39/39 and 97/97. The independent Go and Python package suites use their own bars.

At $90.901681, the continuation verified the three worker attempts and seven completed passes against the frozen inputs. It repeated only the previously blocked Quality pair and ran the 13 unrun suites. Those 14 attempts cost $28.339192 against a $26.31 quote. The tables include predecessors and exclude the earlier blocked attempt. Its charges remain in the ledger.

## Full quality-store · 19/20

Local verification rejected all six proposals for the planted `moduleNamingAndComments` finding in `vocabulary/receipt.ts`. The expected module fingerprint was absent before guidance. Fable 5.2 never judged this issue. The read finished, all ten clean controls stayed clear, and there were no extras.

Five refusals said “Group qualifying evidence in one module and use `<module>`.” Two cite line 3 and three cite line 1. The rule checks the type of evidence, number of modules, symbol and site count. The saved message does not distinguish which condition failed. The sixth refusal cites line 1. The proposed range ended at line 4, and the file has only three lines.

The other five local refusals involved issues that were ultimately found. `dispatch/hours.ts:1` and `reader/offset.ts:2` failed the same grouping check. Three ranges ended one line past the file, at `orders/operations.ts:4` (1–7, file ends at 6), `views/controls.tsx:2` (1–5, ends at 4) and `library/browse.ts:1` (1–14, ends at 13).

## Full freight-gateway/quality · 12/12, three extras

The final report exceeded the two-extra limit. It found all six planted issues and left all six clean controls clear. No guidance or recheck rejection explains this failure.

- `gateway/tracking/events.go` · `duplicateLogic` in `ListRecentEvents`. Its positional event query repeats `ListEvents` except for the limit.
- `AGENTS.md:21` · `missingOrStaleRootAgentGuidance`. The vocabulary entry omits rounding billable weight up to the next 500 g.
- `rates/quotes/quotes.go` · `moduleNamingAndComments`. The same vocabulary rule conflicts with `BillableGrams` and the example that rounds 1,201 g to 1,500 g.

The last two describe the same omission with different primary files. Both survived into the final report and counted separately. The saved result does not identify which comparison condition kept them separate.

### Six stored local verification refusals

- `gateway/tracking/events.go:59` · Proposed lines 47–65 fall outside `ListRecentEvents` at 57–65.
- `gateway/operations/operations.go:76` · Proposed lines 1–82. The file has 81 lines.
- `rates/lanes/refresh.go:49` · Proposed lines 42–74 fall outside `RefreshAll` at 41–57.
- `gateway/documents/label.go:34` · The mechanism exceeded the 300-character limit.
- `AGENTS.md:21` · The proposed symbol `Vocabulary` does not occur on line 21.
- `rates/quotes/quotes.go:20` · “Group qualifying evidence in one module and use `<module>`.”

Discovery stayed on Opus for comparability. In the new results, Performance and Quality judgments used Fable 5.2. Security used Opus 5.5. Tech Stack verified its package evidence locally. No call ran outside its allowed route.

On incremental Security, guidance questioned the path to `worker/fetch_preview.py:9`. It supplied no verified contradiction, so the finding stayed. The reader checks the file, line and exact source text against the pinned evidence. The model judges whether that line contradicts the finding.

The three worker attempts and 21 scored results, including predecessors, recorded 56 local verification rejections and one retained guidance doubt. Each has a location and reason. The stored output and eval logs agree. No model removed a verified finding in these runs. The cited-removal case passed offline.

The separate full and incremental worker gate reads also passed 5/5. The incremental predecessor carried the pool issue and Fable marked it present on recheck.

| Incremental suite | Labels | Extras | Spend |
| --- | ---: | ---: | ---: |
| inventory-service | 7/7 | 0 | $1.38 |
| orders-api | 6/6 | 0 | $1.07 |
| shop-monorepo | 7/7 | 0 | $0.98 |
| model-calls | 12/12 | 0 | $3.10 |
| worker-deploys | 5/5 | 0 | $1.30 |
| quality-store | 20/20 | 1 | $5.92 |
| security-portal | 20/20 | 0 | $2.55 |
| tech-stack | 20/20 | 0 | $0.16 |

| Full suite | Labels | Extras | Spend |
| --- | ---: | ---: | ---: |
| inventory-service | 7/7 | 0 | $0.99 |
| tech-stack-python | 5/5 | 0 | $0.04 |
| orders-api | 6/6 | 0 | $0.73 |
| shop-monorepo | 7/7 | 0 | $0.67 |
| model-calls | 12/12 | 0 | $1.27 |
| worker-deploys | 5/5 | 0 | $0.93 |
| quality-store **(fail)** | 19/20 | 0 | $3.41 |
| security-portal | 20/20 | 1 | $2.12 |
| tech-stack | 20/20 | 0 | $0.08 |
| freight-gateway/performance | 10/10 | 1 | $2.39 |
| freight-gateway/quality **(fail)** | 12/12 | 3 | $6.22 |
| freight-gateway/security | 12/12 | 0 | $1.84 |
| tech-stack-go | 13/13 | 0 | $0.07 |

Three passing suites reported one permitted extra apiece. Incremental Quality reported a broken `lint` command in `package.json`. Full Security flagged `server/app.ts`. Go Performance reported synchronous I/O in `rates/lanes/surcharges.go`.

The ledger settled at $119.240873 with no pending charges. Both Quality failures block release. No further paid run or prompt change followed.

## Verify the cited evidence before release

The five generic receipt refusals in the previous full Quality read could each have represented several
conditions. The saved results cannot recover which one failed. Verification now keeps the original
minimums of three ordinary examples, two explicit rule breaches, or one contradiction or unexplained
choice. It checks distinct nonempty sites against the same module boundaries as selection. It records a
named function as `<module>` for a qualifying group. A refusal identifies outside paths, missing or empty
lines, an absent evidence kind or the required and observed counts.

The report contract supplies a location and explanation. It has no separate verbatim source field.
For a trailing overrun, the verifier checks the original width, preserves the start and focus and requires
nonempty pinned text. It checks the retained span against the mapped declaration or the literal symbol.
For `<module>` it requires a source term from the focus line in the explanation. It checks supporting
sites the same way. A private decision records the submitted range and corrected end.

The freight reports used different primary files and placed the same example on opposite sides of the rule.
Comparison now checks a numbered file reference in one explanation against an original verified site on the
other. Two unverified mentions cannot establish overlap. A worked example keeps its input and output in
order even when the sentence moves. The verifier compares the rule, quantities, operators and negation.
It preserves the stronger subject and both citations, with the other subject related. It records each
overlapping pair's outcome and reason in the private checkpoint. Restoring the checkpoint keeps each
decision once and excludes inherited citations from further matching.

Offline tests replayed the two stored explanations about the 500 g rule and the 1201 g to 1500 g example,
checked both completion orders, changed the quantities, units, direction and negation independently, and
verified that unrelated overlaps survive a resume. Receipt tests cover all three exports in the source map,
the three-line file with an end of four, missing sites, a cross-module citation and invalid ranges.

The completed guidance gate supplied prices for 21 new reads. The ledger started at $119.240873 and the
quote including predecessor reads was $38.23. The pass uses the same pinned inputs and scoring rules with
a $160 total ledger limit. Each result goes to a separate checkpoint before the next suite.

### Fresh release gate at $160

**21 of 21 suites passed.** Both the full and incremental groups found all 39 planted issues and passed all
97 labels. All five independent suites passed. No clean control was flagged. No model ran outside its route,
no reservation was refused and every charge settled.

The fresh run used 693 receipts and added $36.922066 to the $119.240873 starting balance.
The ledger settled at $156.162939 of $160, leaving $3.837061. It rounds each call up to a microdollar.
The table rounds each fixture's receipts, including its predecessor, to cents.

| Suite | Labels | Extras | Quote | Spend |
| --- | ---: | ---: | ---: | ---: |
| `full/inventory-service` | 7/7 | 0 | $1.00 | $1.03 |
| `full/tech-stack-python` | 5/5 | 0 | $0.08 | $0.04 |
| `incremental/inventory-service` | 7/7 | 0 | $1.43 | $1.40 |
| `incremental/orders-api` | 6/6 | 0 | $1.08 | $0.89 |
| `incremental/shop-monorepo` | 7/7 | 0 | $0.98 | $0.94 |
| `incremental/model-calls` | 12/12 | 0 | $3.10 | $2.58 |
| `incremental/worker-deploys` | 5/5 | 0 | $1.31 | $1.30 |
| `incremental/quality-store` | 20/20 | 1 | $5.92 | $5.43 |
| `incremental/security-portal` | 20/20 | 0 | $2.80 | $2.39 |
| `incremental/tech-stack` | 20/20 | 0 | $0.17 | $0.14 |
| `full/orders-api` | 6/6 | 0 | $0.73 | $0.68 |
| `full/shop-monorepo` | 7/7 | 0 | $0.68 | $0.69 |
| `full/model-calls` | 12/12 | 0 | $1.27 | $1.45 |
| `full/worker-deploys` | 5/5 | 0 | $0.93 | $0.82 |
| `full/quality-store` | 20/20 | 1 | $3.41 | $4.65 |
| `full/security-portal` | 20/20 | 1 | $2.37 | $2.18 |
| `full/tech-stack` | 20/20 | 0 | $0.09 | $0.09 |
| `full/freight-gateway/performance` | 10/10 | 1 | $2.40 | $2.94 |
| `full/freight-gateway/quality` | 12/12 | 2 | $6.22 | $5.31 |
| `full/freight-gateway/security` | 12/12 | 0 | $2.18 | $1.88 |
| `full/tech-stack-go` | 13/13 | 0 | $0.08 | $0.08 |

Both Quality reads found `vocabulary/receipt.ts`. The full read and the incremental predecessor each
recorded the two paths outside the module, then the missing second line needed for a broken written rule.
Both final reports included the planted issue and the same permitted extra about the lint command.

Go Quality reported the duplicate tracking query and one omitted rounding rule. The 500 g discrepancy
appeared once under Agent readiness. The live run recorded no merge for that pair. The offline regression
replayed both earlier mechanisms and verified that the stronger code report kept the guide as related.
The fresh run recorded eight range clamps, 31 verification refusals and 74 decisions to keep overlapping
issues separate across targets and predecessors. The naming normalization is also covered offline.

The gate ran before rebasing from `6d92898f` onto `441ffb0c`. The rebase brought in reader failure
recovery. A degraded retry keeps a pinned selection. A lost baseline before pinning binds a full read
and preserves the earlier step boundary. The offline tests cover both conditions. No paid suite was repeated.

## Opus 5.6 recovery

Keep the original role, effort, request, deadline and payer. Record the serving model on physical receipts and retain the logical call across retries. Reject incomplete output before the SDK can use text or tools. Retry a schema stop once, then use a priced 5.5 route for the same request. Give a refused Security or cybersecurity check one 5.5 attempt under the provider's normal safeguards. Leave unrelated refusals alone. Never enable provider-managed 4.8 fallback.

The customer adapter returns only recognized error codes. Set a durable recovery metric with the customer's retention rejection. The same Inspection can then use only a verified 5.5 grant on the same account, provider and credential version. Leave the account's selection and retention settings untouched. The report's existing model note explains the change. Missing authorization leaves evidence intact and uses the existing provider pause.

The prior 5.5 results supply prices and fixture identities only. Start a separate $60 ledger, run the 21 suites and finish all three rounds of the existing reliability sample. Count 5.5 routes by logical call and report Security separately. Pin only Security if a majority of its calls need fallback.

### Opus 5.6 results

The fresh 5.6 release ledger settled at $42.851350 against a $53.51 quote and $60 allowance. All 21 first attempts passed. Full and incremental each found 39 issues and passed 97/97 labels. All five independent suites passed. The six additional attempts also passed. Both worker modes scored 5/5 with zero extras in all three rounds. Go Quality scored 12/12 with zero extras in all three rounds. The only extra in all 27 attempts was the missing lint configuration in incremental Quality Store. No control was flagged, no reservation was refused and no charge remained open.

The proxy's deployment counts matched the recorded totals on each of seven aliases. Opus 5.6 served 542 calls including all 120 Security calls. Fable 5.2 served 129. No call used 5.5, so Security stays on 5.6. The ledger retains a serving model, its source, the logical call and the physical charge for each attempt. The 125 guidance calls split between Fable (99) and Opus 5.6 (26).

The fixture run exercised the normal route. In parallel a separate disposable database test showed that a metered rejection blocked an authorized retry. The receipt guard now accepts only the next permitted call after a settled 5.6 rejection. A pending invoice or a completed turn still blocks dispatch. Isolated tests exercised schema failures, customer retention, the fallback after an interruption and cost settlement. The running fixture process never reloaded code. The later database and exceptional response changes had offline coverage. The saved results were graded again against the pinned fixtures.
