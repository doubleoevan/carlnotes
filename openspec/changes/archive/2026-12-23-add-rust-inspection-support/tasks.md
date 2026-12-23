# Tasks

## 1. Contract and versions

- [x] 1.1 Add `rust` to the syntax languages, the `impl` symbol kind, the optional `hasUnknownPackageUse` file field
      and the `cargo` manifest shape to `packages/contracts/sourceReader.ts`, and the same shapes to the crate's
      `read_result.rs`. Verify with the contract's tests and `cargo test`.
- [x] 1.2 Add the `cargo` ecosystem with its manifest name and crates.io page prefix to
      `packages/contracts/inspectionPackageChanges.ts`, and fill every ecosystem switch that `tsc -b` then reports.
      Verify that `tsc -b` passes and that an older package change with no ecosystem still reads as npm.
- [x] 1.3 Raise `RULES_VERSION` and `SOURCE_READER_RULES_VERSION` to 3 and pin `RULES_DIGEST` again once the rule
      files are final. Verify that the crate's digest test and the pipeline's rules version test pass, and that
      `INSPECTION_MAP_VERSION` is still 2.

## 2. Source reader: packages and import resolution

- [x] 2.1 Enable the `tree-sitter-rust` feature, add `SyntaxLanguage::Rust` and map `.rs` to it in `language.rs`.
      Verify that a Rust file parses through `parse_file` and that a file with a syntax error is still mapped.
- [x] 2.2 Add `Cargo.toml` to `is_resolver_manifest` and to the pipeline's `RESOLVER_MANIFEST_PATTERN`. Verify with a
      test that every batch of a split read receives every selected `Cargo.toml`.
- [x] 2.3 Build the package index in `import_resolver/cargo_packages.rs`: folder, name, library code name with
      `[lib] name`, edition with `[workspace.package]` inheritance and the 2015 default, root files, workspace root,
      and resolved dependency declarations with `workspace = true`, `package`, `path` and target tables. Verify with
      unit tests for each field, a rename in `[workspace.dependencies]` and a path relative to the workspace root.
- [x] 2.4 Resolve module files and crate roots: `mod` in a root or `mod.rs`, `mod` in any other file, inline modules,
      `#[path]`, and the nearest root folder rule with a library root, one root and several roots. Verify with the
      scenarios A Rust module tree, An inline module and a path attribute, and A file's crate root.
- [x] 2.5 Resolve a path's first segment in the designed order, with the 2015 rules for `use` and a leading `::`,
      the package's own library name and a path dependency's library name. Verify with the scenarios A package's
      own library, A 2015 edition package, A Cargo path dependency, A dependency inherited from the workspace root
      and A Rust import that resolves to nothing.

## 3. Source reader: the Rust walker

- [x] 3.1 Add `rust_syntax.rs` and its submodules with one non-recursive walk that fills `FileReading`: symbols with
      kinds, containers, exported flags and ranges from the first doc comment or attribute. Verify with the three
      symbol scenarios, an `impl Trait for Type` named for its header and a `pub(crate)` item marked exported.
- [x] 3.2 Bind `use`, `mod`, `extern crate`, local items and generic parameters by scope, and list imports,
      unresolved imports and resolved packages. Verify with nested `use` groups, `as` renames, `self` in a group
      and an inline module that reads its parent's scope through `use super::*`.
- [x] 3.3 List calls by the item they import, never a later segment, at most 200 a file. Verify with
      `Parcel::new()` through a facade that declares its own `new`, a direct module call and a method call on an
      unknown value that lists nothing.
- [x] 3.4 List bare calls under glob imports against each glob's file, without local, imported and standard prelude
      names, once for each name and file. Verify with the scenarios A glob import and A prelude module two facades
      deep.
