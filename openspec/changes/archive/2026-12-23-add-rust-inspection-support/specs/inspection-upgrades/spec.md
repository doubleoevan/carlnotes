# Spec Delta

## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python and Cargo packages SHALL produce one Tech Stack report. Each
change SHALL identify its own ecosystem, workspace, declaration and registry. An older change with no ecosystem SHALL
still read as npm.

#### Scenario: A mixed repository

- **WHEN** a selection holds a `package.json` workspace and a Go module
- **THEN** the report lists package changes for both
- **AND** a Go package change links `go.mod` and an npm package change links `package.json`

#### Scenario: An older stored package change

- **WHEN** a package change stored before Go support has no ecosystem
- **THEN** every read treats it as npm

#### Scenario: Three ecosystems with overlapping names

- **WHEN** npm, Go and Python dependencies have verified changes in the same selection
- **THEN** keep distinct identities, evidence, call sites and Fix Prompts even if two packages share a name
- **AND** Python rows link to their actual declarations and use PyPI for registry links

#### Scenario: A Rust crate beside the others

- **WHEN** a selection holds a Cargo workspace beside npm, Go or Python workspaces and a crate shares a name with a
  package of another ecosystem
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each
- **AND** a Rust row links its declaration in `Cargo.toml` and uses crates.io for registry links

## ADDED Requirements

### Requirement: Tech Stack reads Cargo dependencies

For a workspace with a `Cargo.toml`, Tech Stack SHALL read direct dependencies from the manifest, with build and
development dependencies and those inherited from the workspace root. It SHALL take each exact installed version
from `Cargo.lock`. With no readable lock, only a requirement of one exact version SHALL give an installed version.
It SHALL look up only a dependency whose declaration names no other source and whose lock entry, if a lock is read,
comes from the crates.io index.

#### Scenario: A direct dependency with a newer release

- **WHEN** a manifest declares `axum = "0.7"`, the lock resolves `0.7.5` from crates.io, crates.io lists `0.8.1`, a
  Rust file calls a function of the crate and the release notes of `0.8.1` name that function
- **THEN** the report holds a package change for the crate with its release evidence, its declaration line and the
  call site
- **AND** the change requires a migration plan, because `0.8.1` is outside the releases that Cargo counts as
  compatible with `0.7.5`

#### Scenario: A dependency inherited from the workspace

- **WHEN** a picked member declares `serde = { workspace = true }` and the root manifest declares the requirement
- **THEN** Tech Stack reads the root manifest and the root lock for that member
- **AND** the package change cites the requirement's line in the root manifest

#### Scenario: Two versions in one lock

- **WHEN** the lock holds two versions of one crate and two members each depend on a different one
- **THEN** each member's row uses the version that the lock names for that member

#### Scenario: Two versions for one package

- **WHEN** a package's lock entry lists `rand 0.8.5` and `rand 0.7.3`, its manifest requires `rand = "0.8"` and its
  development dependencies require `rand_old = { package = "rand", version = "0.7" }`
- **THEN** each declaration takes the listed version that satisfies its own requirement
- **AND** a declaration that no listed version or several listed versions satisfy has a coverage gap and no version

#### Scenario: A dependency renamed in the workspace root

- **WHEN** the workspace root declares `http = { package = "reqwest", version = "0.12" }` under
  `[workspace.dependencies]` and a member declares `http = { workspace = true }`
- **THEN** the member's row is the crate `reqwest`, with the requirement's line in the root manifest
- **AND** Tech Stack looks nothing up for a crate named `http`

#### Scenario: A crate declared in two tables

- **WHEN** a manifest declares `tokio` under `[dependencies]` and `[dev-dependencies]` with one resolved version
- **THEN** the report holds one row for `tokio` with both declarations, and its call sites join

#### Scenario: A transitive dependency

- **WHEN** a crate appears in the lock and in no selected manifest
- **THEN** Tech Stack looks nothing up for it

#### Scenario: A local path dependency

- **WHEN** a manifest declares a dependency with a `path`
- **THEN** Tech Stack treats the crate as local and looks nothing up for it

#### Scenario: A dependency from another source

- **WHEN** a dependency has a `git` url or a named registry, or the lock resolves it from a source other than the
  crates.io index
- **THEN** Tech Stack looks nothing up for it
- **AND** it lists a coverage gap that says why and holds no address

#### Scenario: A patched crate

- **WHEN** the workspace redirects a crate with `[patch]` or `[replace]`
- **THEN** Tech Stack looks nothing up for it and lists a coverage gap that says the workspace replaces it

#### Scenario: No lock or a range with no resolution

