# Tasks

Planning captured the first Babel baseline on 2026-12-17. `baseline/` holds the 15 result files, the runner and its
log, and design.md holds the medians and the three pinned commits. Group 2 completes that baseline, so it runs before
any reader code changes.

The owner approved this plan on 2026-12-17 and asked for the apply to run to completion. Four rules hold in every task:

- **Decide and record.** No task stops to ask. Where a measurement or a failed check leaves a choice, follow design.md
  and record the outcome there.
- **Model spend stays under $100 in total.** Design decision 18 has the limits and the order. Run only the affected
  suites with `--suite` before task 14.2, with `INSPECTION_EVAL_LEDGER` on one file and
  `INSPECTION_EVAL_LIMIT_DOLLARS=60`, and fill the Model spend table in design.md before and after each paid run.
- **Northflank is the owner's.** No task writes to it. `apps/docs/deployment.md` and the hand-off hold the change.
- **Every result file is kept** in this change's folder. A repeated run gets a folder of its own.

## 1. Skills and vocabulary

- [x] 1.1 Run `bunx skills update -y`. Verify `.agents/skills/code-style/SKILL.md` holds rule 20 for Rust, the diff
  touches only pinned skill copies and `skills-lock.json`, and `bun scripts/check-agent-parity.ts` passes. Keep this
  sync apart from the feature's files, so it can be its own `chore(skills)` commit.
- [x] 1.2 Install `ast-grep` from `github.com/ast-grep/agent-skill`, `openai-codex-rust-patterns` from
  `pproenca/dot-skills` and `rust-best-practices` from `apollographql/skills` with `bunx skills add`, project-local,
  for every agent. Verify each has `.agents/skills/<name>/SKILL.md`, `skills-lock.json` names all three and the agent
  parity check passes for every agent's mirror.
- [x] 1.3 Read the three skills and code-style rule 20. Add to AGENTS.md the rule that code-style decides comments and
  naming where a vendored Rust skill disagrees, the three skills in the Skills list and their folders in the Never
  read list. Document `bunx skills update -y` and `bunx skills add` in `apps/docs/ai-scaffolding.md`. Verify the
  parity check passes with AGENTS.md inside its 32 KiB limit.
- [x] 1.4 Add the Source reader row to `.agents/skills/domain-model/SKILL.md` beside Repository map: `sourceReader` in
  code, that a `RepositoryReader` fetches a repository's files and the source reader reads their syntax, that it has
  no customer copy and that it is unrelated to a Topic's Sources. Verify the row with
  `grep -n "Source reader" .agents/skills/domain-model/SKILL.md` and the parity check.

## 2. Babel numbers before the reader changes

- [x] 2.1 Add three flags to `scripts/benchmark-inspection-reader.ts` and `scripts/inspectionReaderBenchmark.ts`.
  `--static-checks` measures the peak process-tree memory and wall time of the Quality and Security reader children
  and of the Tech Stack call site parse, run in a measured child. `--slots <count>` runs that many reads at once,
  holds in each slot what design decision 14 names until every slot is done and reports each slot, the benchmark's own
  peak and, inside a container, the cgroup's `memory.peak`. `--snapshot-child` packs the prepared selection as an
  archive and measures `inspectionSnapshotChild.ts` reading it, writing nothing to storage. Verify with new cases in
  `scripts/benchmark-inspection-reader.test.ts` and verify a run with none of the flags prints exactly the keys of
  `baseline/carlnotes.performance.runs-5.json`.
- [x] 2.2 Export the three pinned commits in design.md to local trees. A shallow fetch of the one commit is enough.
  Run `--static-checks --runs 5 --json` for the quality, security and upgrades kinds, and `--snapshot-child` and
  `--slots 2` with `--runs 5 --json` for the performance kind, on each tree. Save the output in `baseline/` as
  `<repository>.<kind>.<mode>.runs-5.json`, beside the 15 files there and over none of them, and append the commands to
  `baseline/run-log.txt`. Fill the Babel static check children table in design.md with the medians. A read that cannot
  finish inside its limits is a result: record the size and the reason. Verify every file parses with `jq` and the
  table has a row for each repository and kind.
- [x] 2.3 Document the three flags beside the benchmark's commands in the README Development section,
  `packages/pipeline/AGENTS.md` and `apps/docs/telemetry-coverage.md`. Verify each documented command runs as written
  on `evals/inspection-findings/repositories/model-calls/tree`.
- [x] 2.4 Read `INSPECTION_EVAL_LIMIT_DOLLARS` in `evals/inspection-findings/inspectionEvalSpend.ts`: a lower limit
  than $200, checked before the first call, and $200 with no value. Document it beside `INSPECTION_EVAL_LEDGER` in
  `evals/README.md`. Verify with unit tests, which make no model call: a held charge that would reach the limit is
  refused, and an empty value, a word, 0 and 250 each fail the start.

