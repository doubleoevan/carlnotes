# Design

## Context

See proposal.md for the motivation. This section holds only what shapes the approach.

**How Rust is read today.** `crates/source-reader/src/language.rs` maps `.rs` to the line language `rust`. A Rust file
gets the line patterns in `rules/text/patterns.yml`: a declaration pattern that knows `fn`, `struct` and `trait` and an
export pattern that knows `pub`. It gets no symbol ranges, no imports, no calls and no static check.
`packages/contracts/sourceReader.ts` lists the syntax languages as TypeScript, TSX, JavaScript, Go and Python.

**Two rule styles exist in the crate.** Go and TypeScript use ast-grep YAML rules, one file a check, loaded by
`static_checks/syntax_rules.rs`. Python uses one operations list a kind (`rules/<kind>/python/operations.yml`) that a
scope walker evaluates (`python_syntax.rs` and its seven submodules). The walker binds imports and assignments by
scope, so one pass yields symbols, imports, calls, package uses and check candidates. Quality's `functionStructure`
has one `LanguageStructure` a language in `static_checks/function_structure.rs`.

**What the selection policy already does.** The request asks for `target/`, `vendor/` and `OUT_DIR` output to join
the shared exclusions and for `tests/` to join the test rules. Reading `inspectionFileRules.ts`, `inspectableFiles.ts`
and `inspectionPathExclusion` shows that most of this holds today:

| Path | Today | This change |
| --- | --- | --- |
| `target/`, `vendor/` | Excluded for every kind by folder name | Pin with Rust scenarios and tests |
| `OUT_DIR` output | Cargo writes it to `<target dir>/<profile>/build/<package>-<hash>/out/`. `target`, `build` and `out` are all excluded folder names, so it is excluded even if the target directory is renamed | Pin with a scenario and a test |
| `tests/` | In `TEST_FOLDER_NAMES` and in `supportGroup`'s test group | Pin for Rust |
| `examples/` | Excluded for every kind by `inspectionPathExclusion` | No change |
| `bench/`, `benchmarks/` | Excluded for every kind by `inspectionPathExclusion` | No change |
| `.rs` files under `benches/` | Read as production code | Join the per-kind test rules, for `.rs` files only |
| `tests.rs`, `*_test.rs`, `*_tests.rs` | Read as production code | Join the per-kind test rules |
| Inline `#[cfg(test)]` | Not visible to a path rule | The reader applies the kind's test rule |
| `Cargo.toml` | Already a project manifest and Tech Stack manifest evidence | Also the manifest of `.rs` source |
| `Cargo.lock` | Excluded as a lockfile, and no metadata of any manifest | Read as bounded Tech Stack metadata beside a selected `Cargo.toml` |

**What a version change costs.** `decideInspectionRead` forces a full read with reason `baseline` on every Topic if
the map version differs (`canUseBaseline`). It does not compare the policy key. The read rules identity
(`INSPECTION_READ_RULES`) holds no file rule or reader rule version. A new policy key has three effects: a saved cost
estimate no longer matches (`matchesReadQuote`), a partial pass of the older policy is not resumed
(`isCompatibleRead`), and a Security or Quality read does not count a file that the older policy left out as changed
(`loadNewlyEligiblePaths`). So raising `INSPECTABLE_FILE_RULES_VERSION` and `SOURCE_READER_RULES_VERSION` is cheap
and raising `INSPECTION_MAP_VERSION` is not.

**Constraints.**

- CI's `source-reader` job builds the binary and `publish-source-reader` publishes it under the sha256 of the crate's
  files. The Dockerfile pulls that tag. No Dockerfile step may be added.
- The reader child stops itself at 90% of 90 seconds and of 768 MiB. A selection may hold 345 MB.
- The contract's objects are strict. The binary and the TypeScript that reads its result ship in one image.
- An Inspection never fails fast (`packages/pipeline/inspections/AGENTS.md`). A failed dependency lookup is a coverage
  gap, never a failed report.
- Paid evals share one ledger with a $60 limit. A call holds its maximum price against the limit until it settles. A
  checkpoint that records a refused reservation refuses every later run on that ledger (`resumeResults`).

## Goals / Non-Goals

**Goals:**

- One pass over each Rust file yields symbols, imports, calls, package uses and candidates, inside today's limits.
- A Topic without Rust source keeps its read baseline. A Topic with Rust source makes one full read.
- No crate name from a private repository reaches crates.io without independent proof that it is public.
- Every new behavior has an unpaid test. Paid suites confirm the model's work on Rust and nothing else.

**Non-Goals:**

- No type inference, trait resolution or macro expansion. A method call on a value of unknown type is not a call edge.
- No new check name. Rust has no `unsafe` check, because no check of that name exists.
- No read of `.cargo/config.toml` for resolution. A source replacement or an alternate registry is never contacted.
- No advisory database. Replacement evidence comes from crates.io and the crate's repository, as it does for Go.
- No job dispatch table for Rust. Rust registers a handler by its path, which the import and call edges already show.
- No change to `bench/` and `benchmarks/`, which stay excluded for every kind.
- No dependency install, patch or patch verification, and no Inspection of a real repository.

## Decisions

### 1. One Rust walker with bindings, in the Python style

Add `src/rust_syntax.rs` with its submodules. `items`, `item_bindings`, `attributes` and `symbols` read the items of a
file. `scopes` opens and closes the scopes and the blocks, `scoped_names` keeps the names that they bind and finds what
a name means, `names` says what a name can stand for, and `bindings` binds the names of imports, parameters, patterns
and `let` statements. `path_resolution` and `path_uses` resolve a path and list what it uses. `calls`, `expressions`,
`macros`, `value_origins` and `values` read calls and the values passed to them. `operation_rules` and `operations` run
the kind's rules. `query_checks` checks a query's call and `query_text` the rows that its text returns. `file_links`
holds what links a file to the other files of its batch, `batch_links` completes the files once every file is read, and
`manifests` lists what a `Cargo.toml` declares. Two resolver modules sit beside the others:
`import_resolver/cargo_packages.rs` indexes the Cargo packages and `import_resolver/rust_modules.rs` finds a file's
module and its crate root. `read_rust` walks the tree once with `SyntaxWalk`, with no recursion, and fills the same
`FileReading`. Rules live in `rules/performance/rust/operations.yml` and `rules/security/rust/operations.yml`, each a
list of check name, subject and operation names. Quality adds `rules/quality/rust/functionStructure.yml` and a fourth
`rust_structure`.

**One table of names.** A name ends with the block that binds it. All open blocks share one table, and an entry knows
the older entry that it hides. Closing a block takes the time of its own names, and a lookup never walks the open
scopes, so 4,000 closures inside each other cost what their length costs.

**A name has a use.** Rust keeps the values, the modules and the macros of one name apart, so a lookup says which of
them the code needs. After `let settings = settings::load();` the path `settings::save` still starts at the module.
`pub fn uuid() -> String { uuid::Uuid::new_v4().to_string() }` still uses the crate `uuid`. Without this rule Quality
would report that crate as unused.

The walker has fixed limits, so one odd file cannot hold a read: 20,000 tokens for each macro call or attribute,
8,192 bytes for a value that a check reads, 512 nodes for a pattern, 32 segments for a path and 64 names for a path
that leads from file to file. The names of a file give its checks ten times the file's length of text at most, because
every call can name the same long query. Past a limit the walker reads no further into that macro, value, pattern or
path, and the read goes on.

**Why.** The Rust checks need facts that an ast-grep pattern cannot hold. `fs::read_to_string` blocks only if `fs` is
bound to `std::fs` and not to `tokio::fs`. `blockingRequest` needs the enclosing `async fn` and must stop at a closure
passed to `spawn_blocking`. Package uses need the same bindings. Python met the same needs with one walker.

**Alternative.** ast-grep YAML rules as Go has. They read a method name and its syntax position. They would report
`tokio::fs` calls as blocking and could not join a use to a crate, so Tech Stack would need a second pass anyway.

### 2. Grammar, parse and macros

Enable the `tree-sitter-rust` feature of `ast-grep-language` 0.51.4, which the crate already pins. Add
`SyntaxLanguage::Rust` and `rust` to the contract's syntax languages. Rust files go through `parse_file` and its 10
second parse limit. A file that fails to parse or passes the limit is an unread path with its reason and the read goes
on.

tree-sitter leaves a macro's arguments as tokens. The walker treats a macro invocation as an operation named with
its `!` (`sqlx::query!`, `tokio::join!`). It does not parse expressions inside the tokens. It reads five things from
them, so that code written inside a macro is not reported as unused:

- A path that starts with `crate`, `self`, `super`, a bound name or a dependency's code name is an import. If
  arguments or a `!` follow the path, it is a call to the item that it names too. `println!("{}", store::count())`
  imports `store` and calls `count`. The tokens that a macro's body repeats, as in `$( ... )*`, are read like any
  others.
- A name or a path that nothing binds is looked for under the file's glob imports, a name only if arguments follow it
  (decision 5).
- `mod name;` (as in `cfg_if!`) is a module declaration.
- The first string literal of an sqlx query macro is the query's SQL text (decision 6).
- The literal of `include!` is an import edge to that `.rs` file, relative to the including file's folder. An
  `include!` with no literal, an `OUT_DIR` path and `tonic::include_proto!` mark the file as holding build script
  output (decision 11).