- [x] 3.5 Keep each file's renamed re-exports and, once every file of a batch is read, give a call that names one
      the original name with the facade's path, following a chain for a fixed number of steps. Verify with the
      scenarios A renamed re-export, in one batch and in two, An item that one file renames twice and A renamed item
      behind a renamed module.
- [x] 3.6 Scan macro tokens for paths that start with `crate`, `self`, `super`, a bound name or a dependency, bare
      calls under globs, `mod` declarations and `include!` literals. Verify with the six macro scenarios.
- [x] 3.7 Mark a file that holds an unknown package use: an unresolved path root in an expression, a type or macro
      tokens, an `include!` with no literal, an `OUT_DIR` path or `tonic::include_proto!`. Verify with the five
      scenarios of that requirement, and that no such path joins the unresolved imports.
- [x] 3.8 Apply the kind's test rule to `#[cfg(test)]` and `#[cfg(all(test, ...))]` items, test and bench
      functions, and module files that such a `mod` declares in the same batch, with their own module files.
      Verify with the four test code scenarios for Performance and Quality.
- [x] 3.9 Emit package uses joined through the resolved declarations: a rename, an inherited rename, a path
      dependency, a crate in two tables, two packages under one code name and a crate with its own library name.
      Verify with the Cargo scenarios of the package call sites requirement.
- [x] 3.10 Read `Cargo.toml` as a `cargo` manifest with dependency rows and lines, root files, the library flag and
      `publish = false`. Verify with a manifest test that covers target tables, inherited rows and a virtual
      workspace root.
- [x] 3.11 Read the paths that an attribute names, as tokens or as text, on items, fields, variants, parameters and
      statements, with the two functions that serde's `with` calls. Verify with the four scenarios of Rust
      attributes use what they name.
- [x] 3.12 Follow a path through a module that another file of the batch exports again, a glob brings in or a `path`
      attribute places, and list the module's own file as an import and its call. Keep at most 32 files of one file's
      glob imports for the lookup. Verify with the five scenarios of A path through a re-exported module reaches the
      module's file, and with a test of the limit.

## 4. Source reader: checks

- [x] 4.1 Add `rules/performance/rust/operations.yml` and the operations evaluator for `loopQuery`, both
      `unboundedRead` subjects, `blockingRequest`, `modelCall` and `workerQueue`, with the SQL text of sqlx query
      functions and macros. Verify with a test for each check and each look-alike in the checks table,
      including A query macro's SQL text and Sync code inside an async function.
- [x] 4.2 Add `rules/security/rust/operations.yml` for `shellCommand`, `dynamicCode`, `rawQuery`, `rawHtml`,
      `fileSystemPath` and `requestUrl`. Verify with a changing operand and a literal control for each check.
- [x] 4.3 Add `rules/quality/rust/functionStructure.yml` and the Rust `LanguageStructure`. Verify with a function
      over 80 lines, nesting at 4 and an `else if` chain that does not nest.
- [x] 4.4 Add route, job and query signal lines for Rust files: the walker's own and the patterns `rustRoute`,
      `rustJob` and `rustQueryCall`. Verify with the three scenarios of Rust files have their own route, job and
      query lines.
- [x] 4.5 Add the test crate `tests/rust_rules/` with inline sources and the golden file
      `tests/golden/parcel-tracker.txt`. Verify that `cargo fmt --check`, clippy, `cargo test` and the release
      build pass.
- [x] 4.6 Update `crates/source-reader/AGENTS.md` with the Rust modules, rules and tests. Verify that
      `bash scripts/check-comment-groups.sh --all` passes for every `.rs` file of the crate.
- [x] 4.7 Find a credential in a declaration with a type, in Rust's string forms, in a fallback and in a setting inside
      a longer literal in `secretValues.ts`, skip a placeholder that code or a shell fills in, and raise the scanner
      versions of the checks whose rules change. Verify with a case for each form and each look-alike, and with a
      Security test of the lead, the masked file and the verifier.
