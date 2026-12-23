# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python and Rust SHALL have full support. The map SHALL include named symbols with kinds
and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside shared checks. Other inspectable
languages SHALL retain read-only support with their existing declarations, imports and signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Ruby script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through
  the last body line
- **AND** nested functions retain their own names, containers and ranges

### Requirement: Imports resolve for each ecosystem

Imports SHALL resolve from selected files alone. Support relative paths, JavaScript workspaces and TypeScript paths,
Go modules and workspaces, Python packages, source roots and statically declared layouts, and Rust modules, editions,
Cargo workspaces and path dependencies. No repository-specific package names SHALL be built in.

#### Scenario: A workspace package

- **WHEN** `apps/api` imports `@acme/contracts` and `packages/contracts/package.json` holds that name
- **THEN** the import resolves to that package's entry file

#### Scenario: A path alias

- **WHEN** a `tsconfig.json` maps `@/*` to `src/*` and a file imports `@/orders/store`
- **THEN** the import resolves to `src/orders/store.ts`

#### Scenario: A Go workspace

- **WHEN** `go.work` uses `./api` and `./shared`, and a file in `api` imports the `store` package of the `shared`
  module
- **THEN** the import resolves to the files in `shared/store` that declare the names the importer uses

#### Scenario: A package outside the selection

- **WHEN** a file imports `hono` and its `package.json` declares `hono`
- **THEN** the map records a resolved package and no unresolved import

#### Scenario: Python package exports across batches

- **GIVEN** a selected project under `src/` whose `stock/__init__.py` exposes `fetch` from `.store` as `load`
- **WHEN** another file calls that alias and the files land in separate reader batches
- **THEN** the map keeps the import of the package entry, its reference to the defining module and the call at its
  source line
- **AND** the same bindings resolve in one batch

#### Scenario: Explicit Python layout

- **WHEN** a project declares its package under `lib/` and a sibling project exports the same module name
- **THEN** relative and absolute imports use the owning project and its declared roots
- **AND** an ambiguous or missing target stays unresolved without reading unselected files

#### Scenario: A Rust module tree

- **WHEN** `src/lib.rs` declares `mod orders;` and `mod billing;`, `src/orders.rs` declares `mod store;` and
  `src/billing/mod.rs` declares `mod invoices;`
- **THEN** `store` resolves to `src/orders/store.rs` and `invoices` resolves to `src/billing/invoices.rs`
- **AND** `src/orders/store.rs` resolves `use super::pricing::quote` and `use crate::clock::now` to the file of the
  deepest module that each path names
- **AND** no `mod` in `src/orders.rs` resolves to a file beside `src/orders.rs`

#### Scenario: An inline module and a path attribute

- **WHEN** `src/lib.rs` holds `mod platform { mod unix; }` and `#[path = "generated/routes.rs"] mod routes;`
- **THEN** `unix` resolves to `src/platform/unix.rs` and `routes` resolves to `src/generated/routes.rs`
- **AND** `#[cfg_attr(windows, path = "pipe.rs")] mod socket;` resolves to `src/pipe.rs`
- **AND** the children of `mod r#type;` resolve below `src/type/`

#### Scenario: A package's own library

- **WHEN** a package named `parcel-api` holds `src/lib.rs`, and `src/main.rs`, `src/bin/seed.rs`, `tests/api.rs`,
  `benches/load.rs` and `examples/quote.rs` each have `use parcel_api::routes::router`
- **THEN** each import resolves to the file of the library's `routes` module
- **AND** with `[lib] name = "papi"` the same files reach the library as `papi` and `parcel_api` resolves to nothing
- **AND** a path in a file of the library itself that starts with the library's own name starts at the library root

#### Scenario: A file's crate root

- **WHEN** a package holds `src/lib.rs`, `src/main.rs` and `src/bin/tool/main.rs`
- **THEN** `crate::config` in `src/store.rs` and in `src/main.rs` resolves to `src/config.rs`
- **AND** `crate::config` in `src/bin/tool/helpers.rs` resolves to `src/bin/tool/config.rs`
- **AND** in `tests/common/mod.rs`, which `tests/api.rs` and `tests/jobs.rs` both declare, a path to a module resolves
  from `tests/` and a path to an item of either root resolves to nothing

#### Scenario: A 2015 edition package