Attributes sit before their item as siblings. The walker carries an item's attributes and doc comments into the
item, which gives the symbol's first line, `#[cfg(test)]`, `#[path]`, derives and attribute macros. It reads the
attributes of fields, variants, parameters and statements too.

A path among an attribute's arguments is a use, written as tokens or as text. A text that is one path is a call:
`#[serde(default = "crate::limits::weight")]` calls `weight`. serde's `with = "codec"` calls `serialize` and
`deserialize` of the module `codec`. A longer text only names its paths, as `as = "Vec<codec::Weight>"` does, so those
are imports and no package call sites. The texts of `name`, `target`, `alias`, `rename`, `note`, `reason` and `doc`
are names or notes for people, and a path in them uses nothing.

### 3. Symbols and ranges

| Rust item | Symbol kind | Container |
| --- | --- | --- |
| `fn` at module level | `function` | none |
| `fn` in an `impl` block | `method` | the implementing type |
| `fn` in a `trait` | `method` | the trait |
| `impl Type` and `impl Trait for Type` | `impl` (new) | none |
| `struct`, `union` | `struct` | none |
| `enum` | `enum` | none |
| `trait` | `trait` | none |
| `type` | `type` | none |
| `const`, `static` | `variable` | none |

A range runs from the first doc comment or attribute to the closing line. An `impl` symbol is named for its header:
`Type`, or `Trait for Type`. `readSymbolRanges` matches a report's last name segment as a whole word, so a report that
names the type or the trait finds the block. `exported` is true for any `pub` visibility, `pub(crate)` included,
because each makes the item usable from another file. An `impl` symbol is never exported, which keeps it out of
module summaries and the unused export check.

**Why a new kind.** An `impl` block is not a class, a type or an interface, and it is one of the four ranges that
verification must cover. The contract's enum gains one value. Nothing branches on it.

**Alternative.** Widen a struct's range to cover its `impl` blocks. They can sit in other files and are not one range.

### 4. Import resolution

`Cargo.toml` joins the resolver manifests on both sides (`is_resolver_manifest` and `RESOLVER_MANIFEST_PATTERN`), so
every batch of a split read gets every manifest. The resolver builds a package index from them.

**What the index holds for a package.**

- Its folder and name, and its workspace root: the manifest that `package.workspace` names, else the nearest manifest
  at or above the package with a `[workspace]` table.
- Its edition: `edition` in `[package]`, or in the workspace root's `[workspace.package]` if the package inherits it.
  No edition means 2015, which is Cargo's rule.
- Its library code name: `[lib] name` if set, else the package name with hyphens as underscores.
- Its root files. The library root is `[lib] path` or `src/lib.rs`. The other roots are `src/main.rs`, `src/bin/*.rs`,
  `src/bin/*/main.rs`, `build.rs`, the files directly in `tests/`, `benches/` and `examples/`, a `main.rs` one folder
  below those three, and any `path` that `[[bin]]`, `[[test]]`, `[[bench]]` or `[[example]]` names.
- Its dependency declarations, each resolved (see below).
- What each code name of a dependency stands for: a selected library, a crate, or nothing if two declarations of the
  name disagree. The index finds this once. A search of every declaration for each path in a file took 162 seconds
  for one 200 KB manifest that repeats a crate, and now takes 0.15 seconds.

**A dependency declaration.** The index reads `[dependencies]`, `[dev-dependencies]`, `[build-dependencies]` and the
same tables under `[target.*]`. A declaration with `workspace = true` takes its `package`, `path`, `git`, `registry`
and `version` from the workspace root's `[workspace.dependencies]` entry of the same key, and a `path` there is
relative to the workspace root. The resolved declaration has:

- A package name: `package` if set, else the key.
- A source: a path, a git address, a named registry, or crates.io.
- A code name, the name that the crate's code uses. For a declaration renamed with `package` it is the key. For a
  path dependency inside the selection it is that package's library code name. For any other it is the key. Hyphens
  read as underscores in each case.

A `workspace = true` declaration is unresolved if no selected workspace root declares its key. Its code name then
stands for no crate: a path that starts with the name joins nothing, and Tech Stack gives the crate the gap
"Couldn’t read this inherited dependency from the workspace root."

**A file's crate root.** `crate::` and the 2015 rules below depend on it. A root file is its own crate root. Any other
file takes the roots of the nearest folder, at or above its own, that directly holds a root file of its package:

- If that folder holds the library root, the library root is the file's crate root. So a module that `src/lib.rs`
  and `src/main.rs` both declare belongs to the library, and `src/main.rs` reaches the library by its code name.
- If it holds exactly one root, that root is the crate root. `src/bin/tool/helpers.rs` belongs to
  `src/bin/tool/main.rs`.
- If it holds several roots and no library root, as `tests/` and `src/bin/` can, every one of them may compile the
  file. A path to a module resolves from that folder, which gives the same file for each root. A path to an item of
  the root itself resolves to nothing.

A file that no manifest owns takes the `lib.rs`, else the `main.rs`, of the nearest folder at or above it that holds
either as its crate root, and reads by the 2018 rules. No declaration covers the file, so a crate path in it resolves
to nothing.

**Module files.** `mod name;` in a crate root or a `mod.rs` is `name.rs` or `name/mod.rs` beside that file. In any
other file it is one folder down: `mod bar;` in `src/foo.rs` is `src/foo/bar.rs` or `src/foo/bar/mod.rs`. An inline
module adds its name to the folder, so `mod a { mod b; }` in `src/lib.rs` is `src/a/b.rs`. A raw name loses its `r#`
in the path, so `mod r#type;` is `type.rs`. A `#[path]` replaces the convention, relative to the declaring file's
folder or to the inline module's folder. A `path` inside `cfg_attr` adds a file for its condition.

**A path's first segment** resolves in this order:

1. `crate` is the file's crate root. `self` and `super` are the file's own module and its parent, and an inline
   module counts as a level.
2. In a 2015 package, a `use` path and a path with a leading `::` start at the crate root. The segment is a module
   file of the crate root, else a crate, else an item of the crate root file. So a root module wins over a dependency
   of the same name, which is what rustc does. In a 2018 or later package a leading `::` names a crate: the package's
   own library, a dependency or a standard crate.
3. A name that a `mod`, a `use`, an `extern crate`, a type of the file or a generic parameter binds in an open block.
   A variable, a function, a constant and a macro start no path. `extern crate self as name` gives the crate root
   another name in the file that declares it.
4. The package's own library code name. It resolves to the library root. This is how `src/main.rs`, `src/bin`,
   `tests/`, `benches/` and `examples/` reach `src/lib.rs`. A macro of the library can write the name for its callers,
   so the name resolves inside the library too, unless a declared crate has the same name.
5. A dependency's code name. A path dependency inside the selection resolves to that package's library root. Any
   other dependency is a package.
6. `std`, `core`, `alloc`, `proc_macro`, `test`, `Self`, the primitive types and the standard prelude, which resolve
   to nothing and are not listed.
7. Anything else resolves to nothing. A `use`, `mod` or `extern crate` that resolves to nothing is listed as
   unresolved. A path in an expression, a type or a macro's tokens is not listed, because a macro or a glob import
   can declare the name it starts with. A path of two or more names whose first name is written as a crate or a
   module, in lower case or with a leading underscore, marks the file as holding an unknown package use (decision
   11). A first name written as a type marks nothing, because a glob import or a macro can declare a type.

Later segments resolve by the module file convention to the deepest module file that the selection holds. The item is
the first remaining segment that is written as a type, else the last segment. Resolution reads paths and manifests
only, never another file's text, so it gives the same edges in a split batch.

**A module that the paths alone do not show.** A remaining segment before the item is a module that the reached file
declares inline, loads through a `#[path]` or exports again, as `orders` is in `services::orders::run` after
`pub use crate::shop::orders;`. Once every file of the batch is read, `batch_links.rs` follows each such module to its
own file through the `mod` and `use` names and the glob imports of the files on the way. The module's file becomes an
import, and the calls of the path take the file. A module with a `#[path]` for each platform can be in several files.
Each of them is an import, and the calls name the first. The pass follows at most 64 names for a path and looks for a
name in at most 32 files. It keeps no more than 32 files of the glob imports of one file, so a facade that imports
thousands of modules slows no lookup.

**Known limits.** The pass follows no file of another batch of a split read. A name that a crate root gives to
another crate, as in `extern crate kettle as pot;`, is seen in that file alone. In the first case a path keeps its
import of the file that it reached. In the second its file is marked as holding an unknown package use (decision 11).

### 5. Calls and re-exports

The walker lists a call if its path resolves to a selected file through a binding: `store::fetch_parcel(id)`,
`fetch_parcel(id)` after a `use`, and `Parcel::load(id)` where `Parcel` is imported. A file keeps at most 200 calls,
the existing limit.

**A call names the item it imports**, as decision 4 finds it, and the file that the path resolved to. `Parcel::new()`
through a facade is a call to `Parcel`, never to `new`. The walk through re-exports matches a call's name against the
names that files export. With `new` it would stop at the first files that export any `new`, give up past eight of
them, or find the facade's own `new` and drop the call.

A `pub use` or `pub mod` in a facade file is an import edge of the facade. A caller that writes
`use store::fetch_parcel` resolves to `store/src/lib.rs`, which declares no `fetch_parcel`. That is exactly the
existing definition of a call through re-exports (`isCallThroughReexports`). The stored walk in
`inspectionReadNeighbors.ts` then follows the facade's imports to the file that exports the name. Nothing new is
stored: `toStoredInspectionMap` keeps the same compact calls for Rust as for every language.

**Glob imports keep their calls.** `use store::*` is an import edge, and a bare call under it is listed against each
glob's file: `fetch_parcel(id)` and `Parcel::new()` each give one call for each glob in scope. A name is not listed
if the file declares it, a `use` imports it or the standard prelude holds it (`Ok`, `Some`, `Vec`, `drop`). A glob
of the file's own scope (`use super::*` in an inline module) resolves in that scope and lists nothing extra. The
calls under a glob are listed once for each name and file. `toStoredInspectionMap` drops a name that no file
exports, so a guess that names nothing costs the baseline nothing. A prelude module two facades deep works through
the same walk: the call names the prelude file and the walk follows its imports level by level.

**A renamed re-export.** `pub use parcels::fetch_parcel as fetch;` gives the facade's callers a name that no file
declares. Each file reading keeps the names that lead to other files or to another name of the file, and once every file
of the batch is read, a call that names a renamed re-export of its file takes the original name and keeps the facade's
path. One file can give an item two new names, and a module on the way can have a new name too. The pass follows at most
64 names for a call. A facade in another batch of a split read is the known limit: the call keeps the new name, and the
facade is still the caller's import. An edit to the original file still selects a caller behind one facade, because the
plan also reads the callers of its callers. Only a caller behind two or more facades is missed, until the next full
read.

**Why no facade table.** Any Rust file can be a facade, so facades cannot all lead every batch the way `__init__.py`
files do. The existing walk over two maps needs no file text and already has its limits (1,000 files a call,
2,000,000 imports a map, 8 callee files).

### 6. Checks

Each operation applies only if its path or receiver resolves through a binding to a crate that the rule's code names.
A query on a value of unknown type also applies if the file names the crate and one of two things holds:

- the call passes a connection and nothing else, as diesel's `load` and sea-orm's `all` do
- the call runs on the connection itself, as in `client.query("…", &[])`. The receiver is one name or one field. Only
  the rules marked `isCalledOnConnection` accept it.

A pooled connection has no type that the file shows, so the last word of its name decides. `db`, `conn`, `pool` and
`tx` name a connection, and so does `client` or `session` as a receiver. `&state.db_pool` and `pool.get().await?` are
connections, and the `client_id` in `seen.insert(client_id)` is none.

A value of another crate that the package declares is never a query of the rule's crate. The table gives the start of
each list. The rule files under `crates/source-reader/rules/` hold each list in full:

| Check, subject | Rust operations |
| --- | --- |
| `loopQuery`, databaseQueries | An sqlx `fetch`, `fetch_all`, `fetch_one`, `fetch_optional` or `execute`, a diesel `load`, `get_result`, `get_results`, `first` or `execute`, or a sea-orm `one`, `all`, `count`, `exec`, `insert`, `update`, `save` or `delete`, inside a `for`, `while` or `loop` body or an iterator closure. A query on a connection of `tokio-postgres`, `postgres`, `deadpool-postgres`, `mysql`, `mysql_async`, `scylla` or `rusqlite`, or on a `mongodb` collection, counts too. A page read in a `while` loop is not a per-item query. A `rusqlite` statement or transaction in a loop does not count, because SQLite writes many rows that way. |
| `unboundedRead`, databaseQueries | sqlx `fetch_all` on a `SELECT` whose text has no `LIMIT`, a diesel `load` or `get_results` chain with no `limit`, a sea-orm `all` chain with no `limit` or `paginate`, or a driver's `query`, `query_map` or `exec` with such a `SELECT`. The SQL text is the string literal passed to `query`, `query_as` or `query_scalar`, or the first string literal inside `query!`, `query_as!` or `query_scalar!`, which is sqlx's most common form. For a driver it is the first argument, or the text that the statement was prepared from. A comment before the query changes nothing. |
| `unboundedRead`, concurrencyAndJobs | `join_all`, `try_join_all`, `FuturesUnordered`, or `tokio::spawn` and `JoinSet::spawn` in a loop, over input with no proven bound and no `buffer_unordered`, `buffered`, `chunks` or permit of a `Semaphore`. |
| `blockingRequest`, hotPathIo | `std::fs` and `std::fs::File` calls, `reqwest::blocking` and `ureq` calls and `std::thread::sleep` inside an `async fn` or `async` block. A closure passed to `spawn_blocking`, `block_in_place` or `std::thread::spawn` is not async code, and neither is a sync `fn` nested in an async one. |
| `modelCall`, aiCalls | Calls on a client bound to `async-openai`, an Anthropic client crate, `genai`, `rig-core`, `ollama-rs` or `aws-sdk-bedrockruntime`. An HTTP `post` whose URL literal holds a provider path: Python's list and `/v1/completions`. |
| `workerQueue`, capacityAndDeploys | Worker and job registrations of `apalis`, `sidekiq`, `fang`, `faktory`, `celery`, `temporal-sdk` and `tokio-cron-scheduler`, and `lapin` and `rdkafka` consumers. |
| `shellCommand`, injection | `std::process::Command` or `tokio::process::Command` whose program is not a literal, or a shell with `-c` and a command that is not a literal. |
| `dynamicCode`, injection | A changing operand to `rhai` `eval` or `run`, `mlua` `load`, `pyo3` `run` or `eval`, `rquickjs` `eval`, `deno_core` `execute_script`, or `libloading` `Library::new`. |
| `rawQuery`, injection | SQL text that takes a changing value through `format!`, `write!`, `+`, `+=`, `push_str`, `insert_str` or `replace` and is passed to `sqlx::query`, `query_as`, `query_scalar` or `raw_sql`, `diesel::sql_query`, sea-orm `Statement::from_string`, or to a query on a connection of sqlx, diesel, sea-orm or one of the drivers above. A changing value passed to `QueryBuilder::push` counts too. The `query!` macros take literals and never match. |
| `rawHtml`, injection | A changing value in axum's `Html`, maud's `PreEscaped` or rocket's `RawHtml`. |
| `fileSystemPath`, inputHandling | `std::fs` and `tokio::fs` functions, `File::open`, `File::create` and `OpenOptions::open` with a path that is not a literal. |
| `requestUrl`, inputHandling | `reqwest`, `ureq`, `surf` and `hyper` requests with a URL that is not a literal. |
| `functionStructure`, structure | A `fn` or closure over 80 lines, or an `if`, `for`, `while`, `loop` or `match` at nesting 4. An `else if` chain does not nest. |

`dynamicCode` has no direct Rust form, because Rust has no `eval`. Embedded script engines and dynamic library loading
are the Rust sinks of the same class, so the check keeps its name. The `release` check reads text and needs no Rust
rule.

**Secrets in code.** The secrets scanner in `secretValues.ts` reads text too, but it missed every credential in a Rust
constant, because Rust needs a type between the name and the value: `const API_KEY: &str = "…"`. The scanner decides
the leads, what a Security or Performance model can read, and whether the verifier accepts a `hardcodedSecret`
finding. So such a credential could not be reported, and a model could read it. TypeScript, Python and Go
declarations with a type had the same gap. The scanner now reads:

- a type that names a string or bytes between the name and the value, or Python's `Final`
- a value inside `String::from(…)`, `Some(…)` or a type for secrets such as `SecretString::new(…)`, a byte string with
  or without a `*` before it, and a raw string up to the quote with its hashes
- a fallback in `unwrap_or` or `unwrap_or_else`, as it already read one after `??` or `||`, and Go's `:=`
- a value under a name in brackets, as in Python's `app.config["SECRET_KEY"] = "…"`
- a setting inside a longer literal, as in `config = "host=db password='…'"` and in a string of JSON, whatever the outer
  name is. The value keeps its backslashes, because a view hides only the text that the file holds

A connection string's `{password}` or `#{password}` is a placeholder that code fills in, so it is no credential, and
neither is a setting's `{password}`, a text with Ruby's `#{…}` in it or a shell script's `$DB_PASSWORD`. A raw string
that reads as a Windows path or a regular expression is none, and that leaves out every raw string with a backslash that
local Python and Rust packages give to a name such as `key`. A value that repeats its name, as an enum's does, is none.
Neither is a message, as in `errors["password"] = "Password is required"`: a sentence that names a password, a key, a
token, a secret or a credential. A title such as `Enter Password` is one too. Any other sentence counts, because a
passphrase and an authorization header such as `Basic dXNl…` start like one. So does a header such as `Token f944…`,
because its long word holds a digit or mixes capitals and small letters.

The word `password` as a value is no credential either. `PASSWORD_FIELD: &str = "password"` names a form field. A
Security or Performance view hides each value in every file, so that constant would hide every `password` in the code,
and the verifier would refuse a finding in `verify_password`.

In about 187,000 files of this repository and of public packages, the new forms add 52 matches. 20 are names in brackets
in compiled code, which a selection leaves out. Most of the others are constants with a name like `KEY`, settings inside
a longer literal and the test texts of a YAML parser. The new exceptions drop 240 matches there, and none was a
credential. Most were messages such as `Invalid password`, the word `password` or a React `key={…}`. The search takes
about 0.8 s more at the size limit.

`INSPECTION_SCANNER_VERSIONS` goes up for `secrets`, and for `cleanup` and `structure`, whose rules section 11
changes. Every kind's policy key changes with this release anyway, so these versions cause no second refresh.