- [x] 4.8 Add the drivers `tokio-postgres`, `postgres`, `deadpool-postgres`, `mysql`, `mysql_async`, `scylla`,
      `rusqlite` and `mongodb` to the query checks, with `isCalledOnConnection` for a query on the connection itself
      and the SQL text from its first argument or its prepared statement. Verify with the two driver scenarios and a
      case for each driver.
- [x] 4.9 Give each Performance and Security subject the names of its Rust operations in `inspectionScopes.ts`, and
      `rs` to the control files. Verify with a table of operations, each beside a Swift file with the same text.
- [x] 4.10 Keep a subject with a static candidate out of the empty subjects, take a worker site from a `workerQueue`
      candidate, and refuse a bare Rust declaration and a citation by Rust's own words. Verify with a test for each.
- [x] 4.11 Count a Rust file as frontend code only if it names a library that draws a page or a screen or calls the
      browser, or a macro that holds such a library's markup. In every language count settings, schemas, SQL files and
      shell scripts only beside frontend code. Verify with `rustInspectionScopes.test.ts` cases for a Rust backend that
      gets no session and no grade and for six libraries and two macros, and with an `inspectionScopes.test.ts` case for
      the settings of a `web` folder with and without a page.

## 5. Selection policy

- [x] 5.1 Add `isRustTest` to `inspectionFileRules.ts` beside `isPythonTest` at its two call sites: a `.rs` file
      under `benches`, and `tests.rs`, `*_test.rs` and `*_tests.rs`. Leave `TEST_FOLDER_NAMES` as it is. Verify
      with `rustSelection.test.ts` cases for each name, for `src/commands/test.rs` as production code and for a
      TypeScript file under `benches` that keeps its place.
- [x] 5.2 Add tests that pin `target/`, `vendor/`, renamed target folders with `build/<package>/out/`, `*.pb.rs`
      and `Cargo.lock` as excluded for every kind, and a vendored manifest as no workspace. Verify that the tests
      pass with no rule change.
- [x] 5.3 Raise `INSPECTABLE_FILE_RULES_VERSION` by one for all four kinds. Verify that a Topic with no Rust source
      selects the same files under the old and the new rules, with a test over a fixture tree.
- [x] 5.4 Keep every file whose Git attribute rules were all checked before the limit on checks was spent, and name the
      rest as omitted. Verify with a `readInspectionTree.test.ts` case that needs more checks than the limit.

## 6. Read evidence

- [x] 6.1 Replace `hasPythonSyntax` with `syntaxLanguages` in `inspectionReadHistory.ts`: write the contract's list
      under the current policy key and the base list under an older one, and read legacy evidence as the base list
      plus Python if its marker is set. Verify with the four scenarios of The read evidence lists the languages
      read as syntax.
- [x] 6.2 Replace `needsPythonBaseline` with `needsSyntaxBaseline` and its table of `python` and `rust` path
      patterns at both call sites. Verify with A line-based Rust baseline, One full read restores Rust eligibility,
      No selected Rust and the existing Python cases unchanged.
- [x] 6.3 Add Rust cases to `inspectionReadBinding.test.ts`: a resumed pass with a pinned selection finishes and
      records the gap, and one with no pinned selection re-plans a full read with reason `baseline` and continues.
      Verify that both pass and that each finding step is charged once.
- [x] 6.4 Add incremental planning tests over Rust maps in `inspectionReadNeighbors` tests: a module behind a
      facade, a removed function, a type behind a facade and a prelude behind a glob import. Verify that the
      compact baseline stores one call for each name and facade.

## 7. Dependency address mask

- [x] 7.1 Add `maskDependencyAddresses` in `packages/pipeline/inspections/dependencyAddresses.ts`: it takes a text,
      the ecosystem's public hosts and whether public `github.com` addresses stay, masks every other address and
      keeps each line. Verify with urls of each scheme, Cargo's source prefixes, `ssh` addresses, credentials on a
      public host and a line count that does not change.
- [x] 7.2 Apply it to `Cargo.toml`, `Cargo.lock` and the config and credentials files of a `.cargo` folder in
      `redactInspectionModelFiles` for every kind, mask the registry tokens of that folder's files, treat an unknown
      visibility as private, and pass the visibility where the caller holds it. Verify with
      `redactInspectionModelFiles.test.ts` cases for the six scenarios of Cargo files reach a model with their
      private addresses masked, for all four kinds.
- [x] 7.3 Check that a Tech Stack Fix Prompt and every Cargo coverage reason hold no address. Verify with a test
      that builds both from a manifest with a private registry and a private git dependency.
- [x] 7.4 Mask a quoted address up to its closing quote, an address with an apostrophe outside quotes, and the proxy and
      the env tables of a `.cargo` folder. End Python's addresses the same way. Find a connection string's password that
      holds a quote. Verify with a case for each character that a password can hold.

## 8. Tech Stack for Cargo

- [x] 8.1 Take each declaration from the reader's `cargo` manifest rows, with no second parse of `Cargo.toml`:
      requirements, sources, optional and feature flags, workspace inheritance with the root's declaration line,
      `[patch]` and `[replace]`. Read the Rust version from the toolchain files and `rust-version` in
      `rustDependencies.ts`. Verify with tests for each source kind and for the lower of two declared Rust
      versions.
- [x] 8.2 Add `Cargo.lock`, `rust-toolchain.toml` and `rust-toolchain` to `METADATA_FILE_NAMES` under `Cargo.toml`
      in `pinnedPackageChangeRead.ts`, and let a picked member read its workspace root's manifest in
      `inspectableFiles.ts`. Verify with `pinnedPackageChangeRead.test.ts` cases for a lock beside a manifest, a
      member that inherits the root's lock and a lock over the size limit.
- [x] 8.3 Add `rustDependencies.ts` and `cargoLock.ts`: read the lock, take each declaration's version from its
      package's own entry, pick the one listed version that satisfies the requirement or record a gap, and classify
      sources. Verify with the scenarios Two versions in one lock, Two versions for one package, A local path
      dependency, A dependency from another source, A patched crate and No lock or a range with no resolution.
- [x] 8.4 Add `rustRegistry.ts`: the crates.io client through `readRegistryDocument` with name validation, the
      application `User-Agent`, one request a second, the size limit, the ETag cache and a zod schema. Verify with
      `rustRegistry.test.ts` against recorded responses for a crate, a 404, a wrong shape, an oversize body and a
      retry that recovers.
- [x] 8.5 Add the public record of crate versions and the private repository rule, for dependencies and for
      replacement crates. Verify with tests that count requests: none for an unproven crate, none for a mirrored
      internal crate, one for a version already seen with the same checksum, and one for a public repository.
- [x] 8.6 Add `rustPackageChanges.ts` and its branch in `packageChangeFinder.ts`: release evidence with the crate
      tag names, yanked releases, publish time, the padded Rust version rule, and a recommendation only with a
      verified declaration and use. Verify with the scenarios of Rust recommendations require verifiable releases
      and uses.
- [x] 8.7 Add the Cargo branches to `packageCoverage.ts`, `packageReleaseSupport.ts`, `packageReleaseNotes.ts`,
      `packageCallSites.ts`, `packageChangeCandidates.ts` and `verifyPackageChanges.ts`, with
      `cargo update -p <crate>@<installed> --precise <version>` and the requirement note in the Fix Prompt. Verify
      with the Fix guidance scenario and a mixed report of four ecosystems that share a package name.
- [x] 8.8 Keep one crates.io outage reason for a pass. Verify with a test where every crates.io read fails after its
      retries: the report publishes with the other ecosystems' changes, each crate has the gap, later crates wait
      for nothing, and a Rust-only outage publishes an ungraded card.