- **WHEN** a manifest names no edition, declares a dependency `store` and holds `src/store.rs`, and `src/api.rs` has
  `use store::fetch` and `::store::fetch()`
- **THEN** both paths resolve to `src/store.rs`, because a 2015 path starts at the crate root
- **AND** in a 2021 package the same `use` with no local `store` names the dependency, and so does `::store`
- **AND** a member that inherits `edition` from `[workspace.package]` uses the workspace's edition

#### Scenario: A Cargo path dependency

- **WHEN** `crates/api/Cargo.toml` declares `parcel-store = { path = "../store" }`, the manifest in `crates/store`
  sets `[lib] name = "store"` and a file in `api` has `use store::fetch_parcel`
- **THEN** the import resolves to the library root of `crates/store`
- **AND** with `db = { path = "../store", package = "parcel-store" }` the code name is `db`
- **AND** a dependency with no path inside the selection is a resolved package

#### Scenario: A dependency inherited from the workspace root

- **WHEN** the workspace root declares `store = { path = "crates/store" }` under `[workspace.dependencies]` and a
  member declares `store = { workspace = true }`
- **THEN** `use store::fetch_parcel` in the member resolves to the library root of `crates/store`
- **AND** the path is read relative to the workspace root

#### Scenario: A Rust import that resolves to nothing

- **WHEN** a `use` names a crate that the file's manifest does not declare and that is no module of the file's crate
- **THEN** the map lists the import as unresolved
- **AND** `std`, `core`, `alloc`, the standard prelude and the primitive types are neither imports nor unresolved

#### Scenario: Rust files in separate batches

- **WHEN** a facade and the handler that imports it land in separate reader batches
- **THEN** each batch holds every selected `Cargo.toml`, and the handler's import resolves to the facade as it would in
  one batch

### Requirement: Package call sites and manifest lines come from the source reader

For Code Quality and Tech Stack the source reader SHALL return each imported package use with file, line, bound name
and API, plus dependency lines from npm, Go, Python and Cargo declarations. A shadowed name SHALL NOT count. In a
Code Quality read a Python or a Rust file SHALL return the first use of each package API and no later use of the
same API. Performance and Security SHALL return neither package uses nor dependency rows.

#### Scenario: A renamed import

- **WHEN** a file imports `fetch as request` from a package and calls `request` twice
- **THEN** the result holds exactly those two call sites under the name `request`

#### Scenario: A shadowed name

- **WHEN** a function declares its own `request` and calls it
- **THEN** that call is no call site of the package

#### Scenario: A Go selector

- **WHEN** a Go file imports `github.com/go-chi/chi/v5` and calls `chi.NewRouter()`
- **THEN** the result holds a call site of that module with the api `NewRouter`

#### Scenario: Renamed distribution import

- **WHEN** a Python file uses an aliased package callable and later shadows the alias in a function
- **THEN** only the bound use counts, with its line, enclosing symbol and API
- **AND** a local module of the same name never becomes a registry call site

#### Scenario: A renamed Cargo dependency

- **WHEN** a manifest declares `http = { package = "reqwest", version = "0.12" }` on line 14 and a file calls
  `http::Client::new()`
- **THEN** the result holds a call site of `reqwest` under the name `http` and the dependency row of line 14
- **AND** a dependency declared as `serde-json` joins code that names `serde_json`

#### Scenario: A rename inherited from the workspace root

- **WHEN** the workspace root declares `http = { package = "reqwest", version = "0.12" }` under
  `[workspace.dependencies]`, a member declares `http = { workspace = true }` and a file of the member calls
  `http::Client::new()`
- **THEN** the result holds a call site of `reqwest` and the member's dependency row names `reqwest`
- **AND** no call site names the public crate `http`

#### Scenario: A crate with its own library name

- **WHEN** a manifest declares `md-5` and a file has `use md5::Md5`
- **THEN** the result holds no call site of `md-5` and lists the `use` as unresolved
- **AND** no rule joins two names because they look alike

#### Scenario: A crate declared in two tables

- **WHEN** a manifest declares `tokio` under `[dependencies]` and under `[dev-dependencies]`, or once for each of
  two targets
- **THEN** a use of `tokio` is a call site of `tokio`

#### Scenario: Two packages under one code name

- **WHEN** two declarations give one code name and name different packages or sources
- **THEN** a use of that name is a call site of neither