A candidate sits on the operation's own line, so a query that a loop runs is reported at the query and not at the
loop. One check reports one candidate for a subject and a line.

**Rows of a query.** `unboundedRead` reads the SQL text from the innermost subquery out and replaces each one with a
word that says whether its rows are limited. A limited subquery limits the query around it only in the place of a table:
after `FROM`, after a `JOIN` that is no left or cross join, or by the name that `WITH` gives it. So
`WHERE user_id = (SELECT … LIMIT 1)` still returns every order of that user, and a page in a `WITH` clause limits the
query that reads it. A join with ten orders can return many items for each, but it no longer reads the whole table. Each
query of a union has to be limited, unless a limit follows the union. `count(*)` returns one row, unless `GROUP BY` or
`OVER` makes it many. A write after a `WITH` clause reads no rows. Quoted values and comments are no part of the query,
and a name in quotes such as `"limit"` is no keyword. A text with an open bracket is the start of a query that code
completes, so it gives no lead. The check of queries in loops accepts a `LIMIT` anywhere, because a worker claims one
job a turn with `UPDATE … WHERE id = (SELECT … LIMIT 1)`.

**Constant and changed values.** A value is constant if the source fixes it: a literal, a name in capitals, or a list, a
choice or a conversion of constants. So `if cfg!(windows) { "cmd" } else { "sh" }`, `Path::new(ROOT).join("app.toml")`
and `format!("SELECT {COLUMNS} FROM users")` give no lead. The value behind a lock is not constant, and neither is the
value of a `let mut`, because code changes it later. `let mut path = PathBuf::from("/data"); path.push(name);` gives a
lead for the read that follows. So does a path to which code adds only constants, because the reader does not follow
each change.

It does follow the changes to a query. A text counts as built only if a statement adds a changing value to it. A text or
a `QueryBuilder` that grows says nothing about its rows, because its `LIMIT` can come later. `query = query.limit(10)`
limits the query until the name takes a new one. A change to a field, or through a `&mut` reference with a name of its
own, is not followed.

The walker also adds signal lines as Python's does: the line of every query that resolves to a database crate to
`queries`, whether or not a check holds for it, a registration's line to `jobs`, and route attributes and router
`route` calls to `routes`. The line signals of `map_signals.rs` read a Rust file with patterns of its own:
`rustRoute`, `rustJob` and `rustQueryCall`. The general patterns took `row.get("id")`, `headers.get("user-agent")`
and an HTTP client's request for routes. They missed actix's `resource` and `scope`, axum's `nest`, rocket's `mount`,
poem's `at`, warp's `path` and a gRPC service. A blocking call is a lead only on a path that starts at a route, so
both mistakes change what Performance reports.

The general line rules once gave Rust leads by a name alone, such as `repository.query(id)` in a loop,
`requests.get(…)` or `model.generate(…)`. They stop for Rust, as they did for Python: an operation has to resolve to
a crate of its rule. No language checks a Redis command in a loop, so Rust does not either.

**What surrounds the reader.** The files that a subject reads, the report card and the verifier each knew Rust by
the words of other languages. A file with a tokio lock, `buffer_unordered`, an async-openai client, a graceful
shutdown, `ring` or `CorsLayer` was in no subject's scope, so no session read it and the report card could call the
subject empty. These rules change:

- `rustOperationPatternsBySubject` in `inspectionScopes.ts` adds the names that only Rust gives an operation, for
  `.rs` files alone. No other language's scope gains a file, so `INSPECTION_SCOPE_VERSION` stays 1. A Topic with Rust
  makes its one full read after the release in any case.
- Frontend rendering and bundle had the opposite fault and read Rust files that draw nothing. Its path rule takes a
  folder named `web`, `client` or `view`, and its words include `lazy`, `document` and `window`. So a Rust backend with
  a `web` module or one `Lazy::new` got a grade for a frontend that it does not have. A Rust file now counts only if it
  names a crate of `rustScreenLibraryPattern`, or if it imports such a file or such a file imports it. These crates draw
  a page or a screen or call the browser, for example Leptos, Yew, Dioxus, `web_sys`, Maud, egui, Iced, Slint and GTK.
  Tauri is not one of them, because its Rust side draws nothing and its pages count by their own endings. The macros
  that hold their markup, `view!`, `html!`, `rsx!` and `slint!`, count as well, because a component file often names no
  crate and has only `use super::*`.
- A manifest, a settings file, a schema, a SQL file or a shell script draws nothing either, in any language. In a folder
  such as `crates/web` each of them alone brought the same grade. They now count only beside frontend code or a
  bundler's configuration, so a selection that has a frontend keeps every file it had.
- A `.rs` file named after a model or worker control, such as `retry.rs` or `worker.rs`, is a control file, as it is
  in the other languages.
- A subject with a static candidate is never empty, in any language. The reader can follow a renamed library to a
  provider that no word of the file names.
- A finding that focuses on a bare `fn` declaration is refused, as in the other languages. A module-level citation
  has to share more than Rust's own words, such as `use` and `pub`, with its explanation.
- A cited line registers a worker if the reader has a `workerQueue` candidate there, in any language. The line
  pattern knew only the worker libraries of TypeScript, Python and Go.

The rule files change the rules digest. `RULES_VERSION` and `SOURCE_READER_RULES_VERSION` go to 3 and `RULES_DIGEST`
is pinned again.

### 7. Test code and the selection policy

Path rules, in `inspectionFileRules.ts` and `inspectableFiles.ts`:

- An `isRustTest` rule joins `isPythonTest` at its two call sites. It matches a `.rs` file under a `benches` folder
  and a `.rs` file named `tests.rs`, `*_test.rs` or `*_tests.rs`. `test.rs` is not a test name:
  `src/commands/test.rs` is production code.
- `benches` does not join `TEST_FOLDER_NAMES`. A rule for every language would move files out of the Performance and
  Tech Stack selections of Topics with no Rust. `changedPaths` counts a file that leaves the selection as removed
  bytes, so that could push such a Topic into a full read.
- `INSPECTABLE_FILE_RULES_VERSION` goes up by one for all four kinds, because the test rule orders every kind's
  selection under the size limit.

The per-kind rules then hold for Rust: Performance and Tech Stack skip test code, Quality reads it, and Security
reads it for secrets only.

Test code inside a production file, in the reader, which knows the request's kind:

- The walker lists the declarations of a `#[cfg(test)]` item in every kind, so a report that names a test function
  still verifies against its lines.
- Only Quality takes candidates, package uses, imports and calls from inside the item. The other kinds take none,
  which is how they treat a test file. The secrets scanner reads text and is not affected.
- A test item is one with `#[cfg(test)]` or `#[cfg(all(test, ...))]`, or a function whose attribute path ends in
  `test` or `bench`. `#[cfg(any(test, ...))]` is production code. An inner `#![cfg(test)]` at the top of a file makes
  the whole file test code.
- `#[cfg(test)] mod helpers;` makes `helpers.rs` test code whatever its name. Once every file of the batch is read,
  the reader drops that file's candidates, package uses, imports, calls and signal lines for the kinds that skip
  tests, and does the same for the modules that file declares. Its declarations stay. A file that production code
  declares too stays production code.

**Alternative.** Report test ranges in the map and let the pipeline filter. That adds a stored map field for a rule
the reader can apply itself.

**Known limit.** In a split read, a file behind `#[cfg(test)] mod helpers;` that lands in another batch than its
declaring file is read as production code.

**Git attributes.** `readInspectionTree.ts` now holds the Linguist attribute rules that `inspectionFileRules.ts` held,
with two fixes. A read checks paths against rules 4,000,000 times at most, which takes about half a second. Once the
limit was spent, every file under the rules was left out: 21 rules at the root of a tree with 200,000 files left
nothing to read. Now each file whose rules were all checked stays, and the read names each other file as omitted.

A pattern now matches the files that it matches in Git. Bun's glob reads `src/{a,b}.ts` as two files, while Git reads
the braces as part of one name. Bun's glob also turns a quoted `"!src/a.ts"` into every other file, while Git ignores a
negative pattern.

### 8. One list of syntax languages in the read evidence

`InspectionReadEvidence.hasPythonSyntax` becomes `syntaxLanguages: string[]`.

- **Write.** A read whose policy key is the current one records the contract's current syntax languages, whether or
  not the snapshot holds a file of each. A read staged under an older policy key records the base list (TypeScript,
  TSX, JavaScript and Go), which is what every reader of map version 2 parsed.
- **Read.** Evidence without the list reads as the base list, plus Python if `hasPythonSyntax` is true.
- **Decide.** `needsPythonBaseline` becomes `needsSyntaxBaseline(evidence, paths)`. A small table holds the path
  pattern of each language that gained syntax support after map version 2: `python` with `.py` and `rust` with `.rs`.
  The baseline is unusable if a selected path matches a language that the evidence's list lacks.

The two call sites keep their shape (`planInspectionRead` and `unchangedInspectionEvidence`). The next language adds
one row and one contract value.

**Why capability and not the languages found.** If the list held only the languages present in a snapshot, the first
Rust file added to a TypeScript repository would look like a line-read baseline and force a full read. A new file is
a changed file and an incremental read handles it.

**Why the base list for an older policy.** It matches what the Python marker does today. A pass that straddles a
deploy on a Python or Rust selection costs one extra full read, which is always correct.

### 9. Resumed passes

`hasPinnedReadLostBaseline` reads `isBaselineUnusable`, which comes from the check in decision 8. So both rules that
Python settled apply to Rust with no new mechanism:

- An older incremental pass that resumes before its selection was pinned binds a full read with reason `baseline`,
  writes the `full-replan` step and continues.
- A pass with a pinned selection finishes that selection, records the baseline gap, stores no read evidence and
  publishes.

This change adds the Rust cases to `inspectionReadBinding`'s tests.

### 10. Tech Stack for Cargo

**Ecosystem.** `packageEcosystems` gains `cargo`, with manifest `Cargo.toml` and page prefix
`https://crates.io/crates/`. The name follows npm: the package manager that owns the manifest. Every ecosystem switch
gains its Cargo branch: `packageChangeCandidates.ts`, `packageReleaseSupport.ts`, `packageCoverage.ts`,
`packageReleaseNotes.ts`, `packageCallSites.ts`, `packageManifestPaths.ts`, `verifyPackageChanges.ts` and
`packageChangeFinder.ts`.

**Manifests.** The reader parses `Cargo.toml` with the `toml` crate it already uses and returns a `cargo` manifest:
path, package name, the path of its workspace root's manifest, its `rust-version`, the crates that a `[patch]` or
`[replace]` table redirects, and a row for each direct dependency. A row has the key, the package name, the code
name, the source kind, the requirement, the group, the line, the line of the workspace root's entry for an inherited
dependency, and whether the declaration is optional or names features. Groups are `dependencies`,
`dev-dependencies` and `build-dependencies`, with target tables folded into their group. Each row is the resolved
declaration of decision 4, so an inherited one (`workspace = true`) already has the package name, source and
requirement that the workspace root's `[workspace.dependencies]` gives it. The reader does the join of uses to
declarations, so it must resolve the inheritance itself: without it a key renamed in the workspace root would join
to the public crate that has the key's name.

The pipeline reads every Cargo declaration from these rows and parses no `Cargo.toml` of the selection a second time.
It parses only `Cargo.lock` and the toolchain files. A `Cargo.toml` that does not parse gives no manifest, and Tech
Stack reports "Couldn’t parse the package manifest." for the file. Every batch of a split read lists every manifest,
because `Cargo.toml` is a resolver manifest (decision 4).

**TOML that would hold the worker.** `Bun.TOML.parse` compares each key with the earlier keys of its table. A file of
2,000,000 characters with every key in one table takes over 40 seconds, and a parse is one synchronous call. The worker
sends no heartbeat meanwhile, and Temporal restarts an activity after two minutes without one. `parseRepositoryToml.ts`
is now the one way to parse a repository's TOML. It counts the comparisons that the parse would make, a long key more
than once, and refuses a text that needs more than 50 for each of its characters. The slowest file of 2,000,000
characters that it accepts takes half a second.

The limit follows the length of a text because a real lock grows by tables and not by keys in one table. The 55
`pyproject.toml`, 151 `Cargo.lock`, 2 `poetry.lock` and 1 `uv.lock` files on the development machine need at most 0.4
comparisons for each character, and 268 published `Cargo.toml` files need at most 3.9. Cargo's first lock format, which
kept every checksum in one table, needs 6.8 at 3,000 packages. The function reads `Cargo.lock`, the toolchain files, a
crate's manifest at a release tag, `uv.lock`, `poetry.lock`, `pyproject.toml` and `Pipfile`. It replaces two earlier
limits, 10,000 characters for a toolchain file and 100,000 for a manifest at a tag. A refused file leaves the gap of a
file that does not parse.

**Alternative.** A child process with a time limit for each file would end a slow parse too. It costs a process for each
file, and the count refuses the file before the parse starts.

**Installed versions.** `Cargo.lock`, `rust-toolchain.toml` and `rust-toolchain` join `METADATA_FILE_NAMES` under
`Cargo.toml`, so each is read beside a selected `Cargo.toml` or at the repository root, under 2,000,000 bytes, like
an npm lockfile. A picked member's lock sits beside the workspace root manifest, which the member inherits (decision
12). The package's own
`[[package]]` entry lists its dependencies as `name`, `name version` or `name version (source)`. That entry can list
two versions of one crate, for example 0.8 for a normal dependency and 0.7 for a development one. Each declaration
takes the one listed version that satisfies its own requirement. If none or several do, the crate gets a coverage
gap and no version is guessed. A dependency is a crates.io package only if its lock entry's `source` is the
crates.io index. With no lock, only an exact requirement (`=1.2.3`) gives an installed version. Any other case is a
coverage gap for that crate.

The files are the repository's own text, so their size sets no cost. `cargoLock.ts` parses and indexes a lock once
for the packages that share it, and each declaration reads only its own crate's entries. An entry that lists more
than 16 versions of one crate resolves none of that crate, because Cargo lists one version for each requirement. A
toolchain file is parsed once too, and a refused one names no version. A dependency key can be any text in quotes. A
key that is no crate name stays out of the Fix Prompt, which then names the crate itself.

A row carries the lock's `checksum` of its version, for the private repository rule below. If the declarations of
one crate in one package resolve to more than one version, the crate has a row for each version and the gap "This
package uses more than one version of this crate, so its call sites couldn’t be matched to one version." No row of the
crate takes a call site, because no call site can show which version it uses. So no row can recommend an adoption or
a replacement, and a review of a yanked release still cites the declaration.

**Never looked up.** A `path` dependency is local code, as a Go local replace is, and gets no gap. A `git`
dependency, a dependency with `registry = "..."`, a lock entry from another source and a crate that `[patch]` or
`[replace]` redirects each get a coverage gap that says why, with no address. So do an inherited dependency that no
selected workspace root declares and a name that crates.io's name rule refuses.

**crates.io client.** `rustRegistry.ts` reads `https://crates.io/api/v1/crates/<name>` through
`readRegistryDocument`, so it retries through `retryOperation` and `runWithRetries` as the npm client does. It
validates the name against crates.io's own name rule first. crates.io's data access policy asks two things of an API
client: "A maximum of 1 request per second" and "A `user-agent` header that identifies your application", with a way
to make contact. The client sends `CarlNotes (https://carlnotes.com)`, no person's name or address and no
credential. The client reads at most 8,000,000 bytes, and a larger response is that crate's gap. It revalidates an
ETag cache of 32 crates and parses with zod: `repository` from the crate, and `num`, `yanked`, `yank_message`,
`created_at`, `rust_version` and `checksum` from each version. A 404 is a "not listed" gap with no retry.

**The pace of crates.io requests.** `temporal-inspections` runs one to four replicas, and each can look crates up at the
same time. One Redis slot keeps the pace for all of them. A request takes the slot for one second, a retry included, as
a call to Resend takes a slot of its own. Both wait through `waitForRateLimitSlot.ts`, but a call to Resend goes out
without the slot after 10 seconds, and a crates.io request waits as long as it takes. Its wait is no part of the 60
seconds that one lookup has for its retries, so a wait fails no lookup. The activity sends its heartbeat from a timer
while a request waits. If Redis cannot be reached, a timer in each process gives the turns, and that process's next
request waits a full second after a read ends. Each request asks for the slot after it waited for the timer, so the
processes share one pace again as soon as Redis is back.

crates.io returns `serde_json` to a request for `serde-json`, and to Cargo those are two names. A response that names
another crate than the request did is a "not listed" gap. No redirect is followed, here and in the npm, Go and Python
clients, because a registry's redirect could send a package name to another host. A redirect is that package's gap.

The newest stable release is the highest version that is not yanked and was published by the Inspection's time. The
client does not read crates.io's own `max_stable_version`, which can name a release from after that time. A version
text that is not a crate version is left out, because a version reaches the command of a Fix Prompt. So is a release
whose `rust_version` is not one to three numbers, because the prompt states that requirement. A version with build
metadata, as `0.4.72+curl-8.6.0` has, is never the newest stable release.

**Alternative.** The sparse index (`index.crates.io`) has no rate limit, and the policy offers it first for reading a
few crates. Each of its lines holds the version, checksum, yanked flag and publish time. It holds no repository url,
so every candidate would need the API as well. One response format is less code and one request a crate is enough.
Move the version read to the index if lookups come to dominate a pass.

**Release evidence.** `createUpstreamEvidenceReader` reads the repository that crates.io names: GitHub releases,
`CHANGELOG.md`, archived state and maintenance date. Crate release naming accepts `<crate>-v<version>`,
`<crate>-<version>`, `<crate>/v<version>` and `<crate>@<version>`. A bare `v<version>` counts only if a manifest at
that tag names the crate and that version: the root `Cargo.toml`, or for a virtual workspace the manifest in the
member folder named for the crate. The reader checks at most 12 bare tags for a crate. A version published after the
Inspection's time is ignored.

A manifest at a tag takes one GitHub request. The crates of one repository share its root manifests, and a manifest
that would hold the worker counts as a failed read. If GitHub refuses the read of a repository itself for the request
rate past the read's own retries, no other repository of the same ecosystem is read for 60 seconds, and each package
of a repository that waits has the gap "Couldn’t read the upstream GitHub repository." Without the pause a workspace
of 300 crates would wait out the same rate limit 300 times. Every ecosystem's reader has the pause and keeps its own.