- [x] 8.9 Update `packages/pipeline/inspections/AGENTS.md`, the Rust sections of
      `apps/docs/src/content/docs/topics/health-code-inspections.md` and `apps/docs/telemetry-coverage.md` with the
      Cargo modules, full support for Rust, the Rust test names, the one full read and the crates.io lookups.
      Verify that `bun run build:docs` passes.
- [x] 8.10 Add `parseRepositoryToml.ts` and send every parse of a repository's TOML through it: the lock, the
      toolchain files, a manifest at a tag, the files of uv, Poetry and Pipenv and an upstream `pyproject.toml`. Verify
      with a test for each kind of file, for the old lock formats at 3,000 packages and for seven slow shapes, and with
      the real files on the development machine.
- [x] 8.11 Share the pace of crates.io requests through one Redis slot. Keep the timer of each process for when Redis
      cannot be reached, and leave the wait out of the retry window. Verify with `rustRegistryRequestPace.test.ts`
      cases for a retry, another process's request, a wait longer than the retry window, the timers that run during a
      wait, a stopped Inspection, a lost Redis and a Redis that comes back, and with four processes on one Redis.

## 9. Quality checks for Rust

- [x] 9.1 Read Rust package facts in `rustPackageFacts.ts` from the `cargo` manifests and the map: roots, the
      library flag, `publish = false`, the count of selected Rust files, unresolved imports and unknown package
      uses. Verify with unit tests for a binary package, a private library beside a binary, a published library
      and a package that the map holds in part.
- [x] 9.2 Trace Rust files in `qualityInspectionFindingCandidates.ts`: `noStaticCallers` under `src/` only,
      `unusedExport` only for a function, constant or static where no outside code can use the item, never for an
      item with `#[no_mangle]`, `#[export_name]` or another attribute that is not inert, and whole-file use for a
      glob or an `include!`. Verify with the scenarios of Cleanup traces Rust crates from their roots that name no
      dependency.
- [x] 9.3 Add Cargo declarations to `qualityDependencyCandidates.ts` with the skips for an unknown package use,
      build script output, optional, development and `-sys` dependencies and for a dependency that is declared with
      features or named by `[features]`. Verify with the dependency scenarios of the same requirement and Only a
      Cargo manifest changed.
- [x] 9.4 Apply `fileStructure`'s line limit to Rust and not its count of public declarations, and leave Rust
      files out of the import cycle check. Verify with the scenarios of Rust structure leads use length and
      nesting.
- [x] 9.5 Count what an attribute or a re-exported module uses, and take each word of a file with an unexplained path
      as a use of the exported name that it matches. Verify with `rustUsedCode.test.ts`: a program that uses its
      every function and crate gives no lead, and an unused one still does.

## 10. Picker, measure and copy

- [x] 10.1 Map `.rs` to `Cargo.toml` in `packageManifestPaths.ts`, count Rust under a manifest in `stackSelection`
      and let a picked member inherit the workspace root's manifest and lock. Verify with
      `packageManifestPaths.test.ts` and the scenarios A Rust crate and Rust source with no manifest.
- [x] 10.2 Name Rust and `Cargo.toml` in the unsupported stack copy of `newInspection.ts` and
      `createInspectionResults.ts`. Verify with the copy's tests on web and mobile and the contract freeze check.

## 11. Benchmark and build budget

- [x] 11.1 Scale Rust in `scripts/inspectionReaderBenchmark.ts`: repeat whole `.rs` bodies up to 16 times and
      200,000 bytes, keep crate roots and `mod.rs` files as written, and copy each crate with its manifest. Verify
      with `scaledSnapshot.test.ts` cases for scaled Rust, for resolved calls in each copy and for an
      input with no Rust that prepares the same files as before.
