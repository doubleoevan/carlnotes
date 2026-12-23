# Spec Delta

## MODIFIED Requirements

### Requirement: Quality reads selected tests for duplicated fixtures and setup

Quality SHALL admit selected tests for duplication and setup. Security SHALL use them only for Secrets in code.
Performance and Tech Stack SHALL exclude test code. Tech Stack SHALL retain eligible test dependency manifests, lock
metadata and configuration. Recognize `test`, `tests` and `__tests__` folders, `.test.` and `.spec.` names, and the
Python and Rust test conventions.

#### Scenario: A test beside its source

- **WHEN** a file is named `cart.test.ts`
- **THEN** Performance and Tech Stack omit it, while Quality and the Security secret scan can inspect it

#### Scenario: A tests folder

- **WHEN** a source file is under a `tests` folder
- **THEN** it follows the same per-kind test rule

#### Scenario: Python tests with their own dependencies

- **WHEN** a workspace includes `tests/helpers.py`, `test_cart.py`, `cart_test.py`, `conftest.py` and
  `tests/requirements.txt`
- **THEN** all four Python files follow the test policy, even when a production module imports one
- **AND** Tech Stack retains the requirements file and excludes test calls

#### Scenario: Rust tests and benchmarks

- **WHEN** a crate includes `tests/api.rs`, `benches/throughput.rs`, `src/store/tests.rs`, `src/cart_test.rs` and
  `src/cart_tests.rs`
- **THEN** all five files follow the test policy, even if a production module declares one
- **AND** Tech Stack retains the crate's `Cargo.toml` with its development dependencies and excludes test calls

#### Scenario: A Rust file named test

- **WHEN** a crate includes `src/commands/test.rs`
- **THEN** the file is production code for every kind

#### Scenario: An inline Rust test module

- **WHEN** a production file ends with a module marked `#[cfg(test)]`
- **THEN** the file stays production code and the module alone follows the per-kind test rule

#### Scenario: A benches folder in another language

- **WHEN** a TypeScript or Python file is under a `benches` folder
- **THEN** it keeps the place it had in every kind's selection, because the `benches` rule reads Rust files alone
- **AND** a Topic with no Rust source selects the same files as before this rule

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source
with its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod`,
Python with a supported project or requirements manifest and Rust with `Cargo.toml`. Unsupported choices SHALL grant
no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains Python source without a governing dependency manifest
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

#### Scenario: A Python workspace

- **WHEN** selected production Python source belongs to a readable `pyproject.toml`, requirements file or Pipfile
  project
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** neither an unrelated sibling manifest nor a lock alone qualifies a workspace

#### Scenario: A Rust crate

- **WHEN** selected production Rust source belongs to a readable `Cargo.toml`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked workspace member reads the workspace root's manifest and lock for its inherited declarations
- **AND** neither an unrelated sibling manifest nor a `Cargo.lock` alone qualifies a workspace

#### Scenario: Rust source with no manifest

- **WHEN** a selection contains Rust source and no `Cargo.toml` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Rust with `Cargo.toml` among the supported choices

## ADDED Requirements

### Requirement: A Rust file is frontend code only if it draws a page or a screen

Frontend rendering and bundle SHALL include a Rust file that uses a library that draws a page or a screen or calls
the browser, and the files that it imports or that import it. A folder name such as `web` or `client` SHALL NOT make
a Rust file frontend code. In any language a manifest, a settings file, a schema, a SQL file or a shell script in
such a folder SHALL count only beside frontend code or a bundler's configuration.

#### Scenario: A Rust backend

- **WHEN** a repository holds a Rust service with a `web` crate, a `client` module, `Lazy::new`, settings and SQL
  files, and no code that draws a page or a screen
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Leptos app

- **WHEN** a repository has a Leptos component, and a `web` folder with a style sheet and an axum handler
- **THEN** Frontend rendering and bundle reads the component and the style sheet and not the handler

#### Scenario: A component that names no library

- **WHEN** a Rust file has only `use super::*;` and writes its markup in `view!`, `html!`, `rsx!` or `slint!`
- **THEN** Frontend rendering and bundle reads it

#### Scenario: Settings beside a page

- **WHEN** a `web` folder holds a TypeScript page, a settings file and a SQL file
- **THEN** Frontend rendering and bundle reads all three

### Requirement: Cargo build output, vendored crates and the Cargo lock are not ordinary source

Every kind SHALL exclude Cargo build output, vendored crates and code that a build script generates, by path alone.
`Cargo.lock` SHALL be excluded from ordinary source. Tech Stack SHALL admit `Cargo.lock` and a Rust toolchain file
only as bounded dependency metadata beside a selected `Cargo.toml`, beside the manifest of its workspace root or at
the repository root.

#### Scenario: A Cargo target folder

- **WHEN** a Rust file is under a `target` folder
- **THEN** it is not inspectable for any kind

#### Scenario: Code that a build script generates

- **WHEN** a build script writes `bindings.rs` under `target/debug/build/parcel-api-1f0c/out/`, or under
  `artifacts/release/build/parcel-api-1f0c/out/` of a renamed target folder
- **THEN** the file is not inspectable for any kind

#### Scenario: Vendored crates

- **WHEN** `cargo vendor` has copied crates under `vendor`
- **THEN** no file under it is inspectable and none of its manifests counts as a workspace

#### Scenario: A generated Rust file by its name

- **WHEN** a file is named `parcel.pb.rs`
- **THEN** it is not inspectable

#### Scenario: The Cargo lock

- **WHEN** a selection holds `Cargo.toml` and `Cargo.lock`
- **THEN** every kind excludes `Cargo.lock` from ordinary source
- **AND** a Tech Stack read uses the lock and `rust-toolchain.toml` as metadata within the metadata size limit

### Requirement: A spent limit on Git attribute checks leaves out only unchecked files

A read SHALL check the paths of a tree against its Git attribute rules within a fixed limit. If the limit is spent, a
path whose rules were all checked SHALL keep its result. Every other path under the rules SHALL be left out and named
as omitted.

#### Scenario: More checks than the limit allows

- **WHEN** a root `.gitattributes` has 2,048 rules for a tree of 2,002 files, which need more than 4,000,000 checks
- **THEN** the selection keeps the source files that were checked, without the generated ones
- **AND** it names each file that was not checked as omitted

### Requirement: A Git attribute pattern matches the files that it matches in Git

A read SHALL apply a `.gitattributes` pattern to the files that Git applies it to. A brace SHALL be an ordinary
character, and a pattern that starts with `!` SHALL be ignored.

#### Scenario: Braces in a pattern

- **WHEN** a `.gitattributes` file has `src/{app,other}.ts linguist-generated`
- **THEN** `src/app.ts` and `src/other.ts` stay inspectable
- **AND** a file whose own name is `src/{app,other}.ts` is left out

### Requirement: Cargo files reach a model with their private addresses masked

For every Inspection kind, `Cargo.toml`, `Cargo.lock` and a `.cargo` folder's config and credentials files SHALL reach
a model, a Fix Prompt and a coverage reason with every registry and git address masked, except a crates.io address
and, for a public repository, a `github.com` repository address. An address with a user name, a query or a fragment
SHALL always be masked. An address in quotes SHALL be masked up to its closing quote. A masked address SHALL keep its
line.

#### Scenario: A private registry with no credential

- **WHEN** a manifest names `https://crates.acme.example/index` as a registry, with no user name, token or query
- **THEN** the model's copy of the file holds a mask in place of the address and the same number of lines
- **AND** this holds for Performance, Security, Quality and Tech Stack