A yanked version is treated as a retracted one. Its yank message is the author's own text and is never shown. Only a
`https://crates.io/crates/<name>` link in the message is read, as the crate that replaces the yanked one. The
replacement is then looked up like any crate.

A release note's clause names an API as code writes it. The crate's own code name is dropped from the front of a
path, as the reader drops it from a call site's API, and `Kettle::boil` reads as one name. So a clause about
`kettle::Kettle::boil` matches the call site `Kettle::boil`. If no call site has the clause's whole path, a clause
that names two to four names matches a call site whose longer path ends with them, as `Valve::open` does for
`valves::Valve::open`. One name alone never matches the end of a path, because it can belong to any type.

**Rust version rule.** The project's Rust version is a numeric `channel` in `rust-toolchain` or `rust-toolchain.toml`,
or the package's `rust-version`, inherited from `[workspace.package]` if set there. rustup reads `rust-toolchain`
first if a folder holds both files, so Tech Stack does too. If a package declares a channel and a `rust-version`, the
lower one is used, because the package promises to build on it. A release whose `rust_version` is higher is not
recommended. If the project names no version, `rust_version` excludes nothing and the Fix Prompt states the release's
requirement and that the package names no Rust version. A Rust version is padded to three parts before `Bun.semver`
compares it: `Bun.semver.order("1.85", "1.85.0")` returns 1, which would refuse a project on 1.85.0 a release that
needs 1.85. A Cargo requirement with no operator is read as a caret requirement.

**Joining uses to dependencies.** The reader emits a package use for a call, a method on a value built from the
crate, a macro, a derive or an attribute macro whose path resolves to a dependency. A method joins only if its
receiver is one name that the file binds to a value built from the crate. A field, a call or a longer chain as the
receiver joins nothing, because the walker has no types. The join happens in the reader through the resolved
declarations of the file's own package (decision 4):

- A dependency with `package = "real"` is used in code by its key. The manifest states both names.
- A path dependency inside the selection is used by its own library code name.
- Any other dependency is used by its key with hyphens as underscores. That is Cargo's rule and one name maps to one
  name.
- Two declarations with one code name join if they resolve to the same package and source, as a crate listed in
  both `[dependencies]` and `[dev-dependencies]` or once for each target does. They refuse the join only if they
  name different packages or sources. Two versions of one package under one code name still join in the reader,
  which knows no version. The pipeline then keeps the call sites off both rows (Installed versions, above).
- A crate that sets its own library name (`md-5` is used as `md5`) never matches its key, so it does not join.
  crates.io does not publish that name, so nothing verified could map it, and a look-alike match is forbidden. Its
  `use` is listed as unresolved.

A recommendation needs a verified declaration and at least one verified use, as Python's does. An action whose
declaration or call site fails verification is left out, and its crate has the gap "Couldn’t verify the Rust
declaration or call site."

**The gap for a crate with its own library name.** No rule can say which crate stands behind `md5`, so the gap goes
to each crate that could. A crate gets the gap if all four hold:

- The package's read code names something that the read could not account for: an import that resolved to nothing
  or an unknown package use (decision 11).
- A `[dependencies]` or `[build-dependencies]` table declares the crate. Tech Stack reads the build script and no
  test code, so a crate that only a development table declares has no use to miss.
- One of its declarations resolved to a version. A crate with no version has its own gap already.
- No file of the package names any code name of the crate.

A package whose every name resolves gives the gap to no crate, so an unused crate is not mistaken for a renamed one.
`rustPackageFacts.ts` reads these facts from the map and the manifests once, for Tech Stack and for Quality's map
checks.

**Private repositories.** npm's lock records the url that each archive came from, and that url is npm's proof. Cargo's
lock records only the registry's identity, and a replaced source keeps that identity: a company mirror that also
serves internal crates writes them into the lock as crates.io packages. So the lock is the repository's own word and
not proof. For a private repository the client asks crates.io about a crate only if this process already holds a
public record of it: a version that crates.io returned during a public repository's read, with the same name,
version and checksum as the lock entry. The record is bounded like PyPI's (64 names). Without it the crate gets
"Carl skipped the crates.io lookup because he couldn’t confirm this crate version was public." and no request is
made, not even one to establish that the crate is public. A replacement crate that a yank message names has no lock
entry to compare, so a private repository asks about it only if the record already holds its name. Without that it
gets "Carl skipped the crates.io lookup because he couldn’t confirm this replacement crate was public." and the
review of the installed release stays.

**Registry and git addresses.** Tech Stack never sends a private registry's address or a credential anywhere.
`maskRegistryText` masks only a url that holds `@`, `?` or `#`, so extending it as it is would send a plain private
registry address to the model. A new shared helper, `maskDependencyAddresses`, takes a text and the ecosystem's
public hosts and masks every other address in it. An address is a url of any scheme, with Cargo's `registry+`,
`sparse+` and `git+` prefixes, or an `ssh` style `user@host:path`.

- It applies to `Cargo.toml`, `Cargo.lock` and the `config`, `config.toml`, `credentials` and `credentials.toml`
  files of a `.cargo` folder, in `redactInspectionModelFiles`, which every kind's model prompts read their files
  through.
- The `token`, `secret-key` and `proxy` values of a `.cargo` folder's files are masked for every kind too. A proxy's
  address can hold a password and needs no scheme. Security and Performance already mask every secret value that they
  find. Quality does not, and it selects `.cargo/config.toml`. A longer name that ends in one of the three counts, as
  in `CARGO_REGISTRY_TOKEN`. The key `value` counts, because a table in Cargo's `[env]` settings holds a token under
  that key, lines after the setting's name. No other Cargo setting uses the key, so the only cost is that a harmless
  `[env]` table is masked too. A quoted name that holds an escape counts, because the escape can spell any of the
  names. A value that is never closed is masked to the end of its line, or to the end of the file after three quotes.
  The pattern reads a value in one pass, so a run of backslashes takes no longer.
- An address right after a quote ends at the closing quote, because a password can hold any other character: an
  apostrophe, a space or the other kind of quote. Any other address ends at a space or an angle bracket. The first
  version ended every address at either quote, so the rest of `https://build'bot:…` stayed readable. An outside review
  found it. Python's rule had the same fault and shares the fix. `secretValues.ts` had it too for the password of a
  connection string. That password can now hold any quote but the one that ends its literal, and any quote if no quote
  comes before the connection string on its line. The nearest quote before it counts as the one that opens the
  literal. That quote can be an apostrophe earlier in the text, so the nearest quote after the `@` counts too, unless it
  is an apostrophe inside a word. Only a password that holds the same quote as both of them is missed.
- A colon, a slash or an at sign written as a TOML escape counts as the character. A value that continues over a
  blank line is read as one value.
- Cargo's public hosts are `crates.io`, `index.crates.io`, `static.crates.io` and the index repository
  `github.com/rust-lang/crates.io-index`. An `http` or `https` address on one of them stays if a plain path alone
  follows the host. A user name, a query and a fragment can each hold a credential, and a character that a plain path
  does not need can start a second address, as in a link whose text is a public address.
- A `github.com` repository address with a plain path stays for a public repository. For a private repository every git
  address is masked, because it can name a private repository. A caller that does not know the repository's visibility
  is treated as private.
- A masked address keeps its line, so later evidence still points to the right line.
- A Fix Prompt cites a manifest line by path and number and never quotes its text. A coverage gap's reason is fixed
  text with no address.

The helper is one function with the hosts as its argument, so the next ecosystem with private registries passes its
own hosts and adds no second mask. Python's `maskRegistryText` keeps its own rule. It shares the read of a continued
line (`maskAcrossContinuedLines`) and the end of an address (`toAddressPattern`).

**Outage.** The loader keeps one outage reason. After a transient failure exhausts its retries, every later crate
gets the same gap with no further wait. `packageRegistryFailureReason` gains the crates.io name. The report publishes
with everything else, and Stack health is ungraded if the outage left nothing to grade, as for PyPI.

**Fix Prompts.** `verifyPackageChanges.ts` names the requirement's line in `Cargo.toml`,
`cargo update -p <crate>@<installed> --precise <version>` for the lock, and `cargo check` and `cargo test` for the
affected workspace. The installed version is part of the package spec because a bare crate name fails if the lock
holds two versions of the crate. If a requirement does not allow the recommended version, the prompt names that
declaration's line and says to change the requirement first. Else it says that the requirement allows the version.
A replacement has no version of the installed crate to move to, so its prompt names the check commands alone. Tech
Stack installs nothing, applies no patch and verifies no patch.

**Breaking releases.** Every other ecosystem counts a release as breaking if its major number differs from the installed
one. Cargo holds a crate to the first number of its version that is not zero, so `0.13.0` can break code that uses
`0.12.4`. `isBreakingCrateRelease` reads the installed version as the caret requirement that Cargo itself would, and a
release outside it requires a migration plan, which makes the finding's fix effort large.

**Requirements.** `satisfiesCargoRequirement` turns a Cargo requirement into a range that `Bun.semver.satisfies`
reads. A comparator that starts with a number gets the caret that Cargo implies, and one with a wildcard does not:
`1.2.*` allows 1.2.9 and refuses 1.9.0. The build part of a version and of a comparator is dropped, because Bun reads
the hyphen in `0.4.72+curl-8.6.0` as a prerelease and a direct dependency such as `curl-sys` would match no
requirement.

### 11. Quality's map checks