- [x] 11.2 Run the scaled benchmark at 345 MB with two slots for every kind on the `parcel-tracker` tree. Verify
      each read and check under 45 seconds, each limited tree under 384 MiB and the container under half its
      memory, and record the numbers in `apps/docs/telemetry-coverage.md` beside the Python run. Fix the reader on
      a miss, keep the failing measurement and run the kind again.
- [x] 11.3 Measure the release build's time, the `target` folder's size and the binary's size before and after the
      grammar, on the commands CI's `source-reader` job runs. Verify that the build fits the runner, with no
      Dockerfile step added, and record the numbers in the hand-off.
- [x] 11.4 Tell the output budget apart from the memory limit in `ReaderLimitError`, and stop splitting a batch once
      eight files alone pass what is left of the budget. Verify with a `readAvailableSourceFailures.test.ts` case
      that counts the runs of the source reader over 256 files, and with the timed repositories in the hand-off.
- [x] 11.5 Leave out of a Rust or Python file's read what no result uses: every line rule but the release rule, a walk
      step for each node without children and a lookup by name of the grammar fields that every path and call reads.
      Verify that the results over real code stay the same to the byte, and run 11.2's benchmark again.

## 12. Evals

- [x] 12.1 Add `evals/inspection-findings/repositories/parcel-tracker/` with its labels, clean controls, lock and
      predecessor revision, and skip `.rs` files under the fixture repositories through `isCommentGroupSource` in
      `scripts/commentGroups.ts`. Verify with `inspectionFixtures.test.ts`, the fixture revision check and the
      comment groups check.
- [x] 12.2 Add `rustCandidates.ts` with the unpaid candidate checks for Performance, Security and Quality. Verify
      that it passes on the fixture and fails if a planted line or a control moves.
- [x] 12.3 Add `evals/inspection-findings/tech-stack-rust.json` with its pinned digest in `TECH_STACK_FIXTURES`.
      Verify with `techStackEval.test.ts` that the fixture loads, sends nothing to a registry and refuses a
      changed digest.
- [x] 12.4 Give the release runner ordered plans, recent prices, the stop before a suite that does not fit, and the
      limit rule for a first run and a resumed one. Add the `rust-release` plan and its package script. Verify
      with `releaseLimit.test.ts` and `releasePlans.test.ts` cases for each scenario of The Rust release run
      orders its suites and stops before a refusal, and that `--plan` prints both plans with no paid call.
- [x] 12.5 Update `evals/README.md`, the root `AGENTS.md` module map and the README's Development section with the
      fixtures, the suites and the script. Verify that `bun scripts/check-agent-parity.ts` passes.

- [x] 12.6 Keep the stop in every save of the checkpoint until each suite is finished. Verify with a
      `releaseLimit.test.ts` case that interrupts a resume under a higher limit.

## 13. Integration

- [x] 13.1 Run `bun run check` and `bun run test:inspection-integration`. Verify that both pass.
- [x] 13.2 Run `openspec validate add-rust-inspection-support --strict` and the verify workflow against the
      deltas. Verify that every scenario has a test or a recorded measurement.
- [x] 13.3 Run the paid `rust-release` plan on one ledger at the $60 limit with a separate price history: the Rust
      suites first, then the Python plan's order. Verify from the checkpoint that every run suite passed. If the
      run stops, keep its results and report each unrun suite, its estimate and the limit that would finish it,
      and never call the gate passing.
- [x] 13.4 Rebase on `main`, run the gate again and prepare the hand-off with suggested Conventional Commit
      messages. Verify that nothing is committed or pushed and that no Inspection of a real repository was
      started.
- [x] 13.5 After the last fixes, compare the model inputs of every paid suite with those of its run, and rerun a suite
      only if they changed. Review the changed files, then run `bun run check` and the integration suites again.
      Verify that both pass and that each suite kept its inputs or passed its rerun.

## Workflow follow-up

- Archive the change through the project `ship` skill after the manual review, never through `/opsx:archive`.
- The owner runs the first Inspections of real Rust repositories after the deploy.