- **WHEN** a workspace has no `Cargo.lock`, or its lock is over the metadata size limit
- **THEN** only a requirement of one exact version gives an installed version
- **AND** every other dependency has a coverage gap, and no claim uses a guessed version

### Requirement: Rust recommendations require verifiable releases and uses

Tech Stack SHALL check eligible public crates on crates.io. It SHALL never recommend a yanked release, a release
published after the Inspection's time or a release that needs a newer Rust version than the project declares. It
SHALL take release evidence from the crate's own repository for the exact crate and version. Every reported action
SHALL have a Fix Prompt. The Inspection SHALL never edit dependencies or test patches.

#### Scenario: A usable release

- **WHEN** a newer compatible release documents a feature above the installed version and the pinned code calls the
  affected API through a renamed dependency
- **THEN** cite the release, the declaration, the exact call site and the supported target in an adoption action
- **AND** distinguish the recommended target from a newer stable release that needs a newer Rust version

#### Scenario: A yanked release

- **WHEN** the latest release of a crate is yanked
- **THEN** Tech Stack never recommends it and treats it as a retracted release

#### Scenario: A release note that names part of a path

- **WHEN** a note names `Valve::open` and the pinned code calls `valves::Valve::open` of the same crate
- **THEN** the note counts for that call site
- **AND** a note that names `open` alone does not count for it

#### Scenario: A repository that releases several crates

- **WHEN** a crate's repository tags releases for sibling crates with the same version number
- **THEN** only a release named for this crate counts as its evidence
- **AND** a bare version tag counts only if a manifest at that tag names this crate and that version

#### Scenario: Replacement or review

- **WHEN** the author yanks the installed release of a direct dependency
- **THEN** propose replacement only with verified usage and a viable compatible alternative
- **AND** otherwise retain a supported review at the declaration, including for a build tool with no call site

#### Scenario: Missing proof

- **WHEN** only a crate description, a sibling crate's release or a use whose name does not map to the declaration is
  available
- **THEN** withhold the unsupported action, identify the evidence gap and keep independently verified changes

#### Scenario: The project names no Rust version

- **WHEN** neither the toolchain file nor the manifest names a Rust version
- **THEN** a release's required Rust version excludes nothing
- **AND** the Fix Prompt states that requirement and that the package names no Rust version

#### Scenario: A Rust version with two parts

- **WHEN** the project is on Rust `1.85.0` and a release requires Rust `1.85`
- **THEN** the release is eligible, because both versions are compared with three parts

#### Scenario: A toolchain and a declared Rust version

- **WHEN** the toolchain file names `1.88` and the manifest declares `rust-version = "1.80"`
- **THEN** a release that requires Rust `1.85` is not recommended, because the lower version applies
- **AND** a folder that holds both `rust-toolchain` and `rust-toolchain.toml` takes its version from
  `rust-toolchain`, as rustup does

#### Scenario: Fix guidance names Cargo commands

- **WHEN** a member opens a Rust package change's Fix Prompt for a crate installed at `0.7.5`
- **THEN** it names the requirement's line in `Cargo.toml`, `cargo update -p <crate>@0.7.5 --precise <version>`,
  `cargo check`, `cargo test` and the cited file and line
- **AND** if the requirement does not allow the recommended version, it says to change the requirement first

### Requirement: A crate release that Cargo counts as incompatible requires a migration plan

A recommended crate release SHALL count as a breaking change that requires a migration plan if it changes the first
number of the installed version that is not zero, as Cargo's own compatibility rule does. A version's build part
SHALL take no part in a comparison of crate versions.

#### Scenario: A release that Cargo counts as breaking

- **WHEN** the installed version is `0.12.4` and the recommended release is `0.13.0`, or the installed version is
  `1.2.3` and the recommended release is `2.0.0`
- **THEN** the package change requires a migration plan
- **AND** a release from `0.12.4` to `0.12.5` or from `1.2.3` to `1.3.0` requires none by this rule

#### Scenario: A version with a build part

- **WHEN** the lock lists `0.4.72+curl-8.6.0` for a crate that a manifest requires as `"0.4"`
- **THEN** the version satisfies the requirement and the crate has no gap for a missing version

### Requirement: A private repository sends only proven public crate names

For a private repository, Tech Stack SHALL look a crate up only with independent proof that the crate and its locked
version are public. The repository's own manifest and lock SHALL NOT count as proof. It SHALL send no request that
reveals the name, including a request to establish public status. It SHALL never send a credential or a private
registry's address to a registry or a model.

#### Scenario: A crate with no proof

- **WHEN** a private repository's lock resolves a crate from crates.io and no independent record shows that version
  as public
- **THEN** Tech Stack sends no request that names the crate
- **AND** the report has a safe coverage reason that says the crate version was not confirmed as public

