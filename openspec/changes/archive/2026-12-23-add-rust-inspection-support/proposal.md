# Proposal

## Why

Health Code Inspections read Rust as lines. A Rust repository gets text patterns only: no symbols, no imports or calls
between files, no static checks, no check that an issue's lines belong to the function it names and no Tech Stack
report. The source reader story moved Go to full support and the Python story refined the pattern. This change applies
that pattern to Rust.

This is about inspecting Rust repositories. The source reader is itself written in Rust, and that is a separate fact:
the reader's own crate stays out of what this change reads.

## What Changes

- **Source reader, syntax**: parse `.rs` files with the tree-sitter Rust grammar. List functions, methods, `impl`
  blocks, traits, structs, enums, type aliases and constants with their line ranges. Resolve imports through `mod`
  declarations, `use` paths, `crate::`, `self::` and `super::`, Cargo workspaces and path dependencies. List each
  file's calls to symbols of other selected files. Treat `pub use` and `pub mod` facades as re-exports.
- **Source reader, checks**: add Rust rules under today's check names. Performance: `loopQuery`, `unboundedRead`
  (both subjects), `blockingRequest`, `modelCall` and `workerQueue`. Security: `shellCommand`, `dynamicCode`,
  `rawQuery`, `rawHtml`, `fileSystemPath` and `requestUrl`. Quality: `functionStructure`. No check gets a new name.
- **Subject scopes and the verifier**: a subject reads the Rust files that name one of its operations the way Rust's
  libraries do. A subject with a static candidate is never reported as empty. A Rust backend with no code that draws a
  page or a screen gets no grade for Frontend rendering and bundle. The verifier knows Rust's bare declarations and
  takes a worker from the reader's own evidence.
- **Secrets in code**: find a credential in a Rust constant, which states its type, and in Rust's string forms. A
  declaration with a type in Go, TypeScript or Python counts too.
- **Test code**: Rust files under `benches` folders and the Rust test file names join the per-kind test rules. The
  reader applies the same rule to an inline `#[cfg(test)]` module and to a module file that one declares, which no
  path rule can see.
- **Selection policy**: pin `target/`, `vendor/` and build-script output under `OUT_DIR` as excluded for every kind.
  Admit `Cargo.toml`, `Cargo.lock` and the toolchain file as Tech Stack evidence. Raise
  `INSPECTABLE_FILE_RULES_VERSION` for every kind.
- **Read planning**: the read evidence records one list of the languages that the completed read parsed as syntax. The
  list replaces the Python marker. A baseline that read Rust as lines has no edges for Rust files, so the next read of
  a selection with Rust source is full with reason `baseline`, once. The map version stays at 2. A resumed pass keeps
  the two rules that Python settled.
- **Tech Stack**: add the `cargo` ecosystem. Read direct dependencies from `Cargo.toml` and exact versions from
  `Cargo.lock`. Look up versions, publish dates, yanked releases and the required Rust version on crates.io. Take
  release notes from the crate's repository the way npm, Go and Python packages do. Join package uses to
  dependencies through the manifest's own keys. Deliver each finding as a Fix Prompt. Tech Stack still installs
  nothing, applies no patch and verifies no patch.
- **Private repositories**: send crates.io a crate name only with independent proof that the crate and its locked
  version are public. Never send credentials or a private registry's address to a registry or a model. One shared
  mask hides every registry and git address in Cargo files except crates.io's and, for a public repository, a
  `github.com` repository's.
- **Outages**: the crates.io client retries through the shared registry fetch. A registry that stays down leaves a
  coverage gap for each crate and the report still publishes.
- **Request pace**: every worker process shares one Redis slot for crates.io, so all of them together send at most one
  request a second.
- **TOML files**: one function parses every TOML file of a repository and refuses a file that would hold the worker.
  uv's, Poetry's and Pipenv's files get the same limit.
- **Quality's map checks**: Rust joins the unused export, unused file and unused dependency checks with crate roots as
  entry points.
- **Picker and copy**: Tech Stack accepts Rust source with a `Cargo.toml`.
- **Read benchmark**: the scaled mode scales Rust crates. A Rust read at the 345 MB limit stays inside the memory and
  time headroom that the source reader set.
