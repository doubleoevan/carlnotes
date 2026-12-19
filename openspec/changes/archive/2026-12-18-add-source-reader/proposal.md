# Proposal

## Why

Health Code Inspections read files in about 30 languages, but every step that reads syntax handles JavaScript and
TypeScript alone, and the repository map guesses the rest. `@babel/parser` drives the Quality and Security static
checks, the Tech Stack call sites and the package change verification. The map finds declarations and imports with
regular expressions and resolves only relative and `@carlnotes/` imports, so the baseline in `design.md` leaves 33% of
imports unresolved on CarlNotes, 55% on the Temporal TypeScript SDK and 60% on VS Code. One source reader that parses
syntax trees fixes the accuracy, adds Go and gives every later language one place to go.

The baseline also corrects one premise. The benchmark's reader is the regular expression map, which never starts
Babel, and it finishes VS Code's 50 MB selection in 0.6 seconds at 398 to 435 MB. Parsing does not set today's limit:
holding and copying the snapshot between JavaScript processes does. Raising the limit is therefore a goal with work of
its own: whichever process sets the limit is fixed in this change, then measured again. `design.md` covers the rule.

## What Changes

- Add the **source reader**: a Rust crate in `crates/source-reader`, built on ast-grep's core and its tree-sitter
  grammars and shipped as one binary. It runs in its own process, takes one JSON request on standard input, reads the
  snapshot's files from a pipe and writes one JSON result on standard output. It reads files as data. It never runs
  repository code, writes a repository file to a disk or opens a network connection.
- Build the repository map from syntax trees for TypeScript, JavaScript and Go: symbols with their kind, name and line
  range, imports resolved per ecosystem (`package.json` workspaces, `tsconfig` paths, `go.mod` and `go.work`) and
  calls and callers. Every other inspectable language keeps today's map entries through text rules.
- Move the Performance checks and the Quality and Security checks that parse today to YAML rules per language and
  inspection kind under today's check names, with a rules version recorded with each read. The scanners that read
  the map and text (clones, secrets, cleanup and structure) stay in TypeScript on the new map.
- Return the Tech Stack call sites and the manifest lines from the same result, so package change verification no
  longer parses anything.
- Verify a reported symbol against the map's symbol ranges in TypeScript, JavaScript and Go. Every other file keeps
  today's text check. Fingerprint inputs do not change.
- Add Go: rules for every inspection kind's static checks, a Go fixture for the inspection findings eval, and Tech
  Stack for Go modules through the existing package pipeline with a Go module proxy client and a Go Tech Stack fixture.
- Delete `@babel/parser` and `@babel/traverse` from `packages/pipeline` and delete the regular expression map, once
  parity holds on every eval fixture and on the CarlNotes repository.
- Raise `INSPECTION_SIZE_LIMIT_BYTES` to the largest size that a fixed headroom rule allows. The rule covers each
  reader's process tree, the snapshot child and the whole worker container with two slots at the limit. A process that
  holds the limit down is fixed here, the snapshot child included. A fix that would redesign how the finding pass
  reads files is left for a later change and named in `design.md` with its numbers. The limit never drops below
  50,000,000 bytes.
- Update every place that shows the limit on web, mobile, MCP and the docs.
- Report the source reader binary's own peak memory beside its process tree's in the benchmark and keep every
  baseline and source reader result file in this change's folder.
- Build the binary in a first Dockerfile stage with cached dependencies, copy only the binary into the image and run
  `cargo fmt --check`, clippy and `cargo test` in preflight and CI.
- Install three Rust and ast-grep skills for every agent and enforce the code-style skill's Rust rule with rustfmt,
  clippy lints and the comment groups check on `.rs` files.
- **BREAKING** for stored read evidence: the map moves to version 2 and the rules version joins the evidence policy.
  Each inspection Topic's next Inspection is a full read, and a confirmation signed before the deploy is refused once.
  No database migration is needed.
- End every pass that this deploy interrupts with a report and never pay for a step twice. A full read continues from
  its checkpoint. An incremental read cannot compare its version 1 map, so it publishes what it found as a partial
  report with no further finding step.

## Capabilities

### New Capabilities

- `source-reader`: how inspection source is read as syntax. It covers the process and its limits, the request and
  result contract, language support, the map's symbols, imports and calls, static check rules and their version, and
  recovery from a file the reader cannot read.

### Modified Capabilities

- `repository-inspections`: the size limit follows a measured headroom rule that includes the worker container and never
  drops below 50,000,000 bytes, and Tech Stack accepts a Go module beside a JavaScript or TypeScript package.
- `inspection-findings`: verification confirms that the reported symbol encloses the reported lines in fully supported
  languages, and a pass that a new reader version interrupts ends with a report and never pays twice.
- `inspection-source-metrics`: every read parses the whole selection, so no map entry is reused, and the benchmark
  measures the binary's own peak, the snapshot child, the static check children, concurrent slots and the container.
- `inspection-upgrades`: Tech Stack reads Go modules, the Go module proxy and Go call sites.
- `comment-groups`: the eight-line rule covers Rust files.
- `supply-chain`: the crate's dependencies and toolchain are pinned, updated and audited.
- `deploy-mechanics`: the image includes the source reader binary, and the inspection worker hash covers it.
- `eval-harness`: Go fixtures are scored apart from the 39 planted issues and 97 graded labels, and a change can set a
  lower spend limit than $200.
- `docs-site`: the inspection guide states the measured limit and lists full and read-only language support.
- `mcp-server`: `create_inspection` describes and previews the measured limit and offers Tech Stack for Go modules.
- `customer-trust`: Privacy names the Go module proxy beside the npm registry.
- `agent-parity`: the Rust skills reach every agent, and code-style wins where one disagrees on comments or naming.

## Impact

- **Code**: `packages/pipeline/inspections` (the readers, static checks, map, package pipeline and verification),
  `packages/contracts` (the request and result contract, the size limit, the package change ecosystem),
  `packages/core` and both apps (limit copy, Tech Stack eligibility copy, stories), `apps/api/mcp`, `apps/worker`
  (the worker hash and its AGENTS.md), `scripts` (preflight, comment groups, dependency pins, the reader benchmark),
  `evals/inspection-findings` and the new `crates/source-reader`.
- **Dependencies**: removes `@babel/parser` and `@babel/traverse` from the production image. Adds a pinned Rust
  toolchain and the crate's dependencies. The root dev dependency on `@babel/parser` stays because
  `scripts/commentGroups.ts` parses TypeScript with it.
- **External services**: adds `proxy.golang.org` for Go module versions, behind the existing retry and outage rules.
- **Build and deploy**: the image build gains a Rust stage, CI installs the Rust toolchain, and the
  `temporal-inspections` disk formula and sizing are measured again at the new limit. `apps/docs/deployment.md` records
  the new disk and memory, and the owner sets them in Northflank. Contributors need the pinned Rust toolchain because
  preflight and the dev worker build the binary.
- **Cost of the first Inspection after deploy**: one full read for each inspection Topic, estimated by the unchanged
  estimate formulas.
- **Model spend on this change**: under $100 in total. The full findings eval runs once at the end, and only the
  affected suites run before that.