### Requirement: Files read as lines stay in scope

A file of a language that the source reader reads as lines SHALL have an entry in the map and SHALL never count as
unread. Carl SHALL read it, and the rules that apply to every language SHALL run on it.

#### Scenario: A mixed TypeScript, Go and Rust repository

- **WHEN** a selection holds TypeScript, Go and Rust files beside Ruby and Swift files
- **THEN** the Ruby and Swift files are mapped with their language, hash, size and line count
- **AND** no file is unread and no reader gap is recorded
- **AND** a rule for every language that matches a Ruby file gives a candidate for it

## ADDED Requirements

### Requirement: Rust checks use existing names

The reader SHALL supply Rust candidates under their existing check names. A Rust operation SHALL count only if its
path or its receiver is bound to the crate that the rule names. A query on a value of unknown type SHALL count only if
the file names that crate and the call passes only a connection or, for a driver, runs on one. The reader SHALL add no
check name for Rust. A candidate alone SHALL NOT establish a finding.

#### Scenario: Database work

- **WHEN** a `for` loop awaits an sqlx `fetch_one`, a diesel `first` or a sea-orm `one` for each item
- **THEN** the database subject receives `loopQuery` at the operation
- **AND** an sqlx `fetch_all` with no `LIMIT` in its query, a diesel `load` with no `limit` and a sea-orm `all` with
  no `limit` or paginator yield `unboundedRead`, while a limited or single-row read does not

#### Scenario: A driver's query on a pooled connection

- **WHEN** a file names `deadpool_postgres` and awaits `client.query(…)` for each item, on a `client` that its pool
  returned
- **THEN** the database subject receives `loopQuery`, and `unboundedRead` if the `SELECT` in its first argument has no
  `LIMIT`
- **AND** SQL text built by `format!` and passed to that call yields `rawQuery`
- **AND** the same call in a file that names no driver, or on a client of another declared crate, stays clear

#### Scenario: A value named after a connection

- **WHEN** a file names `sea_orm` and a loop runs `seen.insert(client_id)` on a set
- **THEN** the reader supplies no `loopQuery`, because the last word of the name is `id`
- **AND** `model.insert(&state.db_pool)` in the same loop yields `loopQuery`

#### Scenario: Many rows written to SQLite

- **WHEN** a loop executes one prepared `rusqlite` statement for each item
- **THEN** the reader supplies no `loopQuery`

#### Scenario: A query macro's SQL text

- **WHEN** a function awaits `sqlx::query_as!(Parcel, "SELECT * FROM parcels").fetch_all(&pool)`
- **THEN** the database subject receives `unboundedRead`, read from the string literal inside the macro
- **AND** the same macro with `LIMIT $1` in its text stays clear

#### Scenario: Async handlers and fan-out

- **WHEN** an `async fn` calls `std::fs::read_to_string` or a `reqwest::blocking` client, and another awaits
  `join_all` or spawns a task for each item of a collection with no proven bound
- **THEN** the first yields `blockingRequest` and the second yields `unboundedRead` under Concurrency and jobs
- **AND** a `tokio::fs` read, a call inside `spawn_blocking` and a `buffer_unordered` stream stay clear

#### Scenario: Sync code inside an async function

- **WHEN** an `async fn` passes a closure that reads a file to `std::thread::spawn` and declares a nested sync `fn`
  that reads a file
- **THEN** neither read yields `blockingRequest`

#### Scenario: Model and worker bindings

- **WHEN** a file calls a client bound to a model provider's crate and registers a worker, a job or a queue consumer
- **THEN** the reader supplies `modelCall` and `workerQueue` at the respective uses
- **AND** a method of the same name on a value bound to another crate supplies neither candidate

#### Scenario: Quality and Security

- **WHEN** a Rust function passes the existing structure thresholds and a changing value reaches a command, a query
  built as text, an HTML response, a file path or a request URL
- **THEN** Quality reports `functionStructure` and Security reports `shellCommand`, `rawQuery`, `rawHtml`,
  `fileSystemPath` or `requestUrl` at the operation
- **AND** a literal operand, a bound query parameter and an sqlx `query!` macro stay clear

#### Scenario: A value that later statements change

- **WHEN** a function starts with `let mut path = PathBuf::from("/data")`, adds a parameter with `path.push(name)`
  and reads the path