- **Evals**: add the `parcel-tracker` Rust fixture repository and the `tech-stack-rust` fixture. Add a `rust-release`
  run that prices every suite from the price history's recent settled charges, runs the Rust suites first and stops
  before a suite that the $60 limit would refuse. Rust fixtures stay out of the reader crate's build, `cargo fmt`,
  clippy and the comment groups check.
- **Docs**: Rust moves from read-only to full support in the inspection docs, with a Rust crates section.

Nothing here is breaking. The change adds no Dockerfile build step: CI's source reader jobs build and publish the
binary and the image copies it. The change starts no Inspection of a real repository. Evan runs those after the deploy.

## Capabilities

### New Capabilities

None. Every behavior extends a capability that exists.

### Modified Capabilities

- `source-reader`: Rust becomes a syntax language with symbols, import resolution, calls, package uses, manifest
  lines and checks under the existing names. The line-read example stops naming Rust.
- `inspection-read-planning`: the read evidence's list of syntax languages decides the one full read after a language
  gains syntax support. Rust joins the re-export walk, the compact read baseline and the subject scopes.
- `inspection-report-cards`: a subject with a static candidate is never reported as empty.
- `inspection-findings`: a cited line registers a worker if the source reader found one there, and a finding never
  focuses on a bare Rust declaration.
- `inspection-upgrades`: Tech Stack reads Cargo dependencies, crates.io and crate repositories, with the private
  repository rule, the outage rule, the request rate that all worker processes share, the limit on slow TOML files and
  the verified join of uses to dependencies.
- `repository-inspections`: the selection policy's Rust test rules and pinned exclusions, the picker's Rust workspace,
  and what makes a file frontend code.
- `quality-inspections`: Cleanup traces Rust files from crate roots and compares Cargo declarations with mapped uses.
- `security-inspections`: Secrets in code finds a credential in a declaration that states its type, as every Rust
  constant does, and in Rust's string forms.
- `inspection-source-metrics`: a scaled Rust read at the size limit keeps the current headroom.
- `eval-harness`: the Rust fixtures, the order of the `rust-release` run, the estimate from recent prices and the stop
  before a refused reservation.

## Impact

- **Crate**: `crates/source-reader/` gains the `tree-sitter-rust` feature of `ast-grep-language`, a `rust_syntax`
  module, Rust rule files, a fourth function structure, a Cargo resolver and a Cargo manifest reader. `RULES_VERSION`
  and `SOURCE_READER_RULES_VERSION` go from 2 to 3 with a new digest. The crate's files change, so CI publishes a new
  binary image tag.
- **Contracts**: `packages/contracts/sourceReader.ts` adds `rust` to the syntax languages, an `impl` symbol kind and a
  `cargo` manifest. `packages/contracts/inspectionPackageChanges.ts` adds the `cargo` ecosystem.
- **Pipeline**: `packages/pipeline/inspections/` changes the file rules, the read evidence, the package manifest
  paths, the dependency reader and the Quality map checks. It adds the Cargo manifest and lock readers, the crates.io
  client and the Cargo package changes.
- **Server package**: `packages/server/childProcessRequest.ts` sends a long list to a child process in parts, and
  `packages/server/inspectionRetry.ts` keeps a wait for a turn out of the time that a read has for its retries.
- **Database package**: `packages/db/waitForRateLimitSlot.ts` holds the wait for a shared Redis slot that the crates.io
  client and the Resend limits use.
- **Apps**: the picker's unsupported-stack copy in `packages/core/lib/newInspection.ts`, the MCP result in
  `apps/api/mcp/createInspectionResults.ts`, the registries on the privacy page and the worker's two activities that
  pass the repository's visibility to the address mask.
- **Scripts**: the read benchmark's scaled mode and the comment groups check's fixture exclusion.
- **Evals**: `evals/inspection-findings/` gains two fixtures, a static candidate check and the `rust-release` plan.
- **Docs**: the inspection page, the telemetry coverage page, the agent setup guide, the README, `evals/README.md`
  and the AGENTS.md files of the crate, the pipeline, the server package, the worker and the root.
- **External service**: crates.io's public API, read without credentials, at most one request a second from every
  worker process together.
- **Reads after deploy**: every kind's policy key changes, which asks for a new cost estimate. A Topic with Rust
  source in its selection makes one full read. A Topic without Rust source keeps its baseline.