## 3. Contract and crate scaffold

- [x] 3.1 Create `packages/contracts/sourceReader.ts` with the zod request and result of design decision 3, the
  closed symbol kinds, the unread reasons, the exit codes and `SOURCE_READER_RULES_VERSION`. Verify with
  `packages/contracts/sourceReader.test.ts`, which accepts the two examples in design.md and rejects an unknown symbol
  kind, and with `bun scripts/check-package-boundaries.ts`.
- [x] 3.2 Scaffold `crates/source-reader/`: `Cargo.toml` with the lints of design decision 16, a committed
  `Cargo.lock`, `rust-toolchain.toml`, `rustfmt.toml`, `clippy.toml`, `src/main.rs` and `src/lib.rs`. Confirm the
  current names, versions and grammar features of `ast-grep-core`, `ast-grep-config`, `ast-grep-language`, `serde`,
  `serde_json`, `regex`, `thiserror`, `anyhow` and `rayon` on docs.rs before pinning them. Verify
  `cargo build --locked`, `cargo fmt --check` and `cargo clippy --all-targets --locked -- -D warnings` pass and that
  a throwaway one-letter name, a missing doc comment and an `unwrap` outside tests each fail clippy.
- [x] 3.3 Add the root pieces: `crates/source-reader/target` in `.gitignore` and `.dockerignore`, `cargo` in
  `knip.jsonc` `ignoreBinaries` if Knip reports it, the `build:source-reader` script and its README Development entry,
  the crate in the root AGENTS.md module map and `apps/docs/agent-routing.md`, and `crates/source-reader/AGENTS.md`
  with entry points, layout, commands and the rule that the crate reads files as data. Verify
  `bun run build:source-reader` writes `crates/source-reader/target/release/source-reader` on macOS and `bunx knip`
  and `bash scripts/check-structure.sh` pass.
- [x] 3.4 Write `read_request`, `snapshot_stream`, `read_result` and `read_limits`: the request from standard input,
  the framed stream read front to back from the named location, the result on standard output, the exit codes, the
  watchdog thread for time and resident memory, a panic guard and a parse deadline around each file, and a
  `--version` argument that prints the binary and rules versions. Verify with unit tests and an integration test in
  `tests/` that runs the binary: an invalid request and a rules version mismatch exit 2 naming both versions, a 1 ms
  time limit exits 3, a 1-byte memory limit exits 4 and a truncated stream reports its last file unread.
- [x] 3.5 Add a crate test that reads `Cargo.lock` and fails if it holds a crate that opens sockets or sends requests
  (`socket2`, `mio`, `tokio`, `hyper`, `reqwest`, `ureq`, `curl`). Verify `cargo test --locked` passes and the test
  fails with one of them added in a throwaway edit.
- [x] 3.6 Create `packages/pipeline/inspections/sourceReader.ts`: write the snapshot stream with resolver manifests
  first, start the binary, map exit codes to `ReaderLimitError` and convert the result to map entries. Add
  `SOURCE_READER_PATH` to `packages/server/inspectionSettings.ts` and keep the default path as a literal `new URL` in
  the pipeline module. Verify with `packages/pipeline/inspections/sourceReader.test.ts`, the contract test, which runs
  the built binary on a fixture tree and parses its real output with the zod schema, and with a settings test for the
  override.

## 4. Rust checks in the edit hooks, preflight and CI

- [x] 4.1 Extend `scripts/commentGroups.ts` with the line counter for `.rs` files of design decision 16, and list
  `.rs` beside `.ts` in `scripts/check-comment-groups.ts`, `scripts/check-comment-groups.sh` and
  `scripts/check-edits.sh`. Verify with Rust fixtures that pass and fail as inline strings in
  `scripts/commentGroups.test.ts`: nine statements with no comment fail, a `///` line ends a run, a `use` block and
  `#[...]` lines do not count and a multi-line string does not count. Verify
  `bash scripts/check-comment-groups.sh --all` reports the Rust files it checked and passes on the crate.
- [x] 4.2 Add `cargo fmt --check`, clippy with `-D warnings`, `cargo test --locked` and the release build to
  `scripts/preflight.sh` before `bun test`, with one clear line if `cargo` is missing. Verify `bun run check` passes
  and a throwaway formatting change in the crate fails it.
- [x] 4.3 Add `.github/actions/setup-rust`, which installs the toolchain `rust-toolchain.toml` pins and caches
  `~/.cargo` and the crate's `target` by `Cargo.lock`, with every action pinned to a commit SHA. Use it in the
  `gate` job of `ci.yml` and in `smoke.yml` before the worker starts and build the binary there. Verify the steps by
  running the same commands locally and list the first CI run under Workflow follow-up.
- [x] 4.4 Add the toolchain pin rule to `scripts/dependencyPins.ts` and `scripts/check-dependency-pins.ts`: the
  channel in `rust-toolchain.toml` equals the tag of the Dockerfile's `rust` stage. Verify with cases in
  `scripts/dependencyPins.test.ts` and update the README line and the AGENTS.md Verification paragraph that describe
  the pin check.
- [x] 4.5 Add the `cargo` entry for `/crates/source-reader` to `.github/dependabot.yml`, weekly and grouped, with a
  three-day cooldown after confirming the option in Dependabot's docs. Extend `scripts/dependencyAdvisories.ts` and
  `scripts/check-dependency-advisories.ts` to read `Cargo.lock` and ask GitHub's advisory database for the `rust`
  ecosystem under the same allowlist. Add `rust` to `.github/workflows/codeql.yml` with no build step. Verify with
  cases in `scripts/dependencyAdvisories.test.ts` and a `bun run check:advisories` run that reports the crates it
  checked.
- [x] 4.6 Update the AGENTS.md Verification section and comment rule and the edit checks section of
  `apps/docs/ai-scaffolding.md` for `.rs` files and the cargo steps. Verify the parity check passes.

## 5. The map for TypeScript, JavaScript and read-only languages

- [x] 5.1 Write `language`: every extension in `INSPECTABLE_EXTENSIONS` maps to a language and a support level.
  Verify with a TypeScript test that sends one file for each inspectable extension through the binary and gets a map
  entry with the expected language for each.
- [x] 5.2 Write the symbols of `repository_map` for TypeScript, TSX, JavaScript and JSX: the kinds and containers of
  design decision 6, the exported flag and ranges that start at the first leading comment or decorator line. Verify
  with a unit test for each kind and for a decorated method below a doc comment.
- [x] 5.3 Write `import_resolver` for relative paths, workspace packages and `tsconfig` paths per design decision 7,
  with resolved packages apart from unresolved imports and no built-in package name. Verify with a unit test for each
  resolver, including a monorepo that is not CarlNotes, a `tsconfig` that extends another and a `pnpm-workspace.yaml`.
- [x] 5.4 Record each file's calls to imported symbols of other selected files, limited to 200 for each file. Verify
  with a unit test for a named import, a namespace import and the limit.
- [x] 5.5 Port the regular expression map's declaration and import guesses for read-only languages and its route,
  job, query, watched queue and performance control signals to the patterns in `rules/text/patterns.yml`. List every
  rewritten pattern in design.md. Verify with a unit test for each rule and golden entries for the Python, Lua, YAML and
  Procfile files of the eval fixtures.
- [x] 5.6 Make the map version 2 in `inspectionRepositoryMap.ts`: the new fields on the type, `joinSourceReads` as
  concatenation plus callers and `inspectionMapPage` on the new entries. Verify with `inspectionRepositoryMap.test.ts`
  cases for the join of two batches and for callers.

## 6. Static checks as rules, at parity

- [x] 6.1 Write `static_checks`: load the embedded rule files, run syntax rules through ast-grep and text rules
  through `regex`, call the named evaluators and remove duplicates by check name, path and line. Pin the rules
  version beside a digest of the rule files. Verify a unit test fails if a rule file changes while the version does
  not.
- [x] 6.2 Move the six Performance checks of `inspectionStaticChecks.ts` to text rules under `rules/performance/text/`
  with their names and subjects. Verify with a unit test for each rule and with the golden test of task 6.7.
- [x] 6.3 Write the `functionStructure` evaluator and its TypeScript and JavaScript rules with the thresholds of
  `qualityStaticChecks.ts`. Verify with unit tests at each threshold and the golden test.
- [x] 6.4 Write the six Security rules for TypeScript and JavaScript with the constant value exemption of
  `securityStaticChecks.ts`. Verify with a unit test for each rule on a call with a constant and with a value that is
  not constant, and the golden test.
- [x] 6.5 Write `package_call_sites` for TypeScript and JavaScript with the scope chain of design decision 9. Verify
  with unit tests for a default, named, namespace, `require` and literal dynamic import, an alias, destructuring, a
  shadowed name, a member write and `simpleFetch`, and the golden test.
- [x] 6.6 Write `package_manifests` for `package.json`: each dependency's group and line. Verify with a unit test and
  by `findDependencyLine` returning the same lines as today on the Tech Stack fixture.
- [x] 6.7 Write a parity script that runs the old and new readers on every eval fixture tree, the Tech Stack
  fixture's files and CarlNotes at `215ebd39`, for every inspection kind, and writes each difference in candidates,
  call sites and read-only map signals to `parity/` in the change folder, one line each. List every eval fixture
  difference one by one in the Parity differences section of design.md, and group the CarlNotes differences there by
  cause, with the count, an example and why the new value is right. Freeze the old reader's output on the eval
  fixtures as `crates/source-reader/tests/golden/` files with an integration test that compares the binary to them.
  Verify every line in `parity/` falls under a row in design.md and `cargo test --locked` passes.

## 7. Wiring the readers and deleting the old reader

- [x] 7.1 Prove the hand-off first with a test: a Bun child starts a process on its own standard input, and the process
  reads the request's line and every file after it. Then make `inspectionMapChild.ts` start the binary and
  `inspectionSourceReader.ts` send the request and the snapshot stream through the `stdin` option. The result holds the
  binary's own peak as `peakResidentBytes`, and the benchmark prints it as `sourceReaderPeakResidentBytes`. Verify
  `inspectionSourceReader.test.ts` passes with the reply checks it has today, no repository file appears under the
  child's `TMPDIR` and a benchmark test finds the new field above 0 and at most the process tree's peak, with every
  earlier key unchanged.
- [x] 7.2 Send every batch of the recovery the full `paths` and the resolver manifests and record `unreadPaths` as
  `failedPaths`. Verify with tests that point `SOURCE_READER_PATH` at a fixture script: a time limit, a memory limit
  and a crash on one path each end with that file unread and the rest joined, and a rules version mismatch throws
  without splitting.
- [x] 7.3 Verify malformed and hostile files with the real binary: 100,000 nested brackets, a 10 MB single line, NUL
  bytes, invalid UTF-8 and binary content with a `.ts` extension each end with the file read or recorded unread, never
  with a lost run. Add a case to `inspectionFindingActivity.integration.test.ts` in which one unreadable file still
  ends with a report marked partial that names it.
- [x] 7.4 Stop parsing in the Quality and Security reader children: `qualityStaticChecks.ts` and
  `securityStaticChecks.ts` take the map and the syntax candidates from the primary result and keep the clone, secret
  and file structure scanners. Verify `qualityInspection.test.ts`, `securityInspection.test.ts` and
  `inspectionStaticChecks.test.ts` pass with candidates supplied by the source reader.
- [x] 7.5 Give the read's result to the callers that parse in process today: `compareInspectionFindings.ts`,
  `inspectionCandidates.ts`, `inspectionReadDependencies.ts`, `packageDependencies.ts`, `packageChangeFinder.ts`,
  `qualityInspectionFindingCandidates.ts`, `verifyPackageChanges.ts`, the benchmark and the eval scripts. Verify
  their tests pass and `grep -rn "parseSourceFile\|parseExpression" packages scripts evals` finds no caller.
- [x] 7.6 Stop building maps in the worker and the api per design decision 2. `inspectionFinder.ts`,
  `inspectionSubjectSessions.ts` and `inspectionReadPreview.ts` filter the read plan's map to the files they permit.
  `compareInspectionFindings.ts` and `inspectionGuidanceEvidence.ts` run the read through the child entry point once
  for each snapshot. Verify with tests that a filtered map names no file, symbol, reference or caller outside its
  permitted files, that a file seen in part keeps only the symbols in that part and that a quote counts exactly the
  bytes of the text it selects. Verify `grep -rn "buildInspectionMap(" packages apps evals` finds no caller outside the
  files that tasks 7.8 and 7.9 change.
- [x] 7.7 Apply the versions of design decision 11: the map version in `inspectionReadEvidence.ts`, the rules version
  in `inspectionPolicyKey` and the cleanup and structure scanner versions. Give a pass that the deploy interrupts the
  outcome of that decision: in `inspectionFindingActivity.ts` an incremental read whose baseline has an earlier map
  version closes through `closeFindingPass` before any further finding step, `stageInspectionEvidence` records the key
  in the checkpoint's `usage.policyKey` and `rankPackageFeatureAdoptions.ts` never ranks again if the checkpoint
  holds a ranking. Verify with unit tests that a stored version 1 map gives a full read and a confirmation signed
  under the earlier key is refused before spend. Verify in `inspectionFindingActivity.integration.test.ts`, with a
  stubbed model that counts its calls, that a checkpoint written under the earlier key ends as follows: a full read
  finishes with each stored step charged once, an incremental read publishes one partial report with its findings
  after no further finding call, an incremental read with no paid step publishes one with every subject named, a
  changed call site causes no second ranking call and each Topic's next read is planned as full if its baseline is
  version 1.
- [x] 7.8 Run the scopes and scanners on the version 2 map: `inspectionScopes.test.ts`,
  `inspectionScopeSafety.test.ts`, `scopedInspection.integration.test.ts` and `repositoryModules.test.ts` pass, with
  any map a test built through the regular expression builder now built by the source reader or as a typed literal.
- [x] 7.9 After task 6.7 shows parity, delete `@babel/parser` and `@babel/traverse` from
  `packages/pipeline/package.json`, every Babel import in `packages/pipeline`, the regular expression builder and
  `toFileImports` in `inspectionRepositoryMap.ts` and the `@carlnotes/` rule. Run `bun install`. Verify
  `grep -rn "@babel" packages apps` finds nothing, the root `package.json` still declares `@babel/parser` for
  `scripts/commentGroups.ts`, and `bunx knip`, `bun scripts/check-package-boundaries.ts` and `tsc -b` pass.
- [x] 7.10 Update `packages/pipeline/AGENTS.md`, `packages/pipeline/inspections/AGENTS.md`, `apps/worker/AGENTS.md`,
  `packages/contracts/AGENTS.md`, `apps/docs/runtime-architecture.md` and `apps/docs/telemetry-coverage.md` for the
  source reader, its failure reasons and its measurements. Verify no file in them names Babel or the regular
  expression map as current.

## 8. Verification by symbol range

- [x] 8.1 Apply design decision 10 in `verifyInspectionFinding.ts`, with the map passed to it. Verify with a case in
  `verifyInspectionFinding.test.ts` for each scenario of the `inspection-findings` delta and with
  `securityInspectionRechecks.test.ts` and `recheckInspectionFindings.test.ts` passing.
- [x] 8.2 Replay every report that the current rule accepts in the committed eval results under `evals/results/`
  through the new rule and list each new refusal in design.md with its cause. Verify
  `inspectionFindingFingerprint.test.ts` passes and `git diff --stat` shows no change to
  `inspectionFindingFingerprint.ts`.
- [x] 8.3 Verify with a test that a refusal for lines outside the symbol returns the symbol's range in its reason
  and reaches the finder the way today's refusal reasons do, with no prompt file changed.

## 9. Go: map, rules and fixture

- [x] 9.1 Write the Go symbols: functions, methods with their receiver as container, structs, interfaces, types,
  constants and variables, exported by capital letter, with doc comment lines in the range. Verify with a unit test
  for each kind.
- [x] 9.2 Write Go import resolution from `go.mod` and `go.work` per design decision 7, with the package index and
  the fallback to the first non-test file. Verify with unit tests for a module import, a local `replace`, a `go.work`
  with two modules and a name whose declaring file is outside the stream.
- [x] 9.3 Write the Go rules of design decision 8: a syntax rule for each of the five Performance checks,
  `functionStructure` and the five Security rules. Verify with a unit test for each rule on a matching call and on a
  call with only string literals.
- [x] 9.4 Extend the Quality scanners that read the map to Go: entry files (`package main`, `_test.go`), exported
  names and `go.mod` requires for `declaredDependency`. Verify with cases in `qualityInspection.test.ts`.
- [x] 9.5 Write Go package call sites and the `go.mod` and `go.work` facts in `package_manifests`. Verify with unit
  tests for an aliased import, an assumed package name with a `/v5` suffix, a shadowed name and a `require` block.
- [x] 9.6 Add the Go fixture repository `evals/inspection-findings/repositories/freight-gateway/` with a `go.work`,
  two modules and planted issues and labels for Performance, Quality and Security. Register its suites in
  `inspectionFixtures.ts` apart from the release gate. Add its golden file to the crate. Verify
  `inspectionFixtures.test.ts` passes, `bun run eval:inspection-findings --plan` lists the Go suites and the gate's
  totals stay 39 planted issues and 97 graded labels.
- [x] 9.7 Describe the Go fixture and the separate scoring in the eval docs that list the fixtures and in the root
  AGENTS.md `evals/` entry. Verify the parity check passes with AGENTS.md inside its limit.

## 10. Go for Tech Stack

- [x] 10.1 Add the optional `ecosystem` to `packages/contracts/inspectionPackageChanges.ts` and to
  `PackageDependency`, read as `npm` if absent. Verify with a contract test for a stored row with no ecosystem and
  with `bun scripts/check-contract-freeze.ts`.
- [x] 10.2 Create one version module in `packages/pipeline/inspections` that parses and orders npm and Go versions:
  the `v` prefix, prereleases, pseudo-versions and `+incompatible`. Replace the `X.Y.Z` patterns and `Bun.semver`
  calls in the package pipeline with it. Verify with unit tests for each form and the existing package tests.
- [x] 10.3 Read Go dependencies in `packageDependencies.ts` and `packageLockfiles.ts` from the manifest facts and
  `go.sum`: direct requires, `// indirect` skipped, a local `replace` skipped, the module folder as the workspace.
  Verify with cases in `goDependencies.test.ts`, including a `go.sum` that lacks a required version.
- [x] 10.4 Create `goModuleProxy.ts` beside `npmRegistry.ts` per design decision 12, with module path escaping and
  the private repository rule. Verify with `goModuleProxy.test.ts` on a stubbed fetch: a lookup recovers after one
  failure, a proxy that stays down leaves a gap for each module while the npm changes still report, a 404 gives a
  gap with no retry and a private repository sends only proven public module names.
- [x] 10.5 Take Go release evidence in `packageReleaseEvidence.ts` and `packageReleaseSupport.ts`: neutral fields for
  each version, deprecation and retraction from the `.mod` file, the `go` and `toolchain` fit, the next major path
  probe and the upstream repository with `vX.Y.Z` and `<folder>/vX.Y.Z` tags. Verify with cases in
  `goModuleEvidence.test.ts` for each.
- [x] 10.6 Make the candidate, finder, coverage and verification modules follow the ecosystem: Go fix guidance, the
  `go.mod` require line as the cited location with no call site, coverage reasons that name the registry and no
  reviewed replacement for a Go module. Verify with cases in `goPackageChanges.test.ts`, which runs the whole finder,
  and a Fix Prompt test for the Go commands.
- [x] 10.7 Admit Go to Tech Stack selection and eligibility: `inspectableFiles.ts` with the `upgrades` rules version
  at 7, `pinnedPackageChangeRead.ts` with `go.sum` and `go.work` as metadata, `stackSelection` in
  `measureRepository.ts` and the copy in `packages/core/lib/newInspection.ts` and
  `apps/api/mcp/createInspectionResults.ts`. Verify with tests for the picker and `create_inspection` scenarios: a
  Go module is offered, a Python-only selection is refused with both manifests named and a mixed repository gives
  one report.
- [x] 10.8 Follow the ecosystem in the clients: the manifest link in
  `packages/core/components/InspectionFindingsList.tsx`, a Go package change in `inspectionTopicPageStories.ts` and
  the `read_inspection_upgrades` and `read_upgrade_fix_prompt` results. Verify the story on web and in the mobile
  Storybook, compare both renders and record the web references and any gap in `apps/mobile/parity.md` terms.
- [x] 10.9 Add the Go Tech Stack fixture: a tree with `go.mod`, `go.sum` and call sites, a frozen
  `evals/inspection-findings/tech-stack-go.json` with its digest guard, a suite in `techStackEval.ts` scored apart
  and `proxy.golang.org` in the hosts `refuseRepositoryRequests()` blocks. Verify the suite runs with no network and
  the npm suite's bar is unchanged.
- [x] 10.10 Name the Go module proxy in `apps/web/src/pages/PrivacyPage.tsx` and describe Tech Stack for Go in
  `health-code-inspections.md`, `security-faq.md` if it names the registry, and `apps/docs/telemetry-coverage.md`.
  Verify `bun run build:docs` succeeds and the privacy page test passes.

## 11. Benchmarks and the size limit

- [x] 11.1 Run `baseline/run-baseline.sh` and the three flag runs of task 2.2 with the source reader on the same
  three trees. Save the output in `source-reader/` in the change folder and fill the Source reader table in
  design.md beside the Babel baseline, with the binary's own peak in a column beside the process tree's. Verify each
  file parses with `jq`, names the same commit as its baseline file and holds both peaks.
- [x] 11.2 Run scaled mode for every kind with `--slots 2`, `--static-checks` and `--snapshot-child` in the production
  image under `docker run --cpus 4 --memory 8g`, refining the last 25 MB step in 5 MB steps. Do task 12.1 first
  because the image needs the binary. Mount `scripts/` and the three trees read-only because the image has neither.
  Measure an idle inspections worker in the same image and add it to the container's peak. Record every measured
  process and the container at each step in The chosen limit in design.md and save the output in a folder of its own
  under `source-reader/`. Verify the table names the process that first misses its half.
- [x] 11.3 Fix the process that sets the limit, then repeat task 11.2, until design decision 14 leaves the limiter for
  a later change. The fixes known now: the snapshot child writes each file to a pipe in the snapshot stream's frames
  and keeps only a count, the Quality and Security reader children take the snapshot stream and scan file by file
  and the worker sends no serialized copy of the selection. Make the snapshot child's fix even if another process
  sets the limit. Verify each fix with its module's tests, a test that the snapshot child's peak does not grow with
  the selection, and the repeated run. Record each fix in design.md with the process, the limit before and the limit
  after. If a limiter is left, name it there with its numbers and why its fix redesigns how the finding pass reads
  files.
- [x] 11.4 Set `INSPECTION_SIZE_LIMIT_BYTES` in `packages/contracts/inspectionEstimates.ts` to the number the rule
  gives. If the rule gives less than 50,000,000, keep 50,000,000, record in design.md which process missed and by how
  much and continue. Verify with tests at the new boundary: an exact fit records no size gap, one more file gives a
  partial report with the omitted file listed, and the selection order and selection hash tests pass unchanged.
- [x] 11.5 Verify the estimate, reservation and finding pass budget formulas are untouched: `git diff` shows no
  change to them, their tests pass unchanged and a test estimates a selection at the new limit with the existing
  formula.
- [x] 11.6 Add a benchmark test that runs scaled mode with two slots under lowered limits on an eval fixture and
  asserts each step reports its headroom. Verify the recorded run at the new limit in `source-reader/` stays under
  half of each process's memory limit, under half of the container's 8 GB and under 45 seconds. If the limit stayed at
  50,000,000 because a process missed, verify that the record names that miss instead.
- [x] 11.7 Update the disk formula, the measured peak, the container's peak with two slots and both
  `temporal-inspections` rows in `apps/docs/deployment.md` for the new limit. Change nothing in Northflank. Write the
  disk and memory to set, or that neither changes, under Workflow follow-up here. Verify the documented numbers follow
  from the formula and the measurements in design.md.
- [x] 11.8 Measure what a later Inspection holds: each benchmark run after a size's first loads the last read's
  stored map once the source is read, holds it through the plan and packs its own evidence at the end. Store the read
  evidence and the read baseline as gzipped pages of 500 files inside the encrypted value
  (`packReadEvidence`, `unpackReadEvidence` and `encryptedReadEvidence` in `packages/db/schema/columns.ts`), load the
  baseline after the source read, keep only each file's hash of it and collect its map. Check for a collection after
  each page, with `createMemoryCollection` moved to `packages/server/memoryCollection.ts`. Verify with the column's
  tests that a value stored unpacked still reads, with the benchmark test that a later run loads the map, and with a
  run of the 12 pairs at the chosen limit with the last read held.
- [x] 11.9 Estimate a selection above 50,000,000 bytes on the inspections worker. The api and the sweep measure the
  selection from the tree with `measureRepository`. A larger one runs `previewInspectionReadWorkflow` on the
  `inspections` queue with one attempt inside `INSPECTION_READ_PREVIEW_TIMEOUT_MS`, under one workflow id for its
  Topic, user and options, so a repeated request joins the preview under way. A person's request waits
  `INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS` and a scheduled preview the whole time. A smaller selection is estimated in
  the calling process as before. Verify with the admission integration test that a large measure reads no file in the
  calling process and returns the worker's quote, with the client test that a repeat joins and a wait ends, with the
  workflow test that the workflow returns its activity's quotes, and with the worker's registry tests.
- [x] 11.10 Keep the read evidence out of every read that does not use it: the repository columns of a manual start
  and a preview, the publication's two reads of the Inspection and the resume source's two. Verify with `tsc -b`, the
  start tests and the admission and chaos integration tests.
- [x] 11.11 Record in design.md and `apps/docs/deployment.md` what a publication holds on the main worker and what an
  Inspection stores in the database at the chosen limit. Verify the numbers follow from the measurements in design.md.
- [x] 11.12 Measure the real VS Code selection, which the image's own limit now lets scaled mode read whole, and fix
  what its Security read holds: check for a collection after each file in the secret value search
  (`findFileSecretValues`), in the redaction (`maskKnownValues`) and after each file that the session map cuts
  (`limitInspectionMap`), and have the benchmark let go of the texts it packed. Verify with the modules' tests, the
  probes in `source-reader/vscode-security-probes/` and the run of the 12 pairs at the chosen limit. Name the redacted
  copy in design.md as the limiter left, with its numbers.

## 12. Image and deploy

- [x] 12.1 Add the Rust stages of design decision 15 to the Dockerfile and copy only the binary into the runtime
  stage. Verify `docker build` succeeds, the image holds `/app/crates/source-reader/target/release/source-reader`
  and no other file of the crate, and `bun run check:built-dependencies` still passes in the build.
- [x] 12.2 Check the binary at the inspections worker's start by running it with `--version` and comparing its rules
  version with the constant, and run the same command in `scripts/image-smoke.sh`. Verify with a worker test in
  which a missing binary and a wrong rules version each stop the start with a logged reason, and with
  `bun run smoke:image`.
- [x] 12.3 Cover the binary in the inspection worker hash through the literal path and build the binary before the
  dev worker starts. Verify with a case in `apps/worker/inspectionWorkerHash.test.ts` in which changed binary bytes
  change the hash, and by `bun run dev` starting the worker from a clean checkout.
- [x] 12.4 Describe the Rust stage, the binary's path, the setting and the local build in `apps/docs/deployment.md`,
  `apps/docs/development-services.md` and `apps/worker/AGENTS.md`. Verify each documented command runs as written.

## 13. Copy and docs for the limit and languages

- [x] 13.1 Update every place that holds the limit as text, listed in design decision 17. Derive the number from
  the constant in the tests that assert `50.0 MB`. Verify every match of
  `grep -rn "50\.0 MB\|50,000,000\|50 MB" apps packages` is gone or right for the new limit.
- [x] 13.2 Add a test that fails if `health-code-inspections.md` or `add-to-ai.md` states another limit than the
  constant in megabytes. Verify it fails on a throwaway edit of either page.
- [x] 13.3 Add the language support list to `health-code-inspections.md`: full support for TypeScript, JavaScript
  and Go, read-only support for the other inspectable languages and what each level covers. Verify
  `bun run build:docs` succeeds and the page reads right in the built site.
- [x] 13.4 Compare the new inspection picker and its total on web and mobile at the new limit, the
  `create_inspection` description and preview, and the stories in `newInspectionStories.ts` and
  `NewInspectionDialog.stories.tsx`. Verify every state shows the new limit and record the web references and any
  unverified gap. The approval of the changed stories' baselines is under Workflow follow-up because the UI tests'
  approval command accepts only a workflow run of the pushed commit.

## 14. Evals and integration

- [x] 14.1 Run `bun run check`. Verify it passes with the cargo steps, the comment check on `.rs` files and the
  contract freeze.
- [x] 14.2 Run the full findings eval once, after every other check passes: write its expected cost in the Model spend
  table, then run `bun run eval:inspection-findings` at finding prompt version 19 with the Go suites. Verify 39 of 39
  planted issues and 97 of 97 graded labels, with each Go suite and both Tech Stack suites at their bars in their own
  rows. If a suite misses, fix the cause and run only that suite again inside the limits of design decision 18. Leave
  the result files under `evals/results/` for the commit.
- [x] 14.3 Run `bun evals/inspection-findings/inspectionFindingsEval.ts --plan --dogfood-carlnotes`, the offline check
  of the pinned CarlNotes tree. Verify it names no missing path and finds candidates for both subjects. Do not start
  the paid `--dogfood-carlnotes` run.
- [x] 14.4 Run an Inspection of a TypeScript repository and of a Go repository on the local dev stack, for every
  inspection kind, with podcast episode recording and topic video rendering paused in the local admin console. Use
  repositories under 1 MB: the eval fixtures' GitHub copies if they exist, and otherwise public ones. Publish no new
  repository. Add each cost to the Model spend table and start none that could take the total past $95. Verify each
  ends with a report, the reading measurements on the admin read include the binary and a Go package change shows its
  `go.mod` link on web and mobile. Restore both switches.
- [x] 14.5 Run `openspec validate add-source-reader --strict`. Verify it reports the change valid, that design.md holds
  the Babel baseline, the source reader measurements, the chosen limit, every parity difference and a Model spend total
  under $100, and that `git status --ignored` shows no ignored file in the change folder.

## Workflow follow-up

- Before the deploy the owner raises the ephemeral storage of `temporal-inspections` in Northflank from 4 GB to 5 GB.
  Two slots at the 345 MB limit can hold 4.3 GB under the disk formula in `apps/docs/deployment.md`. The memory stays
  at 8 GB, and no other setting of the service changes. Nothing in this change touches Northflank.
- The owner's first production Inspection is the real check of the source reader on a large repository, in place of the
  paid `--dogfood-carlnotes` run.
- Confirm the first CI run after the push: the `gate` job runs the cargo steps, `advisories` reads `Cargo.lock`,
  `inspection-integration` passes on its own Postgres and CodeQL analyzes Rust.
- After the deploy compare the reading measurements of the first production Inspections with design.md and check
  that each Topic's first Inspection was a full read.
- After the push the UI tests workflow captures the stories that this change reaches: the new inspection dialog at
  the new limit, the Go package change on the Topic page and every dollar label from a thousand dollars up. Read the
  report with `bun run visual:open`, then approve with `bun run visual:approve -- --run <run id>` and commit the
  baselines. The approval accepts only a workflow run of the pushed commit, so it cannot happen before the push.
- Released mobile apps hold the earlier limit in their bundle. Publish an app update if the owner wants them to show
  the new limit before the next store release.
- Archive only through `/ship`, which runs `openspec archive add-source-reader --yes`.