- **THEN** Security reports `fileSystemPath` at the read
- **AND** a query whose text takes a parameter through `push_str`, `+=` or `write!` yields `rawQuery`
- **AND** a program that an `if` picks from literals stays clear

#### Scenario: Dynamic code in Rust

- **WHEN** a changing value reaches an embedded script engine's evaluation or the path of a library loaded at run
  time
- **THEN** Security reports `dynamicCode` at the operation
- **AND** a literal script and a literal library path stay clear

### Requirement: Rust files have their own route, job and query lines

For a Rust file the map SHALL list each line that registers a route, a job or a query, by patterns written for Rust
and by what the file's names resolve to. A query SHALL be listed whether or not a check holds for it. A value read by
its name SHALL be no route.

#### Scenario: A value read with get

- **WHEN** a file has `row.get("id")`, `headers.get("user-agent")` and a client's `get("https://example.com/")`
- **THEN** the map lists none of the lines as a route

#### Scenario: The routes of each framework

- **WHEN** a file registers paths with axum's `route` and `nest`, actix's `resource` and `scope`, rocket's `mount`,
  poem's `at` or warp's `path`
- **THEN** the map lists each line as a route

#### Scenario: A query for one row

- **WHEN** a file awaits a diesel `first`, a sea-orm `one`, a `rusqlite` `query_row` or sqlx's `fetch_all` on
  `SELECT EXISTS (…)` outside a loop
- **THEN** the map lists each line as a query and the reader supplies no candidate

#### Scenario: A function over each row

- **WHEN** a file awaits sqlx's `fetch_all` on `SELECT count(*) OVER () FROM parcels`
- **THEN** the reader supplies an `unboundedRead` candidate, because the query returns every row

#### Scenario: A limit in a subquery

- **WHEN** a file awaits sqlx's `fetch_all` on
  `SELECT * FROM orders WHERE user_id = (SELECT id FROM users WHERE email = $1 LIMIT 1)`
- **THEN** the reader supplies an `unboundedRead` candidate, because the limit is on the users alone
- **AND** it supplies none for `SELECT * FROM (SELECT * FROM orders LIMIT 10) AS recent`

#### Scenario: A limit in a WITH clause

- **WHEN** a file awaits sqlx's `fetch_all` on
  `WITH page AS (SELECT id FROM orders LIMIT 10) SELECT orders.* FROM orders JOIN page USING (id)`
- **THEN** the reader supplies no candidate, because the query takes its rows from the page
- **AND** it supplies an `unboundedRead` candidate if the query never reads the page

#### Scenario: A union

- **WHEN** a file awaits sqlx's `fetch_all` on `(SELECT id FROM orders LIMIT 5) UNION ALL SELECT id FROM returns`
- **THEN** the reader supplies an `unboundedRead` candidate, because the second query has no limit
- **AND** it supplies none if a `LIMIT` follows the whole union

#### Scenario: A long query that every call names

- **WHEN** 50 calls of one file name the same query of 4,000 bytes
- **THEN** the reader checks the query for each call until the text adds up to ten times the file's length
- **AND** it reads the rest of the file as before

### Requirement: A Rust name ends with its block and hides only its own kind

In a Rust file a name SHALL stand for what the innermost open block binds it to and SHALL end with that block. A
variable, a function, a constant or a macro SHALL NOT hide a module or a crate of the same name. A type or a module of
the file SHALL hide a crate of its name.

#### Scenario: A name that a pattern binds

- **WHEN** a file has `use crate::store::load;` and a function has `if let Some(load) = rows.pop() { load(); }` and
  then `load();`
- **THEN** the file's entry lists the second `load` as a call on `src/store.rs` and lists no call for the first

#### Scenario: A value named like its module

- **WHEN** a function has `let settings = settings::load();` and then `settings::save(&settings);`
- **THEN** the file's entry lists calls named `load` and `save` on the file of the module `settings`

#### Scenario: A function named like the crate that it wraps

- **WHEN** a file declares `pub fn uuid() -> String { uuid::Uuid::new_v4().to_string() }` or a macro `log` whose body
  calls `log::info!`
- **THEN** the result holds a call site of `uuid` or of `log`, and Quality does not report the crate as unused

#### Scenario: A type named like a crate

- **WHEN** a file declares `struct log;` with a function `info` and calls `log::info()`
- **THEN** the result holds no call site of the crate `log`

### Requirement: Rust symbols cover functions, methods, impl blocks and traits

For a Rust file the map SHALL list each function, method, `impl` block, trait, struct, enum, type alias and constant
with its kind, its container and its lines from the first leading doc comment or attribute through the closing line.
A method's container SHALL be the type or the trait that declares it. Any `pub` visibility SHALL mark a symbol as
exported. An `impl` block SHALL never be exported.

#### Scenario: A method of an impl block

- **WHEN** `impl ParcelStore` spans lines 20 to 80 and declares `pub async fn find` on lines 31 to 44 below an
  attribute on line 30
- **THEN** the map lists `ParcelStore` as an `impl` block from line 20 to line 80
- **AND** it lists `find` as an exported method of `ParcelStore` from line 30 to line 44

#### Scenario: A trait implementation

- **WHEN** a file declares `impl Display for Parcel` and a finding names `Display` or `Parcel`
- **THEN** verification finds the block's range under either name
- **AND** a finding that names `Parcel.fmt` uses the method whose container is `Parcel`

#### Scenario: A trait and its default method

- **WHEN** `pub trait Carrier` declares `fn quote` with a default body
- **THEN** the map lists `Carrier` as an exported trait and `quote` as a method of `Carrier`, each with its own range

### Requirement: A Rust facade's re-exports are its imports

A `pub use`, a `pub mod` and a `mod` declaration SHALL each be an import of the file that declares it. A call whose
path resolves to a selected file through a binding SHALL be listed with that file, its line and the name of the item
that the path imports, never a later segment. A method call on a value of unknown type SHALL list no call.

#### Scenario: A call through a facade