The reader's `cargo` manifest also lists the package's root files, whether the package has a library root and
`publish = false`, and how many selected Rust files the package owns, so the pipeline reads the package layout and
never derives it a second time. A package that sets `publish.workspace = true` takes the setting from the workspace
root's `[workspace.package]`, and a root that sets none leaves its members publishable. `rustPackageFacts.ts` turns
the manifests and the map into one set of facts for each package, which these checks and Tech Stack's own library
name gap (decision 10) both read. Each Rust file's map entry says whether the file holds an unknown package use: a
path whose first segment nothing resolves and is written as a crate or a module (decision 4, step 7), or build
script output (decision 2). `md5::compute()` from the crate `md-5` is the first kind, and code that `prost`
generates into `OUT_DIR` is the second. Two more cases leave the same mark, because the reader cannot see what the
file uses: an `include!` of a file that the selection does not hold, and a macro call with more than the 20,000
tokens that the reader scans. Test code leaves no mark in a kind that skips tests.

A Rust file belongs to the package of the nearest `Cargo.toml` above it. A package is read whole if the map holds
as many of its Rust files as the manifest counts and every import of those files resolved. A file that the reader
left unread and a file outside an incremental selection are both missing from the map, so one count covers both.
An edge to a file outside the map is dropped before the checks run, so the edges alone cannot show that a module
between a root and a file is missing. `isTraceableRustPackage` is the one test of this, and all three unused checks
use it. In an incremental read the map holds the selected files alone, so a package that the read holds in part gets no
unreached file and no unused export. The dependency check always reads the whole pinned snapshot, as it does for every
language.

- Rust files join the traceable files in `qualityStaticChecks.ts`. Entry points are the package roots from
  decision 4.
- `noStaticCallers`: a `.rs` file under a package's `src/` folder that no chain of `mod`, `use` and `include!` edges
  reaches from a root of its package, if the package is read whole. Such a file is not compiled, which is the
  strongest unused file signal any language gives. It holds for a library too. Files outside `src/` are never
  reported, because tools such as trybuild read `.rs` files by path.
- `unusedExport`: only where no code outside the selection can use the item. That is a package with no library
  root, or a library with `publish = false` in a selection that holds a binary root. A binary root is `src/main.rs`
  or a file of `src/bin` by Cargo's convention. A program whose manifest names another root file is not seen, so the
  private libraries beside it report nothing. A glob import or re-export takes the whole file, as `import *` does,
  and so does an `include!` in the importing file, so the check reports nothing for a file whose users it cannot
  name.
- `unusedExport` reports functions, constants and statics. A public struct, enum, trait or type alias is never
  reported, because a public signature in its own file can need the type while no importer names it.
- An item is never reported if it has any attribute other than a documentation, lint, `cfg`, `inline`, `cold`,
  `must_use`, `deprecated`, `track_caller` or `target_feature` attribute. `#[no_mangle]`, `#[export_name]` and the
  2024 form `#[unsafe(no_mangle)]` give the item to a linker by its symbol, and `#[wasm_bindgen]`, `#[pyfunction]`
  and `#[napi]` give it to a macro's generated code. The pipeline reads the attributes from the lines above the item,
  which the symbol range already covers.
- `unusedExport` looks for a name in the text of each file that imports the item's file. Two uses need more. The text
  of serde's `with` attribute names the module alone, so the calls that the reader lists for it count too. A file
  with an unknown package use can hold a path to any file, as a macro's body does with `orders::run`, so every word of
  such a file counts as a use of another file's export.
- `declaredDependency` compares a Cargo manifest's declarations with the package's imports and package uses. It
  runs for a package only if no path is unread, no import is unresolved and no file holds an unknown package use.
  It skips an optional dependency, a `-sys` crate, a dependency declared with `features`, and a dependency that the
  `[features]` table names, because each may exist only to link a library or to turn features on. It never reports a
  development dependency. The code that uses one can be an example, which no Inspection reads, or a doc test, which is
  a comment.
- `fileStructure` applies its line limit to Rust and not its count of public declarations, as for Go. A Rust module
  holds a type, its errors and its traits by convention.
- `possibleImportCycle` leaves Rust files out, as it leaves Go files out. A `mod` declaration is an edge from the
  parent to the child, and `use super::` or `use crate::` is an edge back, so the modules of one crate form cycles
  by design. Cargo refuses a cycle between packages.

### 12. Picker, workspace measure and copy

`packageManifestPaths.ts` maps `.rs` to `Cargo.toml` and treats `Cargo.toml` as a package manifest. `stackSelection`
in `measureRepository.ts` then counts Rust source under a `Cargo.toml` as a supported workspace. A picked member
inherits the workspace root's `Cargo.toml`, as a Python project inherits its root declarations, because
`workspace = true` cannot be read without it. The picker already lists Cargo workspace members. The unsupported stack
copy in `newInspection.ts` and `createInspectionResults.ts` names Rust and `Cargo.toml`.

### 13. Build budget and reader headroom

The grammar adds a large generated C file to the build and to the binary. Before the hand-off, measure on the CI job:
the release build's time, the `target` folder's size and the binary's size, before and after. The build stays in the
`source-reader` job. If the grammar pushes the job past the runner's disk, drop debug info from the release profile
or clean the incremental folder in the job. Never move the build into the Dockerfile.

`scripts/inspectionReaderBenchmark.ts` scales Rust the way it scales Python: it repeats whole `.rs` file bodies, up to
16 times and 200,000 bytes a file, and copies each crate with its `Cargo.toml`, so the 345 MB snapshot stays under the
archive's entry limit. A crate root, a `mod.rs` and any file that declares a module in another file stay as written, as
`__init__.py` does, because a repeated body would declare each module again. If the last copy holds a file of one crate,
it finishes every crate of the tree, because a crate may depend on another crate by path. The run reads two slots for
every kind and must meet the Python thresholds: each read and check under 45 seconds, each limited process tree under
384 MiB, and the container under half its memory. The base tree is the `parcel-tracker` fixture, as `inventory-service`
is for Python, so each copy must resolve its own calls through its facade and its path dependencies. If a limit is
missed, fix the reader. The size limit does not move.

**The miss and its fix.** The first Tech Stack run on Linux held 450.5 MB in the reader's process tree, 0.56 of the
805 MB limit. The scaled tree holds 1,059,755 package calls, and the reader kept one record of about 128 bytes for
each call until every file was read. Python had met the same cost: the reader keeps one record for a repeated Python
call with the place of every other use, and the pipeline restores a record for each use. Rust calls now group the
same way in every kind but Quality, which already keeps one call for each crate and API. The same run then held
340.9 MB, a share of 0.424, with the same 1,059,755 calls restored. The reader's output format and the restored
result do not change, so `RULES_VERSION` stays at 3.

**The Quality check child's miss and its fix.** The second Linux run held 403.4 MB in the Quality check child in
the highest of its three runs, 0.501 of the limit, although its median passed. The child got its whole request in
one message of 55.8 MB, and the map's 575,856 exported symbols were 38.9 MB of it. A child that reads one message
uses about twice the message's bytes of memory beside the values that the message holds: a child that only read
this request peaked at 236.4 MB, and at 128.4 MB with the same request in parts. `readStaticChecksInChildProcess`
now takes every list of more than 256 items out of a request and sends the items in parts of 256, each in a message
of its own. The child puts each part back before the checks start, so the checks get the same request. The Security
child and the clone search child read their requests the same way. The third run held 356.3 MB in the highest of
its three runs, a share of 0.443.

**Work that no result used.** A Performance read of the scaled Rust tree once took 43.3 of its 45 seconds. A profile
showed no single slow step, but three that added nothing. For a Rust or a Python file the reader ran all six line
rules and kept only the release rule's lines. It now runs that rule alone, and the queue rule only on a line that the
release rule matches. The walk also asked each name and each punctuation mark for its kind, and each path and call
looked its parts up by the grammar's field names. The walk now passes over a node without children, and
`grammar_fields.rs` looks a field up once and numbers it. A Performance read of the fixture takes 14% fewer
instructions, and the slowest of three on Linux took 37.6 seconds. The results of 600 reads are the same to the byte,
apart from the memory that each run reports: every kind over 134 crates, the eval's fixtures, this repository's own
code and Python's standard library.

**A spent output budget and its fix.** Every batch of one read shares a limit on the reader's result text: the larger
of 16 MiB and the selection's own text. A repository written to have long results spent it, and the split then started
the reader for each file that was left, which could never fit. 2,500 small TypeScript files held a read for 252
seconds on `main`, and 3,000 Rust files with 32 glob re-exports each took 253 seconds. One batch of either reads in
under 3 seconds, so the reader itself was not slow. The split now ends once eight files alone do not fit. Each batch
that still waits is then read once, because a file that fits can come after eight that do not. The same reads take 8
and 13 seconds and leave the same files unread. The rule is in `readAvailableSource.ts` and holds for every language.

**Where the numbers are.** `apps/docs/telemetry-coverage.md` has the command and the measurement, beside the Python
command. The run used the worker image with the Linux reader built from this crate, a fresh 8 GiB container for each
kind and no network. The scaled fixture is a stress case: its repeated bodies hold more than four times the package
calls of real Rust code of the same size. The reader's own crate, scaled to the same 345 MB, is recorded as the real
code comparison. `apps/docs/deployment.md` keeps its measurement, because its container peak of 4,231 MB is still
the highest.

### 14. Evals

**Fixtures.**

- `evals/inspection-findings/repositories/parcel-tracker/`: a Cargo workspace with an API crate (axum), a store crate
  (sqlx behind `pub use` and `pub mod` facades, two modules deep) and a worker crate, with a hand-written
  `Cargo.lock` that lists each crate at one version. It plants the four Performance finding types that
  `inventory-service` plants, with clean controls beside them: a bounded query, a file read inside `spawn_blocking`,
  a `buffer_unordered` fan-out and a query inside `#[cfg(test)]`. It also holds Security and Quality candidates and
  their controls for the unpaid static check. Its predecessor revision changes `store/src/rates/bands.rs`, a module
  behind the facade, so the incremental pair must bring in the API caller. The fixture is read and never compiled,
  because a build would fetch its crates.
- `evals/inspection-findings/tech-stack-rust.json`: one adoption, one replacement and one review with four clean
  controls, with a pinned digest in `TECH_STACK_FIXTURES`. The controls are a crate whose newer release needs a newer
  Rust than the workspace's, a local function that shares the adopted API's name, a crate that the code names by the
  crate's own library name, and a use of the reviewed crate that calls nothing. It runs from recorded evidence and sends
  nothing to crates.io. `techStackEval.test.ts` pins the three actions in order, the coverage gaps and the refusal of a
  changed digest.

**Unpaid checks first.** `rustCandidates.ts` checks every planted candidate and every control of all three kinds
before any model call, as `pythonCandidates.ts` does. Both read their labelled candidates through
`labelledCandidates.ts`, so the two languages share one comparison. The reader's golden test gains
`parcel-tracker.txt`.

**Paid suites.** Three Rust suites: `parcel-tracker` full, `tech-stack-rust` full and the `parcel-tracker` incremental
pair. They are scored apart from the 39 planted issues and 97 labels, like the Go and Python suites.

**Alternative.** Grade `parcel-tracker` for Security and Quality too, as `freight-gateway` is. That is two more paid
suites under a limit that may already stop the gate. The Rust risk in those kinds is in the static rules and the
symbol ranges, which the unpaid checks and the Performance suite cover. This is a budget call that the owner can
reverse by adding two label files.

**The `rust-release` run.** One runner, two ordered plans: `python-release` keeps its order, and `rust-release` runs
the three Rust suites and then that order. The runner changes in four ways:

- **Recent prices.** Today a suite's estimate comes from the committed result files and the mean of every settled
  charge in the price history, which is another run's ledger. The runner now takes a suite's cost from the price
  history's own checkpoint if that run finished the suite, and the lowest price of one call from the mean of the price
  history's latest 200 settled charges. Those include guidance on the finding model and run about 40% above the older
  quotes. The count is one named constant.
- **Room for holds.** A call holds its maximum price until it settles, and a hold counts against the limit. Inside
  one process a call that does not fit waits for the calls in flight. It is refused only if it still does not fit
  once they settle. So before each suite the runner requires the ledger's total, holds included, plus the suite's
  estimate, plus room for one more hold, to stay under the limit. The room is the largest hold the ledger has
  admitted, and at least $5, because a ledger of cheap calls does not show what an Inspection's call can hold: 64,000
  output tokens on the costliest model are $2.56 before the prompt. If the sum reaches the limit, the run stops
  before the suite. Nothing is refused, so the checkpoint stays usable for a later run. A ledger with a charge from
  before it kept each hold's size starts no run, because its largest hold is unknown.
- **A stopped run.** It keeps its completed results, is never a pass, and prints each unrun suite, its estimate and
  the limit that would finish the run.
- **The limit.** A run with no checkpoint starts only at the $60 limit. A resume of a stopped checkpoint that
  records no refused reservation accepts a higher limit that the owner sets, up to the ledger's existing $200
  maximum, so the limit that a stopped run prints can be used. A checkpoint whose next suite no longer fits $60 counts
  as stopped. The checkpoint keeps its stop until every suite is finished, so an interrupted resume accepts the same
  limit again. A checkpoint with a refusal still refuses every later run. The runner never raises a limit itself, and
  neither does an agent that starts it.

A suite with no result file of its own takes another suite's recorded cost as its first price reference, by read mode.
The full `parcel-tracker` read takes `freight-gateway`'s Performance read, the costliest Performance record of its read
mode. The incremental `parcel-tracker` pair takes `model-calls`'s pair for the same reason. `tech-stack-rust` takes
`tech-stack`'s, as `tech-stack-python` does today.

**Fixtures stay out of the gates.** Cargo's gates run inside `crates/source-reader` and the repository has no root
workspace, so a fixture's `Cargo.toml` is outside `cargo fmt`, clippy, test and build. The comment groups check reads
every `.rs` file today, so `isCommentGroupSource` in `scripts/commentGroups.ts` leaves out `.rs` files under
`evals/inspection-findings/repositories/`, and `scripts/check-comment-groups.ts` reads the rest. Rule tests in the
crate use inline source strings, so the crate holds no Rust sample file for the check or `cargo fmt` to read.

### 15. Docs and telemetry

`apps/docs/src/content/docs/topics/health-code-inspections.md` moves Rust to the Full row, adds a Rust crates section
beside Python packages, adds the Rust test names and the one full read after syntax support. `telemetry-coverage.md`
gains the crates.io lookups, which use the existing registry retry metrics. `evals/README.md`, the root `AGENTS.md`
and the AGENTS.md files of the crate and the pipeline record the new modules, fixtures and suites.

## Risks / Trade-offs

- **A Rust read misses the headroom at 345 MB** → The scaled benchmark runs before the hand-off. The walker is linear
  and non-recursive. A miss is fixed in the reader.
- **The grammar grows the CI build past the runner's disk** → Measure in the job. Trim the profile or clean the
  folder. The Dockerfile's fallback compile keeps working because it runs the same script.
- **No types, so more Rust candidates than Python candidates are false** → A trait method with no binding needs a file
  that names the crate and a connection argument. Each planted candidate has a clean look-alike in the fixture, checked
  before any paid call. A candidate is a lead that the finding model verifies.
- **Macro tokens are scanned, not parsed** → The scans of decision 2 keep imports, calls and module declarations
  inside a macro in the map, so Quality's unused checks do not report code that a macro uses. A name that a macro
  itself declares can still look unknown. That marks the file, which only makes the unused checks report less.
- **A file with an unknown package use turns the dependency check off for its package** → A file that reaches names
  through a glob of another file is the common case. The check reports less and never reports a used crate.
- **A split read hides a renamed re-export, a module that another file exports again or a `#[cfg(test)] mod` in
  another batch** → The call keeps the new name and the facade's file, or the file is read as production code. Each is
  a lead that the finding model still verifies.
- **A crate with its own library name never joins** → It gets a coverage gap, never a wrong join. The cases are few
  (`md-5`, `xml-rs`).
- **A private repository gets few lookups** → That is the rule. The gap says why, and the report keeps the rest.
- **One request a second makes a workspace with 300 direct crates spend five minutes on lookups** → The pass is
  slower and not wrong, and lookups run once an Inspection. Inspections that look crates up at the same time share the
  second and each takes longer. The sparse index, which has no rate limit, is the fallback design.
- **Release evidence spends GitHub's request allowance** → A crate at its repository's root with five bare tags to
  check takes about 9 requests, down from about 15 before the reader asked for a file at a tag in one request. The
  worst case, a workspace member with 12 bare tags, takes about 80. Root manifests are shared by a repository's
  crates and a rate limit pauses the other repositories. The owner chose to keep it so. An allowance for each pass or
  fewer than 12 bare tags would lower the number.
- **A later Bun parses TOML in another way** → The count follows the comparisons of Bun 1.4. A parser with another cost
  could make the limit too strict or too wide. `parseRepositoryToml.test.ts` parses each kind of file and the old lock
  formats at 3,000 packages, and it names the shapes that have to stay refused.
- **crates.io changes its response** → The zod schema fails that one lookup into a gap. Recorded responses pin the
  shape in tests.
- **A model prompt that does not know the repository's visibility masks public `github.com` addresses too** → The
  mask errs toward hiding. A git dependency is never looked up, so a recommendation loses nothing.
- **Every kind's policy key changes** → Saved estimates are asked again and partial passes of the older policy are
  not resumed. That is the designed effect of a rules change and happens once.
- **The $60 limit stops the gate** → The run stops before a refusal, keeps its results and reports what is left and
  the limit that would finish it. A stopped run is never reported as passing, and only the owner resumes it under a
  higher limit.
- **GitHub's dependency alerts read the fixture's `Cargo.lock`** → Pin fixture versions with no known advisory
  unless a planted case needs one.

## Migration Plan

1. Merge. CI builds and publishes the binary under its new tag, and `start-release` deploys both images. The binary
   and its caller ship together, so the rules version check cannot disagree.
2. No data migration. Stored evidence keeps `hasPythonSyntax` and is read through the legacy rule in decision 8.
3. First reads after the deploy: a Topic with Rust source in its selection reads in full with reason `baseline`,
   once, in every kind. A Topic without Rust source reads incrementally as before. Every Topic is quoted again.
4. Evan runs the first Inspections of real Rust repositories.

**Rollback.** Deploy the previous image. Evidence written with `syntaxLanguages` has no Python marker, so the older
code reads each Topic with Python source in full once. The older decode checks a stored map's shape and not its
symbol kinds, so a map with `impl` symbols and Rust edges still decodes. No data is lost.
