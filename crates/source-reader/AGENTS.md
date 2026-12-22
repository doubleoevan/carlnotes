# crates/source-reader/

The source reader: one Rust binary that parses source files for an Inspection. A RepositoryReader fetches a
repository's files, and the source reader reads their syntax. It reads files as data. It never runs repository code,
reads a path the request does not name, or opens a network connection, and `tests/no_network.rs` fails if a crate that
opens sockets joins `Cargo.lock`.

## Entry points

- `src/main.rs` reads one JSON request on the first line of standard input and the snapshot stream after it, writes one
  JSON result on standard output and ends. With `--version` it prints the binary's and the rules' versions, which the
  worker checks at its start.
- `packages/pipeline/inspections/sourceReader.ts` starts it from the reader child and reads its result.
  `packages/contracts/sourceReader.ts` defines the request, the result and the exit codes, and
  `packages/pipeline/inspections/sourceReader.test.ts` parses the binary's real output with that contract.
- An invalid request or another rules version ends with exit code 2 and one JSON line on standard error. Exit code 3 is
  the time limit and 4 the memory limit. The caller splits a batch that ends with 3, 4 or a crash.

## Layout

- `snapshot_stream.rs` reads the files one at a time from the stream the request names, so memory holds the files being
  parsed and never the selection. `snapshot_reader.rs` reads the resolver manifests first, then parses on the request's
  threads. A panic costs the one file that caused it.
- `read_request.rs` and `read_result.rs` hold the request and the result. `file_reader.rs` reads one file: its map
  entry, its candidates, its package calls and what it declares as a manifest. `syntax_tree.rs` parses a file under a
  time limit and walks its tree without recursion.
- `read_limits.rs` is the watchdog for time and resident memory.
- `python_syntax.rs` walks Python scopes and records ranges, imports, calls and signals. In `python_syntax/`,
  `scope.rs` binds local names, `expressions.rs` tracks query bounds and loaded relationships,
  `bindings.rs` reads aliases and literal exports, `projects.rs` resolves relative modules and static project layouts,
  `operations.rs` checks bound operations and `manifests.rs` locates declarations. Pass selected `pyproject.toml` and
  `__init__.py` files into every resolver batch. Keep repeated package locations in order when expanding the result.
- `language.rs` maps a path to its language and its support. TypeScript, TSX, JavaScript, Go and Python have a grammar. Every
  other language is read as lines through text patterns.
- `repository_map/` writes a file's symbols, calls and signals. `import_resolver/` resolves imports against the selected
  paths, workspace packages, `tsconfig` paths, `go.mod` and `go.work`.
- `script_syntax/` resolves the names of a TypeScript or JavaScript file to their declarations, and `go_syntax/` those
  of a Go file. `script_syntax/script_scopes/` resolves every use in one walk of the scope tree once the file's names
  are declared. A Go file references the files that declare the names it uses, in its own package and in the packages it
  imports.
- `job_dispatch.rs` reads literal submissions and `python_syntax/dispatch.rs` binds dispatchers to imported handlers.
  Both return hashes for the current selection only.
- `static_checks/` runs the rules over syntax, and `text_rules/` the rules that read lines, in every language.
  `package_call_sites/` lists the uses of imported packages and `package_manifests/` the dependencies a manifest
  declares.
- `rules/text/patterns.yml` holds every named text pattern. `rules/<kind>/text/` holds rules over lines and
  `rules/<kind>/<language>/` rules over syntax. Python's operation lists feed `python_syntax/operations.rs`.
  Go and TypeScript use ast-grep's YAML. A `typescript` rule covers TSX and JavaScript.
  `rules/performance/typescript/workerQueue.yml` records both handlers, hours and concurrency when a shared
  worker dispatches between them. Its observation replaces the line's generic worker candidate.
  `src/rules.rs` embeds each file and pins a digest of them all.
- `tests/golden/` holds the results of the TypeScript reader before this one on the TypeScript eval fixtures, and this
  one's reviewed results on Go and Python fixtures. `tests/fixtures/long-functions/` is the one fixture the crate keeps itself,
  a Go module with a function past the line limit and a statement at the nesting limit, because no eval fixture holds a
  quality candidate. `tests/go_rules.rs` runs each Go rule on a call it finds and calls it ignores.
  `tests/common/mod.rs` writes a request, runs the built binary and reads its result for `tests/binary.rs` and
  `tests/golden.rs`.

## Commands

- `bun run build:source-reader` builds the release binary that the worker, the benchmark and the pipeline's tests run.
- `cargo test --locked --manifest-path crates/source-reader/Cargo.toml` runs the tests. `cargo fmt` and
  `cargo clippy --all-targets --locked -- -D warnings` must pass. `scripts/preflight.sh` runs all three.
- `bun scripts/sourceReaderImage.ts tag` prints the crate's image tag, a sha256 of every file in this folder but
  `target/`.

## How the binary reaches production

No Northflank build compiles this crate.

- CI's `source-reader` job builds it. On a push to `main` it asks GHCR for
  `ghcr.io/doubleoevan/carlnotes/source-reader:<tag>`. A missing tag runs the tests, builds the release binary for
  linux/amd64 on Ubuntu 24.04, runs it in the runtime's base image, and hands it to the `publish-source-reader` job, which publishes an
  image that holds only `/source-reader`. Only that job, which runs none of this crate's code, can write a tag. A tag that exists skips the build. A pull request builds and tests a change to this folder and
  publishes nothing.
- The Dockerfile's `source-reader` stage works out the same tag, pulls the image with
  `bun scripts/sourceReaderImage.ts pull`, checks the layer's sha256 and the binary's version, and copies the binary to
  `target/release/source-reader` in the `web` and `worker` images. A missing or unreadable image runs
  `scripts/compile-source-reader.sh`, which compiles this crate with the toolchain that `rust-toolchain.toml` pins.
- A change here reaches production in its push to `main`: CI publishes the new tag, then its `start-release` job starts
  Northflank's `release-main`, whose worker build pulls it. `rust-toolchain.toml` is the one Rust version pin. The
  deployment guide's "The source reader's binary" section has the details.

## Rules

- A rule edit changes the digest and fails a test. Raise `RULES_VERSION` in `src/rules.rs` and
  `SOURCE_READER_RULES_VERSION` in the contract together, then pin the new digest. The version joins
  `inspectionPolicyKey`, so a confirmation signed under the earlier rules is refused before spend.
- The result's shape is the contract. Change `read_result.rs` and the contract in one change.
- A repository file is hostile input. Walk a tree with `SyntaxWalk`, never with recursion, and keep work linear in the
  file's size.
- The code-style skill's Rust rule decides names and comments. `clippy.toml` allows no short name, loop indexes
  included.