#### Scenario: A password with an apostrophe

- **WHEN** a quoted address has a password with an apostrophe, a space, an angle bracket or an escaped quote
- **THEN** the mask replaces everything up to the closing quote, with no part of the password or the host left
- **AND** an address with an apostrophe is masked whole in a comment and in an old lockfile's key
- **AND** the index credential in a Python package file is masked the same way

#### Scenario: The crates.io index

- **WHEN** `Cargo.lock` gives `registry+https://github.com/rust-lang/crates.io-index` as each package's source
- **THEN** the address stays as written for a public and for a private repository

#### Scenario: A git dependency

- **WHEN** a manifest declares `git = "https://github.com/acme/parcel-kit"` with no user name, query or fragment
- **THEN** the address stays for a public repository and is masked for a private one
- **AND** an `ssh` address, an address with a token and an address with a `?rev=` query are masked for both

#### Scenario: A reader that does not know the visibility

- **WHEN** a prompt is built with no knowledge of whether the repository is public
- **THEN** every git address is masked, as for a private repository

#### Scenario: Another ecosystem's hosts

- **WHEN** another ecosystem passes its own public hosts to the same mask
- **THEN** an address on one of those hosts stays and every other address is masked

### Requirement: Credential settings in a .cargo folder reach a model masked

For every Inspection kind, the value of a registry token, a registry's secret key, a proxy and a key named `value` in a
file of a `.cargo` folder SHALL reach a model masked. A masked value SHALL keep its lines.

#### Scenario: A registry token in a .cargo folder

- **WHEN** `.cargo/config.toml` or `.cargo/credentials.toml` gives a `token` or a `secret-key` as a quoted value
- **THEN** the value is masked for Performance, Security, Quality and Tech Stack
- **AND** so are the value of `CARGO_REGISTRY_TOKEN`, the value of a quoted name that spells `token` with an escape and
  a value with no closing quote
- **AND** a crate with the name `token` keeps its version in `Cargo.toml`

#### Scenario: A token in a table of the env settings

- **WHEN** `.cargo/config.toml` holds a token under the key `value` in the table `[env.CARGO_REGISTRY_TOKEN]`
- **THEN** the token is masked for Performance, Security, Quality and Tech Stack
- **AND** so is the text under `value` in every other table of the env settings

#### Scenario: A proxy in a .cargo folder

- **WHEN** `.cargo/config.toml` gives `proxy = "user:password@proxy.acme.example:8080"`, which has no scheme
- **THEN** the value is masked for Performance, Security, Quality and Tech Stack