- **WHEN** `crates/store/src/lib.rs` has `mod parcels;` and `pub use parcels::fetch_parcel;`, and a handler in another
  crate calls `store::fetch_parcel(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the library root of `store`, with its line
- **AND** the library root's entry lists `parcels.rs` as an import and `parcels.rs` lists `fetch_parcel` as exported

#### Scenario: An associated function through a facade

- **WHEN** a handler has `use store::Parcel;` and calls `Parcel::new()`, and the facade declares its own `new`
- **THEN** the handler's entry lists a call named `Parcel` on the library root of `store`
- **AND** it lists no call named `new`

### Requirement: A path through a re-exported module reaches the module's file

A Rust path can go through a module that another file of the same batch exports again, brings in with a glob or
declares with a `path` attribute. The reader SHALL list the module's own file as an import of the path's file and
SHALL list the path's call on it. If the module can be in several files, each SHALL be an import. A facade in another
batch SHALL keep the call.

#### Scenario: A module that a facade exports again

- **WHEN** `src/services.rs` has `mod inner;` and `pub use inner::orders as sales;`, and `src/main.rs` calls
  `services::sales::run()`
- **THEN** the entry of `src/main.rs` lists a call named `run` on `src/services/inner/orders.rs`
- **AND** it lists `src/services.rs` and `src/services/inner/orders.rs` as imports

#### Scenario: A module that a prelude brings in

- **WHEN** `src/prelude.rs` has `pub use crate::orders;` and `src/api.rs` has `use crate::prelude::*;` and calls
  `orders::run()`
- **THEN** the entry of `src/api.rs` lists a call named `run` on `src/orders.rs`

#### Scenario: A value of a re-exported module that no path calls

- **WHEN** `src/main.rs` reads `services::orders::LIMIT` through the same facade
- **THEN** its entry lists `src/services/inner/orders.rs` as an import and no call

#### Scenario: A facade in another batch

- **WHEN** `src/main.rs` calls `services::orders::run()` and `src/services.rs` is in another reader batch
- **THEN** the entry of `src/main.rs` lists the call and the import on `src/services.rs`

#### Scenario: Modules that export each other

- **WHEN** two files each export the other's module of one name again
- **THEN** the read ends and the call stays listed once

### Requirement: Rust glob imports and renamed re-exports keep their calls

A bare call under a glob import SHALL be listed against the file of each glob in scope, unless the calling file
declares the name, a `use` imports it or the standard prelude holds it. A call that names a renamed re-export of a
file in the same batch SHALL take the original name and keep the facade's path.

#### Scenario: A glob import

- **WHEN** a file has `use store::*;`, declares `fn helper()` and calls `fetch_parcel(id)`, `Parcel::new()`,
  `helper()` and `Ok(id)`
- **THEN** the file's entry lists the import of the library root of `store` and calls named `fetch_parcel` and
  `Parcel` on it
- **AND** it lists no call for `helper` or `Ok`

#### Scenario: A prelude module two facades deep

- **WHEN** a handler has `use crate::prelude::*;` and calls `fetch_parcel(id)`, `src/prelude.rs` has
  `pub use crate::store::*;` and `src/store/mod.rs` has `pub use self::parcels::fetch_parcel;`
- **THEN** the handler's entry lists a call named `fetch_parcel` on `src/prelude.rs`
- **AND** an incremental read that changes only `src/store/parcels.rs` selects the handler

#### Scenario: A renamed re-export

- **WHEN** a facade has `pub use parcels::fetch_parcel as fetch;` and a handler in the same batch calls
  `store::fetch(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the facade
- **AND** with the facade in another batch the call keeps the name `fetch` and the import of the facade stays

#### Scenario: An item that one file renames twice

- **WHEN** a facade's inline module `inner` exports `fetch_parcel` as `load`, the facade has
  `pub use inner::load as fetch;` and a handler in the same batch calls `store::fetch(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the facade

#### Scenario: A renamed item behind a renamed module

- **WHEN** `api.rs` has `pub use crate::shop::records::save as submit;`, `shop.rs` has
  `pub use crate::store as records;`, `store.rs` has `pub use crate::orders::insert_order as save;` and a program in
  the same batch calls `api::submit()`
- **THEN** the program's entry lists a call named `insert_order` on `api.rs`

### Requirement: Rust macros are read by name and never expanded

The reader SHALL treat a macro invocation as an operation named with its `!` and SHALL NOT expand it. Inside a
macro's tokens a path that starts with `crate`, `self`, `super`, a bound name or a dependency's code name SHALL count
as an import, and as a call to its item if arguments or a `!` follow it. A `mod` declaration there SHALL count as a
module declaration, and the literal path of an `include!` SHALL be an import of that file.

#### Scenario: A query macro in a loop

- **WHEN** a loop awaits `sqlx::query!("select ...").fetch_one(&pool)` for each item
- **THEN** the database subject receives `loopQuery` at the operation

#### Scenario: A crate named only inside a macro

- **WHEN** the only use of `serde_json` in a crate is `serde_json::to_string(&parcel)` inside the tokens of
  `tracing::info!`
- **THEN** the map lists `serde_json` as a resolved package of that file

#### Scenario: A local call inside a macro

- **WHEN** a file has `use crate::store;` and its only use of the module is `println!("{}", store::count())`
- **THEN** the file's entry lists the import of the store module's file and a call named `count` on it
- **AND** `println!("{}", store::LIMIT)` gives the import and no call

#### Scenario: A path in a macro's own body

- **WHEN** a `macro_rules!` body repeats `$( $crate::orders::run(); )*`
- **THEN** the file's entry lists the file of `orders` as an import and a call named `run` on it

#### Scenario: A module declared inside a macro

- **WHEN** `cfg_if!` wraps `mod unix;` and `src/unix.rs` is selected
- **THEN** the declaring file's entry lists `src/unix.rs` as an import

#### Scenario: An included file

- **WHEN** `src/routes.rs` holds `include!("generated/table.rs");` and `src/generated/table.rs` is selected
- **THEN** the entry of `src/routes.rs` lists `src/generated/table.rs` as an import

### Requirement: Rust attributes use what they name

The reader SHALL read the attributes of items, fields, variants, parameters and statements. A path among an
attribute's arguments SHALL count as an import, written as tokens or as text. A text that is one path SHALL count as a
call to its item too. The text of serde's `with` SHALL count as calls to `serialize` and `deserialize` of the module
that it names. The text of a name or a note SHALL count as no use.

#### Scenario: A function that an attribute's text names

- **WHEN** a field has `#[serde(default = "crate::orders::weight")]`
- **THEN** the file's entry lists the file of `orders` as an import and a call named `weight` on it

#### Scenario: A module that serde's with names

- **WHEN** a field has `#[serde(with = "crate::codec")]`
- **THEN** the file's entry lists calls named `serialize` and `deserialize` on the file of `codec`

#### Scenario: A path in a longer text

- **WHEN** a manifest declares `codec` and a field has `#[serde_as(as = "Vec<codec::Weight>")]`
- **THEN** the file's entry lists `codec` as a resolved package and the result holds no call site of `codec`

#### Scenario: A text for people

- **WHEN** an attribute has `note = "crate::orders::run"`, `name = "crate::orders::run"` or a `doc` text that names
  `crate::orders::run`
- **THEN** the file's entry lists no import and no unknown package use for the text

### Requirement: Rust test code inside production files follows the kind's test rule

The reader SHALL apply the Inspection kind's test rule to an item marked `#[cfg(test)]` or `#[cfg(all(test, ...))]`,
to a function marked as a test or a benchmark and to a module file that such a `mod` declares in the same batch.
Every kind SHALL list their declarations. Only Quality SHALL take candidates, package uses, imports and calls from
them. An item marked `#[cfg(any(test, ...))]` SHALL be read as production code.

#### Scenario: A query inside a test module

- **WHEN** a Performance read finds a query in a loop inside `#[cfg(test)] mod tests`
- **THEN** the reader supplies no candidate, import, call or package use from the module
- **AND** the map still lists the module's test functions with their ranges

#### Scenario: Quality reads the test module

- **WHEN** a Quality read finds a test function over the line limit and a helper import inside the same module
- **THEN** the reader supplies `functionStructure` for the function and lists the import

#### Scenario: A module file declared for tests

- **WHEN** `src/store.rs` holds `#[cfg(test)] mod fixtures;`, `src/store/fixtures.rs` queries in a loop and declares
  `mod rows;`, and all three files are in one batch
- **THEN** a Performance read supplies no candidate, import, call or package use from `fixtures.rs` or `rows.rs`
- **AND** the map still lists their declarations, and a Quality read takes everything from both files

#### Scenario: A feature that includes tests

- **WHEN** a function is marked `#[cfg(any(test, feature = "testing"))]`
- **THEN** every kind reads the function as production code

### Requirement: A spent output budget ends the split of a batch

The output budget SHALL be the one limit that ends a split before every failing file is alone. Once eight files have
each passed what is left of the budget alone, no batch SHALL be split again. Each batch still to read SHALL start the
source reader once, and its files SHALL be recorded as unread if their results do not fit. The rule SHALL hold for
every language.

#### Scenario: Results larger than the budget

- **WHEN** a selection of 256 files has an output budget that holds the results of 100
- **THEN** the files that fit are mapped and each other file is recorded as unread
- **AND** no more than eight files that do not fit are read alone

#### Scenario: A file that fits after eight that do not

- **WHEN** eight files each pass the output budget alone and the one file after them fits
- **THEN** that file is mapped and only the eight files are recorded as unread

#### Scenario: One file past the budget

- **WHEN** one file's result alone passes the output budget and the files beside it fit
- **THEN** only that file is recorded as unread

### Requirement: A Rust file says if it holds an unknown package use

A Rust file's map entry SHALL say if the file holds a use that the reader cannot join to a declaration: a path of
two or more names whose first name nothing resolves and is written as a crate or a module, or code that the reader
cannot see. The reader SHALL NOT list such a path as an unresolved import. A first name written as a type SHALL
leave no mark. Test code SHALL leave no mark in a kind that skips tests.

#### Scenario: A crate used by another name

- **WHEN** a manifest declares `md-5` and a file calls `md5::compute(bytes)` with no `use`
- **THEN** the file's entry is marked as holding an unknown package use and lists no unresolved import for the call

#### Scenario: Build script output

- **WHEN** a file holds `include!(concat!(env!("OUT_DIR"), "/parcel.rs"));` or `tonic::include_proto!("parcel");`
- **THEN** the file's entry is marked as holding an unknown package use

#### Scenario: Every path resolves

- **WHEN** every path of a file starts with a bound name, a dependency, a standard library name or a generic
  parameter
- **THEN** the file's entry has no such mark

#### Scenario: A path that starts with a type name

- **WHEN** a file calls `Widget::new()` and nothing in the file declares or imports `Widget`
- **THEN** the file's entry has no such mark

#### Scenario: A macro call that the reader does not scan to its end

- **WHEN** one macro call holds more than 20,000 tokens, or a file includes `../generated/parcel.rs` and the
  selection holds no such file
- **THEN** the file's entry is marked as holding an unknown package use