#### Scenario: A crate version already known as public

- **WHEN** crates.io returned the same crate, version and checksum during the read of a public repository
- **THEN** Tech Stack looks the crate up for the private repository

#### Scenario: A mirror that serves an internal crate

- **WHEN** a replaced source makes the lock list an internal crate as a crates.io package
- **THEN** no request names the internal crate

#### Scenario: A replacement crate

- **WHEN** a recommendation for a private repository would name a replacement crate with no proof that it is public
- **THEN** Tech Stack withholds the replacement and sends no request that names it

#### Scenario: A registry address with a credential

- **WHEN** a Cargo manifest or a Cargo configuration file holds a registry url with a token
- **THEN** no registry receives the url or the token
- **AND** no model prompt holds them, and no coverage reason shows the address

#### Scenario: A plain private registry address

- **WHEN** a private repository's `Cargo.lock` names `registry+https://crates.acme.example/index` with no credential
- **THEN** no model prompt, Fix Prompt or coverage reason holds that address

#### Scenario: A public repository

- **WHEN** a public repository depends on a crate that its lock resolves from crates.io
- **THEN** Tech Stack looks the crate up

### Requirement: A TOML file cannot hold the worker

An Inspection SHALL refuse a repository's TOML file before the parse if one of its tables has so many keys that the
parse would stop the worker's other work. This SHALL apply to the files of Cargo, a Rust toolchain, uv, Poetry and
Pipenv, and to a manifest at a release tag. A refused file SHALL count as a file that could not be read, and the
Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `Cargo.lock` of 2,000,000 bytes holds every key in one table
- **THEN** no parse of the file starts, and its crates have the gaps of a workspace with no readable lock
- **AND** the report publishes with every other change

#### Scenario: A large real lock

- **WHEN** a lock lists 3,000 packages in a format of Cargo, uv or Poetry, an old format included
- **THEN** Tech Stack reads the installed versions from it

### Requirement: Every worker process shares one crates.io request rate

All worker processes together SHALL send crates.io at most one request a second, each retry included. A request SHALL
wait for its turn as long as it takes. The wait SHALL fail no lookup, SHALL take no time from the lookup's retries and
SHALL NOT restart the Inspection. If Redis cannot be reached, each process SHALL keep the rate for its own requests.

#### Scenario: Inspections in several processes

- **WHEN** Inspections in several worker processes look crates up at the same time
- **THEN** the requests of all of them start at least one second apart, each retry included

#### Scenario: A long wait for a turn

- **WHEN** a lookup waits longer for its turn than its retries have time
- **THEN** it still sends its request and can still retry it, with no coverage gap for the wait

#### Scenario: Redis cannot be reached

- **WHEN** Redis cannot be reached while Rust lookups run
- **THEN** each process sends at most one request a second and no lookup fails for that reason

#### Scenario: Redis comes back

- **WHEN** Redis can be reached again after a process sent a request without it
- **THEN** the process's next request starts at least one second after that one
- **AND** it takes its turn from the rate that all processes share

### Requirement: crates.io outages leave a report

crates.io reads SHALL retry transient failures under the same rules as other registry reads. After the retries are
exhausted the Inspection SHALL keep verified work, record a coverage gap for each affected crate and finish the
report, Fix Prompts, episode, film and single email through normal publication.

#### Scenario: A lookup recovers

- **WHEN** crates.io fails once and then responds
- **THEN** the crate's package changes appear with no coverage gap

#### Scenario: crates.io stays down

- **WHEN** every crates.io request exhausts its retries and an npm, Go or Python change has evidence
- **THEN** publish the supported action with its Fix Prompt and mark Rust coverage incomplete
- **AND** each later crate gets the same coverage gap with no further wait, and no successful step is charged twice

#### Scenario: crates.io does not list a crate

- **WHEN** crates.io responds that a crate does not exist
- **THEN** the crate has a coverage gap and no retry

#### Scenario: crates.io returns a crate of another spelling

- **WHEN** the project declares `serde-json` and crates.io returns the metadata of `serde_json`
- **THEN** the declared crate has the same coverage gap as a crate that crates.io does not list

#### Scenario: GitHub refuses a read for the request rate

- **WHEN** GitHub refuses the read of one crate's repository for the request rate past the read's retries
- **THEN** each crate of another repository keeps what crates.io verified, with a coverage gap and no GitHub request,
  until a minute has passed
- **AND** after that minute the next repository is read again

#### Scenario: A response in an unexpected shape

- **WHEN** crates.io responds with a body that lacks the expected fields or passes the size limit
- **THEN** that crate has a coverage gap and every other crate is still checked

#### Scenario: No subject finishes

- **WHEN** a Rust-only outage leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge
