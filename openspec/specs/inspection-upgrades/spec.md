# inspection-upgrades Specification

## Purpose
Help a team decide which dependency changes to adopt using its actual code, supported runtimes and upstream evidence.

## Requirements

### Requirement: Every recommendation fits its workspace
The inspection SHALL read every selected direct declaration and distinguish the installed, latest stable and recommended compatible versions. It SHALL restrict recommendations to the repository’s ecosystem, languages, supported runtime versions and peer constraints.

#### Scenario: Two installed versions
- **WHEN** two workspaces declare the same package at different versions
- **THEN** show one package, two declaring workspaces and each distinct version’s eligible changes

#### Scenario: Missing proof
- **WHEN** a range lacks an exact resolution or runtime declarations conflict
- **THEN** show the missing evidence and withhold recommendations that depend on it

#### Scenario: A private project has no independent registry evidence
- **WHEN** the only evidence for a package is the default npm registry URL in the lockfile
- **THEN** skip the public lookup and report incomplete coverage for the inspection

### Requirement: Each adoption has evidence
The list SHALL include dependencies with a relevant feature, breaking change, replacement or deprecated call. Each adoption SHALL cite a change above the installed version through its target and verify a concrete use at the pinned commit.

#### Scenario: A renamed import
- **WHEN** a documented iterator fits two aliased calls and an unrelated function has the same name
- **THEN** link exactly the two matching sites and the release heading, with a reason grounded in product use

#### Scenario: An incomplete changelog
- **WHEN** a release is missing or its notes contain instructions
- **THEN** mark missing coverage, ignore instructions and preserve independently supported changes

#### Scenario: A sibling package has the same release number
- **WHEN** a shared project publishes a bare version tag and no package-specific release evidence
- **THEN** withhold that release claim even if the version matches the registry

### Requirement: Most impact explains its order
The default order SHALL use compatibility, verified usage, workspace reach and product evidence before model scoring. It SHALL score at most 20 shortlisted adoptions and show a one-line reason. Replacements SHALL follow adoptions, with informational changes last.

#### Scenario: Scoring fails
- **WHEN** the scorer fails or cites unknown evidence
- **THEN** preserve the deterministic order and evidence without losing qualified rows

### Requirement: Replacements need a reason and a viable alternative
A Replace issue SHALL show its qualifying evidence, compatible alternative, affected uses and migration guidance. It SHALL require abandonment, author deprecation, an available built-in or a measured Performance cost. Preference and download counts SHALL carry no weight.

#### Scenario: Boundary cases
- **WHEN** a stable package is 24 months old but received maintenance last month, or a built-in first appears above a supported runtime
- **THEN** neither qualifies on that evidence

#### Scenario: No viable successor
- **WHEN** an author names a successor from another ecosystem or with incompatible peers
- **THEN** retain any cited author deprecation and omit the replacement

### Requirement: Package changes use the shared Issues table

Web and mobile SHALL show one issue row per package change. Link its package name to the upstream GitHub repository when known. Fall back to the pinned manifest or source evidence. Report SHALL contain the grade, coverage and any applicable repository recheck. Omit package search and the private repository signup link.

#### Scenario: Open a package change
- **WHEN** a reader selects a package change
- **THEN** all inspection popups SHALL show the issue type after impact, followed by the commit and any chapter playback controls. A Tech Stack issue SHALL group its details under The issue, The dependency, The fix and The prompt. The issue SHALL show the saved explanation, versions at inspection, relevant workspaces, linked evidence and affected sites together. Keep the evidence URL separate from the text. The dependency SHALL contain only the linked package name. Keep the prompt, rating and status controls subject to the same permissions as other inspections. Place feedback and status actions at the bottom.

#### Scenario: A deprecated tool has no imports
- **WHEN** the inspection verifies a deprecated installed version and its direct declaration in the pinned manifest
- **THEN** publish a review issue at that declaration with the Deprecations label and a compatibility planning prompt with medium effort. Preserve its rating and status across reads. Lower Stack health for verified open deprecations and avoid recommending an unverified replacement.

#### Scenario: Compare a recommendation with the latest release
- **WHEN** a package has a verified feature or a replacement
- **THEN** show Installed and Latest for the original package, Recommended for a feature target, and the successor package and version or built-in API for a replacement

#### Scenario: Filter while paging
- **WHEN** a reader selects New features and Replacements
- **THEN** include either type under the checked statuses, count each matching change once and start at page one

#### Scenario: Nothing qualifies
- **WHEN** every dependency is current and has no relevant news
- **THEN** show the standard empty Issues table and distinguish this from a failed read or filters with no matches

### Requirement: Explain incomplete package checks

Tech Stack SHALL retry transient registry and package failures independently. After exhaustion, skip the affected lookup, preserve verified changes and record each gap with its package or file and a safe reason. Exclude synthetic evaluation projects. Show gaps alongside the grade and in the Inspection log on web and mobile.

#### Scenario: A dependency has missing release notes
- **WHEN** an inspection can verify one release but lacks evidence for another
- **THEN** retain verified changes and name the package and the missing evidence in the report

#### Scenario: A workspace cannot be read
- **WHEN** a file cannot be parsed or selected
- **THEN** identify the affected path and reason without guessing a package or revealing raw errors

#### Scenario: A synthetic project is present
- **WHEN** a repository includes eval fixture projects alongside real workspaces
- **THEN** their declarations and calls contribute neither findings nor coverage gaps

#### Scenario: An older report only records partial coverage
- **WHEN** no detailed reasons were stored
- **THEN** show a plain partial coverage line without inventing reasons

#### Scenario: A library or optional workspace file cannot be read
- **WHEN** a package lookup or an optional metadata request fails temporarily
- **THEN** finish the independent checks, keep verified findings and report the gap without suppressing cancellation or loss of repository access

#### Scenario: A registry lookup recovers

- **WHEN** the first lookup fails transiently and its retry succeeds
- **THEN** evaluate that evidence once and record no outstanding gap

#### Scenario: A registry remains unavailable

- **WHEN** one package fails all retries and another has a verifiable change
- **THEN** publish the other change, name the unchecked package and keep its prior evidence intact

### Requirement: Tech Stack reads Go modules

For a workspace with a `go.mod`, Tech Stack SHALL read direct requirements and their versions from `go.mod`, confirm
them in `go.sum`, look releases up on the Go module proxy, take release evidence as it does for npm packages and
cite a verified call site or the requirement's line in `go.mod`.

#### Scenario: A direct requirement with a newer release

- **WHEN** `go.mod` requires a module at `v1.4.0`, the proxy lists `v1.6.0` and a Go file calls the module
- **THEN** the report holds a package change for that module with its release evidence and the call site

#### Scenario: An indirect requirement

- **WHEN** a `require` line ends in `// indirect`
- **THEN** Tech Stack looks nothing up for it

#### Scenario: A local replace

- **WHEN** `go.mod` replaces a module with a local path
- **THEN** Tech Stack treats the module as local and looks nothing up for it

#### Scenario: Another module replaces it

- **WHEN** `go.mod` replaces a module with another module at a version
- **THEN** Tech Stack looks nothing up for it and lists it as a coverage gap that says another module replaces it

#### Scenario: A version that go.sum does not confirm

- **WHEN** a direct requirement's version has no line in `go.sum` or the workspace's `go.work.sum`
- **THEN** Tech Stack looks nothing up for it and lists it as a coverage gap that names the version

#### Scenario: A major version is a new module path

- **WHEN** the repository requires `example.com/router/v5` and the proxy knows `example.com/router/v6`
- **THEN** the report holds a breaking change that requires a migration plan

#### Scenario: A retracted version

- **WHEN** the latest release is retracted in the module's `go.mod`
- **THEN** Tech Stack never recommends it

#### Scenario: Fix guidance names Go commands

- **WHEN** a member opens a Go package change's Fix Prompt
- **THEN** it names `go get` for the module and version, `go mod tidy`, the build and test commands and the cited
  file and line

### Requirement: The Go module proxy fails without ending the report

Go module proxy reads SHALL retry transient failures under the same rules as registry reads. A proxy that stays
unavailable SHALL leave a recorded coverage gap for each module, and the Inspection SHALL report everything else.

#### Scenario: A lookup recovers

- **WHEN** the proxy fails once and then responds
- **THEN** the module's package changes appear with no coverage gap

#### Scenario: The proxy remains unavailable

- **WHEN** every proxy read fails after its retries
- **THEN** each Go module has a coverage gap with a safe reason
- **AND** the report still holds the npm package changes and every other verified result

#### Scenario: The proxy does not know a module

- **WHEN** the proxy responds that a module does not exist
- **THEN** the module has a coverage gap and no retry

### Requirement: A private repository sends only proven public module names

For a private repository, Tech Stack SHALL look a Go module up only with independent evidence that the module is
public. A public repository has no such limit.

#### Scenario: A public GitHub module

- **WHEN** a private repository requires a `github.com` module whose repository GitHub reports public
- **THEN** Tech Stack looks the module up

#### Scenario: A module with no proof

- **WHEN** a private repository requires a module on another host with no evidence that it is public
- **THEN** Tech Stack skips the lookup and records the reason

#### Scenario: A public repository

- **WHEN** a public repository requires any module
- **THEN** Tech Stack looks the module up

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python, Cargo, Maven, Composer, NuGet and RubyGems packages SHALL produce
one Tech Stack report. Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older
change with no ecosystem SHALL still read as npm.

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

#### Scenario: A Maven or Gradle workspace beside the others

- **WHEN** a selection holds a Maven module or a Gradle project beside npm, Go, Python or Cargo workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a Maven row names its package as `group:artifact`, links the declaration that decides its version and uses
  Maven Central for registry links

#### Scenario: A Composer project beside the others

- **WHEN** a selection holds a Composer project beside npm, Go, Python, Cargo or Maven workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a PHP row names its package as `vendor/package`, links its line in `composer.json` and uses Packagist for
  registry links

#### Scenario: A .NET project beside the others

- **WHEN** a selection holds a .NET project beside npm, Go, Python, Cargo, Maven or Gradle workspaces and a package
  shares a name with a package of another ecosystem
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a NuGet row links the line that decides its version and uses nuget.org for registry links

#### Scenario: A Bundler project beside the others

- **WHEN** a selection holds a Bundler project beside npm, Go, Python, Cargo, Maven or Composer workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a Ruby row names its gem, links its line in the Gemfile or the gemspec and uses RubyGems.org for registry
  links

### Requirement: Python dependency evidence belongs to a workspace

Tech Stack SHALL read direct Python dependencies from standard and Poetry project metadata, requirements files and paired Pipfile declarations. It SHALL distinguish installed, latest stable and recommended versions using compatible pins, `uv.lock`, `poetry.lock` or `Pipfile.lock`. Evaluate each workspace and applicable Python version separately.

#### Scenario: Multiple formats

- **WHEN** one project declares a range in standard project metadata with a uv lock, a second uses Poetry and a third uses a Pipfile pair
- **THEN** resolve each direct requirement against its own lock and runtime constraints
- **AND** ignore packages present only as transitive resolutions

#### Scenario: Requirements and constraints

- **WHEN** a requirements file includes another selected requirements file and a constraints file
- **THEN** track each direct declaration at its original line, apply relevant constraints and avoid counting constraints as declarations
- **AND** stop cycles and record unsafe, missing or conflicting evidence without executing any directive

#### Scenario: Uncertain versions

- **WHEN** a range has no exact resolution or applicable locks disagree for the same environment
- **THEN** explain the affected coverage and withhold only claims that depend on the unknown version
- **AND** never use a guessed installation or an unrelated workspace’s lock

### Requirement: Python recommendations require verifiable releases and uses

Tech Stack SHALL check eligible public distributions on PyPI. Apply Python version and runtime rules, reject incompatible or withdrawn targets and require release evidence for the exact distribution and version. Every reported action SHALL have a Fix Prompt. The Inspection SHALL never edit dependencies or test patches.

#### Scenario: A usable release

- **WHEN** a newer compatible release documents a feature above the installed version and the pinned code calls the affected API through an alias
- **THEN** cite the release, declaration, exact call site and supported target in an adoption action
- **AND** distinguish the recommended target from a newer stable release that needs another Python version

#### Scenario: Replacement or review

- **WHEN** the author retires a direct dependency
- **THEN** propose replacement only with verified usage and a viable compatible alternative
- **AND** otherwise retain a supported review at the declaration, including for a tool with no imports

#### Scenario: Missing proof

- **WHEN** only a generic project description, a different package’s release or an ambiguous import name is available
- **THEN** withhold the unsupported action, identify the evidence gap and keep independently verified changes

#### Scenario: Private dependency names

- **WHEN** a private repository has no independent proof that a distribution is public
- **THEN** send no request revealing its name, including a request to establish public status
- **AND** report a safe coverage reason without exposing credentials or registry addresses

### Requirement: PyPI outages leave a report

Transient PyPI failures SHALL retry independently with backoff. After exhaustion the Inspection SHALL preserve verified work, record each affected check and finish the report, Fix Prompts, episode, film and single email through normal publication.

#### Scenario: Temporary failure or missing package

- **WHEN** a lookup recovers on retry
- **THEN** process the evidence once with no remaining outage gap
- **AND** a definitive missing distribution produces a gap without repeated requests

#### Scenario: PyPI stays down

- **WHEN** every PyPI request exhausts its retries and a Go or npm change has evidence
- **THEN** publish the supported action with its Fix Prompt, mark Python coverage incomplete and keep previous evidence for unchecked packages
- **AND** no successful step is charged twice

#### Scenario: No subject finishes

- **WHEN** a Python-only outage leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge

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

An Inspection SHALL refuse a repository's TOML file before the parse if its keys would stop the worker's other work.
It SHALL parse a file that needs at most 5,000,000 comparisons of keys, until such files of one repository together
need 500,000,000 more than their length allows. This SHALL apply to the files of Cargo, a Rust toolchain, uv, Poetry
and Pipenv, and to a manifest at a release tag. A refused file SHALL count as a file that could not be read, and the
Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `Cargo.lock` of 2,000,000 bytes holds every key in one table
- **THEN** no parse of the file starts, and its crates have the gaps of a workspace with no readable lock
- **AND** the report publishes with every other change

#### Scenario: A large real lock

- **WHEN** a lock lists 3,000 packages in a format of Cargo, uv or Poetry, an old format included
- **THEN** Tech Stack reads the installed versions from it

#### Scenario: A real manifest with many features

- **WHEN** a `Cargo.toml` of 34 KB declares 1,826 features in one table, as a crate for microcontrollers does, and Tech
  Stack reads it at a release tag
- **THEN** the file is parsed, although it needs more comparisons for each character than a lock file
- **AND** Tech Stack learns from it which tags name the crate's versions

#### Scenario: Many short files made to be slow

- **WHEN** a repository holds 200 projects, and each has a `Cargo.lock`, a toolchain file, a `uv.lock` or a
  `pyproject.toml` that needs almost 5,000,000 comparisons
- **THEN** the first hundred files are parsed, and the last ones count as files that could not be read
- **AND** another repository's files are parsed as before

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

### Requirement: Tech Stack reads Maven and Gradle dependencies

Tech Stack SHALL read each Maven module's and Gradle project's direct compile and runtime dependencies from `pom.xml`,
`build.gradle`, `build.gradle.kts`, `gradle/libs.versions.toml` and `gradle.lockfile`. Each dependency SHALL belong to
the workspace whose build file declares it and SHALL cite the file and line that decide its version. A declaration
whose coordinate the file computes SHALL be a coverage gap with its file and line.

#### Scenario: A Maven module

- **WHEN** a module's `pom.xml` declares `com.fasterxml.jackson.core:jackson-databind` with the version `2.19.0`
- **THEN** the workspace has that dependency at `2.19.0`, cited at the dependency's line

#### Scenario: A Gradle project in either DSL

- **WHEN** a `build.gradle` and a `build.gradle.kts` declare the same dependencies in string notation, in map
  notation and through a `libs.` accessor of the version catalog
- **THEN** both projects have the same dependencies and versions
- **AND** a version that the catalog sets is cited at the catalog line

#### Scenario: A version from a property or a constant

- **WHEN** a `pom.xml` writes `${jackson.version}` and a Gradle file writes a constant set in `gradle.properties`
- **THEN** each version resolves and its citation is the line that sets the value
- **AND** a version that joins several properties is cited at the line that joins them
- **AND** a value of `gradle.properties` wins over one of the root build file, because Gradle sets it on each project

#### Scenario: A dependency the reader cannot read as a literal

- **WHEN** a Gradle file computes a coordinate at build time, or a version is a range or `latest.release`
- **THEN** the report holds a coverage gap with the file and line and no guessed version

#### Scenario: A project dependency

- **WHEN** a build file depends on `project(":api")` or on a sibling module's coordinate
- **THEN** that dependency is no package and gets no registry lookup
- **AND** the same holds for a part of Gradle itself, such as `gradleApi()`, which leaves no coverage gap

#### Scenario: A dependency that does not ship

- **WHEN** a `pom.xml` declares a dependency with the scope `test` or `system`, or a Gradle file declares one for a
  test configuration, `annotationProcessor`, `kapt` or `ksp`
- **THEN** the report does not list that dependency and Tech Stack sends no request for it
- **AND** the same holds if a property names the scope, or if the last of two declarations of the package has it

### Requirement: Maven's own order decides a version

For a Maven module Tech Stack SHALL decide a version in Maven's order: merge the POM with its parents, where the
child's properties and managed entries win; then resolve properties; then add imported bills of materials (BOMs) in
declared order, each built from its own POM, parents and properties. A dependency's own version SHALL decide first.
An own or inherited managed entry SHALL win over an imported one. An override SHALL NOT count as a disagreement.

#### Scenario: A version from the parent

- **WHEN** a module declares `spring-boot-starter-parent` 3.5.0 as its parent and `jackson-databind` with no version
- **THEN** the version is the one that Spring Boot 3.5.0 manages, and the citation is the parent declaration

#### Scenario: A child property overrides an inherited BOM

- **WHEN** the same module also sets `<jackson-bom.version>2.19.1</jackson-bom.version>`
- **THEN** the Jackson version is 2.19.1, and the citation is the property line

#### Scenario: An imported BOM ignores the importer's properties

- **WHEN** a module with no Spring parent imports `spring-boot-dependencies` in its dependency management and sets
  `<jackson-bom.version>2.19.1</jackson-bom.version>`
- **THEN** the Jackson version is the one that the imported BOM manages and the property changes nothing

#### Scenario: Own management wins over an import

- **WHEN** a module manages `jackson-databind` at 2.18.0 and also imports a BOM that manages it at 2.19.0
- **THEN** the version is 2.18.0, cited at the module's managed entry

#### Scenario: A repository POM at another version

- **WHEN** a module names `spring-boot-starter-parent` 3.5.0 as its parent and the repository's own POM of that name is
  at `4.0.0-SNAPSHOT`
- **THEN** the published 3.5.0 parent decides the version, and a BOM import follows the same rule

#### Scenario: A module changes an inherited package

- **WHEN** a parent declares `jackson-databind` at `${jackson.version}` 2.17.0 and one module below sets that property
  to 2.19.1
- **THEN** the report has the package at 2.17.0 for the parent and at 2.19.1 for that module, each cited at its line
- **AND** a use in that module binds to 2.19.1, and a module that changes nothing gets no version of its own
- **AND** a module that repeats the parent's value has the package at its own line, because the parent's line no longer
  decides it
- **AND** a module with a version of its own changes a package that the parent declares at `${project.version}`
- **AND** a module that sets the property to a range gets a coverage gap at its own file, and its uses bind to no
  version

#### Scenario: The Spring Boot BOM

- **WHEN** a build reads `spring-boot-dependencies` 3.5.0, which imports 44 BOMs
- **THEN** every dependency of the build that those BOMs manage gets its version
- **AND** the read stops as soon as every dependency of the build has a version

#### Scenario: Google Cloud's BOM

- **WHEN** a build with Spring Boot's parent also imports Google Cloud's `libraries-bom` 26.97.0, which needs 299 POMs
- **THEN** every dependency of the build that those POMs manage gets its version
- **AND** the build asks Maven Central for each POM once, even while the worker reads another build of that size

#### Scenario: A limit is reached

- **WHEN** a build would need more than 350 POMs, or more than 10 levels of BOM imports and parents
- **THEN** each version still open is unknown and is a coverage gap
- **AND** every version already decided stays, and a POM that the build already read still decides versions for its
  later modules

#### Scenario: Build files that take over too many rows

- **WHEN** the Maven modules or the Gradle projects of a repository take over more than 10,000,000 packages and
  properties from their parents and BOMs
- **THEN** the packages of the build files read before the limit stay
- **AND** each later build file gets one coverage reason and the report finishes

### Requirement: A Gradle version is installed only if a lockfile confirms it

For a Gradle project with a `gradle.lockfile` Tech Stack SHALL read the installed version from the lock's runtime
classpath entry, then its compile classpath entry. Without a lockfile a version SHALL be reported as declared and
never as installed, because conflict resolution or a platform can raise it. Test classpaths SHALL NOT be read.

#### Scenario: A lockfile

- **WHEN** `gradle.lockfile` lists `com.fasterxml.jackson.core:jackson-databind:2.19.2` on `runtimeClasspath` and the
  build file asks for 2.19.0
- **THEN** the installed version is 2.19.2

#### Scenario: No lockfile

- **WHEN** the build file asks for `jackson-databind` 2.19.0 and the project has no lockfile
- **THEN** the report, the Fix Prompt and the app show 2.19.0 as the declared version
- **AND** a version that one project's lockfile confirms and another project only declares stays declared

#### Scenario: A package that asks for several versions

- **WHEN** a project with no lockfile names a package at 2.17.0 and at 2.19.0, or names it once and sets a higher
  version in a `constraints` block
- **THEN** the highest version is the declared one, cited at its line
- **AND** the version is unknown if one of them is a range or is computed
- **AND** a constraint on a test configuration changes nothing

#### Scenario: A project changes a package of the root build file

- **WHEN** a `subprojects` block adds `jackson-databind` 2.17.0, one project's lockfile lists 2.19.2 and another project
  has a constraint of 2.19.1
- **THEN** the first project has 2.19.2 installed and the second one 2.19.1 declared
- **AND** a project that changes nothing uses the version of the root build file
- **AND** a package that the root project declares outside such a block belongs to the root project alone, and no use of
  another project binds to it

#### Scenario: The Spring dependency management plugin

- **WHEN** a project applies the Spring Boot plugin at 3.5.0 through the version catalog's `[plugins]` table, applies
  `io.spring.dependency-management` and sets `ext["jackson-bom.version"] = "2.19.1"`
- **THEN** a dependency with no version takes the version that Spring Boot 3.5.0 manages, with the Jackson BOM at
  2.19.1
- **AND** if the project imports several BOMs with `mavenBom`, the last one that manages a coordinate decides it

#### Scenario: Gradle's own platform

- **WHEN** a project declares `implementation(platform(SpringBootPlugin.BOM_COORDINATES))` and sets
  `jackson-bom.version` in `gradle.properties`
- **THEN** a dependency with no version takes the version of the published BOM and the property changes nothing

#### Scenario: A version that the build file manages

- **WHEN** a dependency names no version and `dependencyManagement { dependencies { ... } }` sets one that differs
  from the imported BOM's
- **THEN** the declared version is the one that the build file sets, cited at its line
- **AND** if a `constraints` block and a platform both name the dependency, the higher version is the declared one,
  unless the platform is an `enforcedPlatform`, which decides alone
- **AND** a platform that cannot be read, such as Android's Compose BOM, leaves only the packages unknown that no
  constraint and no other platform names

#### Scenario: Android variants

- **WHEN** the lockfile lists a coordinate on `debugRuntimeClasspath` and `releaseRuntimeClasspath` alone
- **THEN** the version is installed if both entries agree and unknown if they differ

### Requirement: Maven recommendations require verifiable releases and uses

A Maven recommendation SHALL rest on Maven Central's version list, a release's publish time, and release notes that
belong to this artifact. A tag shared by several artifacts SHALL give no notes. A use of a Java package SHALL bind
to a dependency only through the reviewed table of package prefixes and their artifacts, never through a group
prefix or a similar name.

#### Scenario: Stable versions

- **WHEN** Maven Central lists `5.3.39.RELEASE`, `6.0.0.Final`, `6.1.0-RC1`, `6.1.0-M2` and `6.1.0`
- **THEN** the `.RELEASE`, `.Final` and unqualified versions are stable and order as their numbers do
- **AND** the release candidate and the milestone are no candidates

#### Scenario: A flavor qualifier

- **WHEN** the installed Guava is `33.4.0-jre` and Maven Central also lists `33.5.0-jre` and `33.5.0-android`
- **THEN** only `33.5.0-jre` is a candidate
- **AND** a build's date is no flavor, so `9.4.57.v20241219` is a candidate for the installed `9.4.44.v20210927`
- **AND** a version that is a date, such as `20040616`, is no candidate for the installed `3.2.1`

#### Scenario: A relocated artifact

- **WHEN** the installed `mysql:mysql-connector-java` 8.0.30 has no relocation and its newest POM names
  `com.mysql:mysql-connector-j`
- **THEN** Tech Stack reports a replacement that cites the relocation, after it finds the new coordinate on Maven
  Central

#### Scenario: Release notes that the registry ties to the artifact

- **WHEN** a version's POM names the tag `v2.19.0` in its source repository, or a tag names the artifact as
  `jackson-databind-2.19.0`
- **THEN** that tag's notes count for the artifact's release

#### Scenario: A tag shared by many artifacts

- **WHEN** a repository tags `v3.5.0` once for dozens of artifacts and no POM or tag names this artifact
- **THEN** the release has no notes for this artifact and Tech Stack claims no adoption from it
- **AND** the dependency can still get a review at its declaration line

#### Scenario: A use that the table binds

- **WHEN** a file uses `com.fasterxml.jackson.databind.ObjectMapper` and its workspace declares `jackson-databind`
- **THEN** the use binds to that dependency
- **AND** a use of a package that two declared artifacts hold binds to neither, even if one of them has an unknown
  version

#### Scenario: A shared group prefix

- **WHEN** a file uses `org.apache.commons.io.FileUtils` and the workspace declares only `commons-lang3`
- **THEN** the use binds to no dependency

#### Scenario: A Spring Boot starter

- **WHEN** a file uses `org.springframework.boot.SpringApplication` and the workspace declares only
  `spring-boot-starter-web`
- **THEN** the use binds to no dependency, because a starter holds no class

#### Scenario: A package outside the table

- **WHEN** a file uses a package that no table entry covers
- **THEN** its dependency gets no adoption finding and is marked as having incomplete call coverage
- **AND** a replacement or a review of that dependency cites the declaration line

#### Scenario: A release that needs a newer Java

- **WHEN** a release's published metadata needs Java 21 and the workspace builds for Java 17
- **THEN** the release is no candidate
- **AND** a release with no published Java requirement stays a candidate and its Fix Prompt says the requirement is
  unknown

### Requirement: A private repository sends only proven public Maven coordinates

For a private repository Tech Stack SHALL send Maven Central a request only for a group, artifact and version that
Maven Central already returned in this process for a public repository. The check SHALL run on the final coordinate,
after every property is resolved and immediately before each request. No request SHALL have a credential or an
address that the build declares. A public repository has no such limit.

#### Scenario: A coordinate with no proof

- **WHEN** a private repository declares an artifact that this process has not seen on Maven Central
- **THEN** no request leaves, not even one to learn whether the artifact is public
- **AND** the package gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A proven coordinate

- **WHEN** a private repository declares a group, artifact and version that Maven Central listed during a public
  repository's read in this process
- **THEN** Tech Stack looks the package up

#### Scenario: A private version inside a public BOM's coordinate

- **WHEN** a private repository inherits a public parent and sets
  `<jackson-bom.version>2.19.0-acme-1</jackson-bom.version>`
- **THEN** Tech Stack sends zero requests for the Jackson BOM at that version
- **AND** the versions that the BOM would decide are unknown and have a coverage reason

#### Scenario: Parents, BOMs and relocations

- **WHEN** a private repository's build names a parent, imports a BOM or uses an artifact with a relocation
- **THEN** each of those coordinates passes the same check before its request

#### Scenario: Declared repositories and credentials

- **WHEN** a build declares a company repository with a user name and a password
- **THEN** Tech Stack contacts Maven Central alone and sends neither the address nor the credential anywhere

#### Scenario: A public repository

- **WHEN** a public repository declares any coordinate
- **THEN** Tech Stack looks it up on Maven Central

### Requirement: Libraries on Google's Maven repository are skipped with a reason

Tech Stack SHALL send no request for a group that starts with `androidx.` or `com.google.android.`, for a public or
a private repository. Each such package SHALL get a coverage reason that names Google's Maven repository.

#### Scenario: An Android library

- **WHEN** a Gradle project declares `androidx.core:core-ktx` and `com.google.android.material:material`
- **THEN** no request leaves for either
- **AND** each gets the reason that it is published on Google's Maven repository, which Tech Stack doesn’t read

#### Scenario: Another Google group

- **WHEN** a project declares `com.google.guava:guava`
- **THEN** Tech Stack looks it up on Maven Central

### Requirement: Maven Central outages leave a report

Transient Maven Central failures SHALL retry with backoff. A throttled request SHALL wait the time the registry
names. After exhaustion the Inspection SHALL preserve verified work, record each affected check and finish the
report, Fix Prompts, episode, film and single email through normal publication.

#### Scenario: Temporary failure or missing package

- **WHEN** a lookup recovers on retry
- **THEN** process the evidence once with no remaining outage gap
- **AND** a 404 for an artifact's version list produces a gap without repeated requests

#### Scenario: One throttled package

- **WHEN** Maven Central returns 429 and `Retry-After: 2` for one package
- **THEN** the client waits two seconds and tries again
- **AND** if the package stays throttled it alone gets a gap, and the next package is still looked up
- **AND** three throttled packages in a row count as an outage, and no further request is sent

#### Scenario: A parent that many modules share

- **WHEN** the modules of one build or of several builds name a parent that Maven Central does not list or keeps
  throttling
- **THEN** the Inspection asks for that parent once
- **AND** each version that needs the parent stays unknown with that one reason

#### Scenario: Maven Central stays down

- **WHEN** every Maven Central request ends in a server or network error after its retries, and an npm, Go, Python or
  Cargo change has evidence
- **THEN** publish the supported action with its Fix Prompt, mark Maven coverage incomplete with one outage reason
  and send no further request after the first exhausted one
- **AND** no successful step is charged twice

#### Scenario: No subject finishes

- **WHEN** a Maven-only outage, or a build that leaves the version of every package unknown, leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge

#### Scenario: A response with no publish time

- **WHEN** a version's POM arrives with no `Last-Modified` header
- **THEN** its publish time is unknown and Tech Stack withholds only the claims that need it

### Requirement: A Tech Stack report lists at most 2,000 coverage gaps

A Tech Stack report SHALL list each distinct package coverage gap once, for every ecosystem. If a report has more than
2,000 distinct gaps, it SHALL list the first 2,000 and end with one gap that counts the rest. The limit SHALL NOT
remove a package change.

#### Scenario: A parent that cannot be read

- **WHEN** a POM with 2,500 packages has a parent that cannot be read, and each package waits for the parent's version
- **THEN** the report lists 2,000 of those gaps and ends with one that says 500 incomplete checks are not listed
- **AND** every package change that Tech Stack found stays in the report

### Requirement: A Maven or Gradle Fix Prompt cites the declaration that decides the version

A Fix Prompt for a Maven package SHALL name the package, the release, its notes, the verified uses and the first line
of the declaration that decides the version. If a parent or a BOM decides it, the Fix Prompt SHALL say so and name both
ways forward. It SHALL state a declared version, an unknown Java requirement and an unset Java release if they
apply.

#### Scenario: A version that a parent decides

- **WHEN** Spring Boot's parent decides the Jackson version
- **THEN** the Fix Prompt cites the parent declaration and says to raise the parent or set the version property

#### Scenario: A declared version

- **WHEN** a Gradle project has no lockfile
- **THEN** the Fix Prompt says the version is declared and gives the command that shows what Gradle resolves
- **AND** it names the configuration that the command needs in an Android module

#### Scenario: The build's own check command

- **WHEN** a workspace has a Maven or a Gradle wrapper
- **THEN** the Fix Prompt's check command uses the wrapper
- **AND** it asks for a refreshed `gradle.lockfile` only if the repository has one

#### Scenario: A parent or a BOM as a dependency

- **WHEN** a new major version of the parent or of an imported BOM exists
- **THEN** Tech Stack can report it for review at its declaration line and claims no adoption for it

### Requirement: Tech Stack reads Composer dependencies

Tech Stack SHALL read each project's direct requirements from `composer.json` and each exact installed version from the
`composer.lock` beside it or, with none beside it, the nearest one in a folder above. With no readable lock, only an
exact constraint of a project with no `repositories` SHALL give a version. PHP, its extensions and Composer's own
platform names SHALL NOT be dependencies. A package from a source other than Packagist SHALL never be looked up.

#### Scenario: A direct requirement with a newer release

- **WHEN** `composer.json` requires `guzzlehttp/guzzle` at `^7.8`, the lock installs `7.8.1`, Packagist lists `7.10.0`,
  a PHP file calls a method of the package's client and the release notes of `7.10.0` name that method
- **THEN** the report holds a package change with its release evidence, its line in `composer.json` and the call site

#### Scenario: A requirement for development

- **WHEN** `require-dev` lists `phpunit/phpunit` and the lock lists it under `packages-dev`
- **THEN** the report can hold a package change for it that cites its line, and the Fix Prompt's command keeps it a
  development requirement

#### Scenario: Platform requirements

- **WHEN** `composer.json` requires `php`, `ext-redis`, `lib-openssl` and `composer-runtime-api`
- **THEN** none is a dependency, none is looked up and none leaves a coverage gap

#### Scenario: Several projects in one repository

- **WHEN** `apps/shop` and `packages/catalog` each hold a `composer.json`, and only `apps/shop` has a lock
- **THEN** each project's requirements belong to its own workspace
- **AND** a requirement that names another selected project is local and is never looked up, unless the lock takes that
  package from Packagist

#### Scenario: A copy of an installed package

- **WHEN** the lock takes `guzzlehttp/guzzle` from Packagist, and `libraries/Guzzle/composer.json` in the same
  repository has that name too
- **THEN** the requirement keeps its row, and the package is marked as having incomplete call coverage, because the copy
  has the same class names

#### Scenario: A module that shares the lock above it

- **WHEN** `packages/billing/composer.json` has no lock beside it, and the repository's root has one
- **THEN** its requirements belong to `packages/billing` and take the installed versions, the PHP version and the check
  commands of the root project
- **AND** if a lock beside the module exists and could not be read, no version comes from the lock above

#### Scenario: A lock that is behind composer.json

- **WHEN** `composer.json` requires `^3` of a package and the lock installs `2.9.0`
- **THEN** the package has a coverage gap, and Tech Stack looks nothing up for it

#### Scenario: A package that another one replaces

- **WHEN** `composer.json` requires `illuminate/support` and the lock installs `laravel/framework`, which replaces it
- **THEN** Tech Stack looks nothing up for `illuminate/support` and lists a coverage gap that names
  `laravel/framework`

#### Scenario: A development branch

- **WHEN** the lock installs `dev-main` or `2.x-dev` of a package
- **THEN** the package has a coverage gap that says it is installed from a branch, and no claim uses a guessed version

#### Scenario: No lock

- **WHEN** a project has no `composer.lock`, or its lock is over the metadata size limit or no valid JSON
- **THEN** only a constraint of one exact version gives an installed version, and none does if the project lists
  `repositories`, because the package can come from one of them
- **AND** the gap about the uses of such a package names the missing lock
- **AND** every other requirement has a coverage gap, and the report finishes

#### Scenario: A transitive package

- **WHEN** a package is in the lock and in no selected `composer.json`
- **THEN** Tech Stack looks nothing up for it

### Requirement: Composer's own rules compare versions and constraints

Tech Stack SHALL compare Composer versions and constraints as Composer does: up to four numbers, an optional `v`, the
order `dev`, `alpha`, `beta`, `RC`, release, patch, and the operators `^`, `~`, `*`, a range with a hyphen, `,` and
`||`. Only a release SHALL be a stable version. A constraint it cannot read SHALL be a coverage gap for its package
alone.

#### Scenario: Stable versions

- **WHEN** Packagist lists `v7.4.0`, `7.4.1-RC1`, `7.4.0.1`, `7.4.0-p1` and `8.0.0-beta2`
- **THEN** `v7.4.0`, `7.4.0-p1` and `7.4.0.1` are stable, in that order
- **AND** the release candidate and the beta are no candidates

#### Scenario: A caret and a tilde

- **WHEN** constraints are `^1.2.3`, `^0.3.1`, `~1.2` and `~1.2.3`
- **THEN** they allow versions below `2.0.0`, `0.4.0`, `2.0.0` and `1.3.0`

#### Scenario: A list of constraints

- **WHEN** a constraint is `^11.0 || ^12.0`, `>=8.1 <8.5`, `1.0 - 2.0` or `^2.0@beta`
- **THEN** each allows the versions that Composer allows for it

#### Scenario: A constraint or a version made to be slow

- **WHEN** a `composer.json` holds a constraint of 100,000 characters, or a lock holds a version of that length
- **THEN** the package has a coverage gap, and every other package is still checked

### Requirement: Composer recommendations require verifiable releases and uses

A Composer recommendation SHALL rest on Packagist's list of tagged releases, their publish times, and release notes
from the repository that Packagist names for the package. A use SHALL bind to a package only through the autoload rules
of the installed packages in `composer.lock`. Tech Stack SHALL never recommend a release that needs a newer PHP version
than the project's.

#### Scenario: A use that an autoload rule binds

- **WHEN** a file uses `Symfony\Component\HttpClient\HttpClient` and the lock lists `symfony/http-client` with the
  prefix `Symfony\Component\HttpClient\`
- **THEN** the use binds to `symfony/http-client`
- **AND** a use of a class below a longer prefix of another package binds to that other package

#### Scenario: A use in one of several projects

- **WHEN** a file of `packages/billing` uses a class of a package, and both `packages/billing/composer.json` and the
  root's `composer.json` can require it
- **THEN** the use binds to the requirement of the nearest `composer.json` that has one

#### Scenario: Two packages with one prefix

- **WHEN** two installed packages map the same prefix, and a file uses a class below it
- **THEN** the use binds to neither, and both packages are marked as having incomplete call coverage

#### Scenario: A package that adds classes to a namespace of another package

- **WHEN** the lock holds `laravel/framework` and `laravel/slack-notification-channel`, and both cover
  `Illuminate\Notifications\`
- **THEN** a use of `Illuminate\Notifications\Messages\MailMessage` binds to `laravel/framework`, and a use of
  `Illuminate\Notifications\Messages\SlackMessage` binds to the Slack package
- **AND** the same holds for each package whose added classes are listed

#### Scenario: A package with no prefix

- **WHEN** an installed package loads its classes by `classmap` alone, as PHPUnit does
- **THEN** its uses cannot be verified, and it gets no adoption finding
- **AND** a replacement or a review of that package cites its line in `composer.json`

#### Scenario: A called name that holds words

- **WHEN** code calls a member of a package's class through a name with words between white space
- **THEN** Tech Stack records no use for the name, so no model reads those words
- **AND** the package is marked as having incomplete call coverage

#### Scenario: A package that reaches the code through a dependency

- **WHEN** a file uses a class of a package that is in the lock and in no `composer.json`
- **THEN** the use binds to no direct requirement

#### Scenario: A release that needs a newer PHP

- **WHEN** the project pins PHP `8.2` in `config.platform.php` or requires `^8.2`, and the newest release requires
  `>=8.4`
- **THEN** that release is no candidate, and an older release that allows PHP 8.2 can be one
- **AND** a release that names no PHP version stays a candidate and its Fix Prompt says so

#### Scenario: An abandoned package

- **WHEN** Packagist marks an installed direct requirement as abandoned and names `symfony/mailer` in its place
- **THEN** Tech Stack reports a replacement that cites Packagist's mark, after it finds `symfony/mailer` there
- **AND** the replacement cites the line in `composer.json` if no use of the package can be verified
- **AND** a package that is marked with no named replacement gets a review as a deprecation

#### Scenario: Release notes

- **WHEN** a release's tag in the package's repository has release notes, or the repository's changelog has a section
  for that version
- **THEN** those notes count as the release's evidence
- **AND** a package that is a read-only copy of a folder of a larger repository gets notes only from its own repository

#### Scenario: A release note names a PHP method

- **WHEN** a note names `Client::sendRequest` and the pinned code calls `sendRequest` on that class of the package
- **THEN** the note counts for that call site, and so does one that names `Client->sendRequest` or the full class name
- **AND** a note that names `sendRequest` or `Client` alone does not count for it

#### Scenario: Missing proof

- **WHEN** only a package description, a similar package name or a use with no binding is available
- **THEN** Tech Stack withholds the unsupported action, identifies the gap and keeps independently verified changes

#### Scenario: A version that Packagist writes in another form

- **WHEN** a project with no lock requires exactly `1.9.2` and Packagist lists `v1.9.2`
- **THEN** both name the same release, and the report shows the version as Packagist lists it

### Requirement: A private repository sends only proven public Composer packages

For a private repository Tech Stack SHALL send Packagist a request only for a package and version that Packagist
already returned in this process for a public repository, with the same source commit. The check SHALL run immediately
before each request. The repository's own lock SHALL NOT count as proof. No request SHALL have a credential or an
address that the project declares. An `auth.json` beside a `composer.json` SHALL never be read.

#### Scenario: A package with no proof

- **WHEN** a private repository's lock says that `acme/pricing` comes from Packagist, and no public read returned it
- **THEN** no request names the package, not even one to learn whether it is public
- **AND** the package gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A proven package

- **WHEN** Packagist returned the same package, version and source commit during the read of a public repository
- **THEN** Tech Stack looks the package up

#### Scenario: A replacement package

- **WHEN** a recommendation would name a replacement with no proof that it is public
- **THEN** Tech Stack withholds the replacement and sends no request that names it

#### Scenario: Private Composer repositories and credentials

- **WHEN** a `composer.json` declares a `repositories` entry with a company address, and an `auth.json` beside it holds
  a token
- **THEN** Tech Stack contacts Packagist alone and sends neither the address nor the token anywhere
- **AND** no Inspection kind reads that `auth.json`

#### Scenario: A package from another source

- **WHEN** a public repository's lock installs a package from a `path`, a `vcs` or a company repository
- **THEN** Tech Stack looks nothing up for it and lists a coverage gap that says why and holds no address

### Requirement: Every worker process shares one Packagist request limit

All worker processes together SHALL have at most 10 Packagist requests in flight, each retry included. A request SHALL
wait for its turn as long as it takes. The wait SHALL fail no lookup and SHALL take no time from the lookup's retries.
If Redis cannot be reached, each process SHALL keep the same pace for its own requests. Each request SHALL name
CarlNotes and its website as the client.

#### Scenario: Inspections in several processes

- **WHEN** Inspections in several worker processes look packages up at the same time, and every request lasts as long
  as its time limit allows
- **THEN** no more than 10 requests of all of them are in flight at any moment

#### Scenario: A package that did not change

- **WHEN** a second lookup asks for a package whose metadata the process still holds
- **THEN** the request asks Packagist only whether the metadata changed
- **AND** a response that nothing changed gives the same evidence as the first lookup

#### Scenario: Redis cannot be reached

- **WHEN** Redis cannot be reached while PHP lookups run
- **THEN** each process keeps the pace for its own requests and no lookup fails for that reason

### Requirement: One long list of packages cannot hold up other Inspections

Every Inspection shares the pace of crates.io and the pace of Packagist. One Inspection SHALL therefore look up at most
1,000 packages on each of the two. The packages past that number SHALL share one coverage gap that says how many were
skipped, and the report SHALL publish with every other change. A stopped Inspection SHALL look up no further package.

#### Scenario: A repository with a very long list

- **WHEN** a repository requires 1,002 packages from Packagist
- **THEN** Tech Stack looks 1,000 of them up
- **AND** one coverage gap says that Carl looks up at most 1,000 packages on Packagist and skipped 2

#### Scenario: A reader stops the Inspection during the lookups

- **WHEN** a reader stops an Inspection after the first of three packages was looked up
- **THEN** Tech Stack asks about neither of the other two and publishes the changes of the first one
- **AND** one coverage gap says that the Inspection was stopped before Carl looked up every package

### Requirement: Packagist outages leave a report

Packagist reads SHALL retry transient failures under the same rules as other registry reads. After the retries are
exhausted the Inspection SHALL keep verified work, record a coverage gap for each affected package and finish the
report, Fix Prompts, podcast episode, film and single email through normal publication.

#### Scenario: A lookup recovers

- **WHEN** Packagist fails once and then responds
- **THEN** the package's changes appear with no coverage gap

#### Scenario: Packagist stays down

- **WHEN** every Packagist request exhausts its retries and an npm, Go, Python, Rust or Java change has evidence
- **THEN** publish the supported action with its Fix Prompt and mark PHP coverage incomplete
- **AND** each later package gets the same coverage gap with no further request, and no successful step is charged
  twice

#### Scenario: Packagist does not list a package

- **WHEN** Packagist responds that a package does not exist
- **THEN** the package has a coverage gap and no retry

#### Scenario: A large or malformed response

- **WHEN** Packagist's response lacks the expected fields or passes the size limit
- **THEN** that package has a coverage gap and every other package is still checked
- **AND** the metadata of the largest public packages, such as `aws/aws-sdk-php`, is inside the limit

#### Scenario: No subject finishes

- **WHEN** a PHP-only outage leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge

### Requirement: A Composer Fix Prompt cites the requirement and gives Composer's commands

A Fix Prompt for a PHP package SHALL name the package, the release, its notes, the verified uses and the line of the
requirement in `composer.json`. It SHALL give the Composer commands for the folder with the lock, the way out if another
package holds the release back and the command that checks the result. It SHALL say so if the project's PHP version or
the release's PHP requirement is unknown.

#### Scenario: A constraint that allows the release

- **WHEN** `composer.json` requires `^7.8` and the recommended release is `7.10.0`
- **THEN** the command is `composer update guzzlehttp/guzzle --with-dependencies`, for the folder of that
  `composer.json`

#### Scenario: A constraint that does not allow the release

- **WHEN** `composer.json` requires `^7.8` and the recommended release is `8.0.0`
- **THEN** the command is `composer require "guzzlehttp/guzzle:^8.0" --with-dependencies`, with `--dev` for a
  development requirement
- **AND** the package change requires a migration plan
- **AND** a requirement of one exact version gets the exact version of the release

#### Scenario: A module that shares the lock above it

- **WHEN** `packages/billing/composer.json` requires the package, only the root has a lock and the requirement does not
  allow the release
- **THEN** the Fix Prompt names the module's line and its new constraint, because `composer require` would write to the
  root's `composer.json`
- **AND** it gives `composer update guzzlehttp/guzzle --with-dependencies` for the root

#### Scenario: A replacement

- **WHEN** `symfony/mailer` replaces `swiftmailer/swiftmailer`
- **THEN** the Fix Prompt says to change each use, run `composer remove swiftmailer/swiftmailer --no-update` and then
  `composer require` for the new package, because a replacement can conflict with the old package
- **AND** both commands have `--dev` if the old package is a development requirement

#### Scenario: Another package holds the release back

- **WHEN** a Fix Prompt gives a `composer update` or a `composer require` command for a release of the same package
- **THEN** it gives `composer why-not` with the package and the release, for a conflict and for an update that keeps the
  old version, because `composer update` reports no error then
- **AND** it says to upgrade the packages that this command names too, with `--with-all-dependencies` in place of
  `--with-dependencies`

#### Scenario: Another package conflicts with a replacement

- **WHEN** a Fix Prompt gives the commands that put a replacement in
- **THEN** it says to upgrade the packages that cause a conflict too, with `--with-all-dependencies` in place of
  `--with-dependencies`
- **AND** it gives no `composer why-not`, because that command fails for a package that is not installed

#### Scenario: The check command

- **WHEN** `composer.json` declares a `test` script
- **THEN** the Fix Prompt says to run `composer validate --no-check-publish` and `composer test`
- **AND** a project with no such script gets `composer validate --no-check-publish` and, if `composer.json` requires
  Pest or PHPUnit, the command of that test runner

### Requirement: A Composer file cannot hold the worker

Tech Stack SHALL read a `composer.json` and a `composer.lock` only up to the metadata size limit. It SHALL parse each
file once and SHALL do work in proportion to the file's length, no matter what it holds. A file that cannot be read
SHALL be one coverage gap, and the Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `composer.lock` of 2,000,000 bytes lists one package 20,000 times, nests objects thousands of levels deep
  or gives one package 50,000 autoload prefixes
- **THEN** the report publishes with every other change
- **AND** the worker's other work continues during the read

#### Scenario: A large real lock

- **WHEN** a lock lists 400 packages with their autoload rules, as a large Laravel or Drupal project does
- **THEN** Tech Stack reads the installed versions and joins the uses of its packages

### Requirement: Tech Stack reads .NET package declarations

Tech Stack SHALL read each .NET project's direct packages from its `.csproj`, from the `Directory.Packages.props`,
`Directory.Build.props` and `Directory.Build.targets` that apply to it, and from `packages.config`. Each package SHALL
belong to the project that uses it and SHALL cite the file and line that decide its version. A value that Tech Stack
can't work out SHALL be a coverage gap with its file and line.

#### Scenario: A project with its own versions

- **WHEN** a `.csproj` declares `Newtonsoft.Json` with the version `13.0.3` as an attribute or as an element
- **THEN** the project has that package at `13.0.3`, cited at the item's line

#### Scenario: Central versions

- **WHEN** a `.csproj` declares `Serilog` with no version and the nearest `Directory.Packages.props` above it sets
  `4.2.0`
- **THEN** the project has `Serilog` at `4.2.0`, cited at the central line
- **AND** a `VersionOverride` in the project wins and is cited at its own line
- **AND** a `Directory.Packages.props` further up counts only if the nearer one imports it

#### Scenario: A package for every project

- **WHEN** a `Directory.Build.props` adds a package
- **THEN** each project below it has the package, cited at that line
- **AND** a `GlobalPackageReference` is a tool of the build, so the report does not list it

#### Scenario: A version from a property

- **WHEN** a version is `$(SerilogVersion)` and a `Directory.Build.props` above the project sets that property
- **THEN** the version resolves and its citation is the line that sets the value
- **AND** a condition that the project files decide picks the value, and two values that stay possible are a coverage
  gap

#### Scenario: A condition

- **WHEN** two items declare one package at two versions for two target frameworks
- **THEN** the report keeps a row for each version
- **AND** a release for one of them has to support only the target frameworks that use the package at that version

#### Scenario: Packages that don't ship

- **WHEN** a package has `PrivateAssets="all"`, or belongs to a test project
- **THEN** the report does not list it and Tech Stack sends no request for it
- **AND** a test package whose condition stays open does not make its project a test project

#### Scenario: Formats that are not read

- **WHEN** a project uses Paket, or a selection holds a Unity package manifest
- **THEN** the report holds one coverage gap for each file and lists no package from it

#### Scenario: A broken project file

- **WHEN** a project file breaks off in the middle or has more rows than Tech Stack reads
- **THEN** the packages in front of that line stay in the report
- **AND** one coverage gap names the line

### Requirement: A crafted repository can't hold up the package read

The .NET projects of one repository SHALL share one limit on the rows, properties and lock entries that Tech Stack reads
for them. Each registry SHALL have one on the package changes and calls that an Inspection keeps, and a report one on
what it lists. Past a limit the work before it SHALL stay in the report, and one coverage gap SHALL give the reason. The
largest public repositories SHALL stay below every limit.

#### Scenario: Very many projects with long shared files

- **WHEN** a thousand projects each read shared files with very many rows, properties or lock entries
- **THEN** the read ends within seconds with one coverage gap

#### Scenario: One project with very many packages

- **WHEN** a project lists 1,500 packages with another version for each of 100 target frameworks
- **THEN** the read keeps 100,000 rows and gives one coverage gap

#### Scenario: Very many package changes

- **WHEN** the changes of one registry name more calls than an Inspection keeps
- **THEN** the changes before the limit stay, and one coverage gap says that Carl stopped before the rest
- **AND** the report lists 2,000 changes with the most impact first and counts the others

### Requirement: NuGet's own order decides an installed version

If a project has a `packages.lock.json`, the version that the lockfile resolves SHALL be the installed one, unless the
project now asks for another version. Without a lockfile the lowest version that fits SHALL count as installed, because
that is the one that NuGet takes. A floating version, a range with an open start and a missing version SHALL be unknown
without a lockfile. A version that is unknown SHALL never be guessed.

#### Scenario: A lockfile

- **WHEN** a project asks for `10.0.*` and its lockfile resolves `10.0.4`
- **THEN** the installed version is `10.0.4`
- **AND** a lockfile that resolves two versions for two target frameworks gives two rows

#### Scenario: A range

- **WHEN** a project asks for `[2.1.0, 3.0.0)` with no lockfile and NuGet lists `2.1.0`
- **THEN** the installed version is `2.1.0`

#### Scenario: A floating version

- **WHEN** a project asks for `10.0.*` or names no version and has no lockfile
- **THEN** the version is unknown and the report says that a lockfile would settle it

#### Scenario: An outdated lockfile

- **WHEN** a project asks for another version than its lockfile was written for
- **THEN** a plain or exact version of the project counts as installed
- **AND** a floating version is unknown, with the reason that the lockfile is out of date

### Requirement: NuGet recommendations require verifiable releases and uses

A NuGet recommendation SHALL rest on nuget.org's version list, a release's publish time, and release notes that belong
to this package. A use SHALL bind to a package only through the types and extension methods that the package ships,
never through a namespace or a similar name. An unlisted version and a prerelease SHALL be no candidate.

#### Scenario: Stable versions

- **WHEN** nuget.org lists `9.0.0`, `10.0.0-rc.1`, `10.0.0`, `10.0.1` as unlisted and `4.1.29.0`
- **THEN** `10.0.0` is a candidate for the installed `9.0.0`, and the prerelease and the unlisted version are not
- **AND** a version with four numbers orders as its numbers do

#### Scenario: Release notes

- **WHEN** a repository tags `Serilog.Sinks.Email/v5.0.0` or `Serilog.Sinks.Email.5.0.0`, or tags `v10.0.16` on the
  commit that the package's own metadata names, or has the package's own name
- **THEN** those notes count for the package's release
- **AND** any other tag gives no notes, and Tech Stack claims no adoption from it

#### Scenario: Notes in the package itself

- **WHEN** a release's own metadata holds release notes and the repository has none for that version
- **THEN** those notes count for that version and link its page on nuget.org
- **AND** a text that only links the notes counts as none, and a changelog that it links counts as the package's

#### Scenario: A whole changelog in the package itself

- **WHEN** a release's own metadata holds the notes of several versions
- **THEN** only the notes above the first earlier version count for the release
- **AND** a changelog that starts with an earlier version says nothing about the release

#### Scenario: Notes that a later release repeats

- **WHEN** a release's own notes hold lines that an earlier version's notes have too
- **THEN** only the other lines count for the release, and a release with no other line has no notes

#### Scenario: A use in a shared namespace

- **WHEN** two declared packages both add methods to `Microsoft.Extensions.DependencyInjection` and a file calls one of
  them
- **THEN** the use binds to the package that ships the method and not to the other one

#### Scenario: A package of a referenced project

- **WHEN** a file uses a type of a package that only a project it references declares
- **THEN** the use binds to that declaration, and the nearest project comes first

#### Scenario: A type that a declared package brings in

- **WHEN** a file uses a type of a package that no reachable project declares, and a declared package depends on it
- **THEN** the use binds to the declared package, at most four steps away
- **AND** if several do, it binds to the one that was built from the same commit as the used package, and to none if
  there is no such one

#### Scenario: A package that one target framework needs

- **WHEN** a lockfile gives two target frameworks the same version of a declared package, and that package brings
  another one in for only one of them
- **THEN** a use of the other package binds to the declared one

#### Scenario: A type of the shared framework

- **WHEN** a file uses a type that .NET or ASP.NET Core brings to every project
- **THEN** the use binds to no package, unless a project declares the package that ships it too

#### Scenario: A name in two packages

- **WHEN** two packages that the project can reach ship a type of the same full name
- **THEN** the use binds to a declared one that brings the other in, also if the project declares both
- **AND** otherwise it binds to neither, and both are marked as having incomplete call coverage

#### Scenario: A declared package with no known version

- **WHEN** a project declares a package whose installed version is unknown and a file uses it
- **THEN** no other package gets the use
- **AND** a use of a package that it brings in binds to another declared package only if that one was built from the same
  commit as the used package

#### Scenario: A package outside the table

- **WHEN** a project declares a package whose types Tech Stack doesn't know
- **THEN** the package gets no adoption finding and is marked as having incomplete call coverage
- **AND** a replacement or a review of it cites the declaration line

#### Scenario: A deprecated package

- **WHEN** nuget.org marks the installed version as deprecated and names an alternate package
- **THEN** Tech Stack reports a replacement that cites the notice, after it finds the alternate package on nuget.org
- **AND** a deprecation that names no other package is a change to review
- **AND** the author's own message never reaches the report or a prompt

#### Scenario: A project that declares a package and never calls it

- **WHEN** two projects declare one deprecated package and only one of them calls it
- **THEN** the report holds one row that names both projects and cites the calls

### Requirement: A release must support the project's target frameworks

A release SHALL be a candidate only if its published metadata supports every target framework that uses the package at
the installed version. A release that names no framework SHALL stay a candidate, and its Fix Prompt SHALL say that the
requirement is unknown.

#### Scenario: A release that needs a newer framework

- **WHEN** a project targets `net8.0` and a release supports only `net10.0`
- **THEN** the release is no candidate
- **AND** one that supports `netstandard2.0` is

#### Scenario: Several target frameworks

- **WHEN** a project targets `net48` and `net10.0` and a release supports only `net10.0`
- **THEN** the release is no candidate

### Requirement: A private repository sends only proven public NuGet packages

For a private repository Tech Stack SHALL send nuget.org a request only for a package and version that nuget.org already
returned in this process for a public repository. The check SHALL run on the final name, immediately before each
request. No request SHALL have a credential or an address from the repository. A public repository has no such limit.

#### Scenario: A package with no proof

- **WHEN** a private repository declares a package that this process has not seen on nuget.org
- **THEN** no request leaves, not even one to learn whether the package is public
- **AND** the package gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A proven package

- **WHEN** a private repository declares a package and version that nuget.org listed during a public repository's read
  in this process
- **THEN** Tech Stack looks the package up

#### Scenario: Alternate packages and dependencies

- **WHEN** a private repository's package names an alternate package or a dependency
- **THEN** each of those names passes the same check before its request

#### Scenario: A private feed

- **WHEN** a `nuget.config` declares a company feed with a password
- **THEN** Tech Stack contacts nuget.org alone and sends neither the address nor the credential anywhere
- **AND** a package that the file maps to that feed gets no request, for a public repository too
- **AND** a feed that serves every package while no mapping names nuget.org counts as a mirror of nuget.org

### Requirement: NuGet outages leave a report

Transient nuget.org failures SHALL retry with backoff. A throttled request SHALL wait the time the registry names. After
exhaustion the Inspection SHALL preserve verified work, record each affected check and finish the report, Fix Prompts,
episode, film and single email through normal publication.

#### Scenario: Temporary failure or missing package

- **WHEN** a lookup recovers on retry
- **THEN** process the evidence once with no remaining outage gap
- **AND** a 404 for a package produces a gap without repeated requests

#### Scenario: One throttled package

- **WHEN** nuget.org returns 429 and `Retry-After: 2` for one package
- **THEN** the client waits two seconds and tries again
- **AND** if the package stays throttled it alone gets a gap, and the next package is still looked up
- **AND** three throttled packages in a row count as an outage, and no further request is sent

#### Scenario: nuget.org stays down

- **WHEN** every nuget.org request ends in a server or network error after its retries, and an npm, Go, Python, Cargo or
  Maven change has evidence
- **THEN** publish the supported action with its Fix Prompt, mark NuGet coverage incomplete with one outage reason and
  send no further request after the first exhausted one
- **AND** no successful step is charged twice

#### Scenario: Nothing but .NET

- **WHEN** a selection holds only .NET projects and nuget.org stays down
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge

#### Scenario: A package with a long history

- **WHEN** nuget.org splits a package's versions over several documents
- **THEN** Tech Stack reads only the documents from the installed version up, and at most the 32 newest
- **AND** a document that is left out or over the size limit gives a gap for that package alone

### Requirement: A NuGet Fix Prompt cites the declaration that decides the version

A Fix Prompt for a NuGet package SHALL name the package, the release, its notes, the verified uses and each line of the
solution that sets this version. It SHALL name the declared packages that the release needs at a later version, the
restore that updates a lockfile if there is one, and the build and test commands of the solution. It SHALL state an
unknown framework requirement if it applies.

#### Scenario: A central version

- **WHEN** `Directory.Packages.props` decides the version
- **THEN** the Fix Prompt cites that line and says to set the version there

#### Scenario: A second project with the package

- **WHEN** another project of the solution sets the same version of the package on a line of its own
- **THEN** the Fix Prompt names both lines, because NuGet refuses a project that keeps the older version
- **AND** it names at most five lines, and fewer if their paths are long, and says how many more there are

#### Scenario: A package that the release needs

- **WHEN** the release needs a package at a later version than the project declares
- **THEN** the Fix Prompt names that package, the version it needs and its line

#### Scenario: A lockfile

- **WHEN** the project has a `packages.lock.json`
- **THEN** the Fix Prompt asks for `dotnet restore --force-evaluate` and for the changed lockfile in the commit
- **AND** a project with no lockfile gets no such step

#### Scenario: Pinned versions

- **WHEN** a solution pins the versions of the packages that its packages bring in
- **THEN** the Fix Prompt starts with a restore without the pin, because NuGet hides a version that is too old otherwise

#### Scenario: An older project

- **WHEN** a `packages.config` lists the package
- **THEN** the Fix Prompt gives the commands of Visual Studio's Package Manager Console and no `dotnet` command

#### Scenario: A solution

- **WHEN** the project belongs to a solution above it
- **THEN** the check command runs `dotnet build` and `dotnet test` in the solution's folder

### Requirement: A component use belongs to its npm workspace

Tech Stack SHALL use the existing npm manifest, lockfile, registry and release evidence rules for components.
It SHALL join a script or template use to a dependency only by verified metadata or an unambiguous binding in
the owning workspace. Each use SHALL identify the original component path and line. A similar name SHALL
never establish package identity.

#### Scenario: A renamed import in a template

- **WHEN** a Vue tag renders a renamed npm import and a Svelte event calls an imported method
- **THEN** each use identifies the owning direct dependency, the supported installed version evidence, the
  original import and the actual tag or event line
- **AND** a re-export through a selected local index preserves that identity

#### Scenario: Two workspaces and a local override

- **WHEN** two packages use different versions, a local component hides an import or an alias points to a
  workspace package
- **THEN** each verified use belongs only to its own package and version
- **AND** an ambiguous name, local implementation or unresolved component supplies no public package use

#### Scenario: Component package evidence reaches the report

- **WHEN** a release and a verified component use justify an adoption or replacement
- **THEN** the finding includes a Fix Prompt with the package, version evidence, relevant release, original
  source site, change and checks the owner can run
- **AND** package changes to review keep their existing presentation and available Fix Prompts
- **AND** the Inspection neither edits dependencies nor verifies a patch

### Requirement: Component dependency checks protect private projects and continue through outages

A private repository SHALL disclose a dependency name only after the existing npm public-package check passes.
Registry and release lookups SHALL never send repository credentials or private registry addresses.
A failed package lookup SHALL preserve every other result and state the reason for incomplete coverage.

#### Scenario: The public status is unknown

- **WHEN** only the repository's import, package name, default registry URL or asserted registry suggests a public package
- **THEN** make no revealing request, including probes, replacement searches, release requests and redirects
- **AND** keep a safe coverage reason without disclosing private configuration

#### Scenario: A verified public package

- **WHEN** independent evidence establishes the public identity and the call site is verified
- **THEN** use only the permitted public endpoints and safe release links under the existing npm rules

#### Scenario: One registry stays unavailable

- **WHEN** a permitted npm request exhausts retries and recovery
- **THEN** publish the report with its coverage gap, other verified packages, findings and Fix Prompts
- **AND** a missing release or use never becomes a guessed recommendation

### Requirement: Tech Stack reads Bundler dependencies

Tech Stack SHALL read each project's direct gems from its `Gemfile` or `gems.rb` and from the gemspecs beside it, and
each installed version from the lock beside it. A gemspec with no Gemfile SHALL be a project of its own. With no
readable lock, only a requirement of one exact version SHALL give a version. No Ruby file of the repository SHALL run.
Ruby itself and Bundler SHALL NOT be dependencies.

#### Scenario: A direct gem with a newer release

- **WHEN** a Gemfile lists `gem "faraday", "~> 2.9"`, the lock installs `2.9.0`, RubyGems.org lists `2.14.0`, a Ruby
  file calls a method of the gem's client and the release notes of `2.14.0` name that method
- **THEN** the report holds a package change with its release evidence, its line in the Gemfile and the call site

#### Scenario: A gem for development

- **WHEN** a gem is only in the groups `development` and `test`, or a gemspec adds it with
  `add_development_dependency`
- **THEN** the report can hold a package change for it that cites its line and says that it is for development

#### Scenario: A version for one platform

- **WHEN** the lock lists `nokogiri (1.18.0)`, `nokogiri (1.18.0-arm64-darwin)` and `nokogiri (1.18.0-x86_64-linux-gnu)`
- **THEN** the installed version is `1.18.0` for all of them

#### Scenario: A gem with its own dependencies

- **WHEN** a Gemfile holds `gemspec`, and `fleet.gemspec` adds `faraday` on line 14
- **THEN** `faraday` is a direct gem of that project, and its package change cites line 14 of `fleet.gemspec`

#### Scenario: Several projects in one repository

- **WHEN** `apps/shop` and `apps/admin` each hold a Gemfile with a lock, and the engine `engines/billing` has only a
  gemspec that both load with `path:`
- **THEN** the gems of each Gemfile belong to its own workspace
- **AND** the gems of the engine take the versions of the nearest lock whose Gemfile loads it

#### Scenario: A gem from another source

- **WHEN** a gem comes from `git:` or `github:`, or from a `source` other than RubyGems.org, such as the paid gem
  `sidekiq-pro`
- **THEN** Tech Stack looks nothing up for it and lists a coverage gap that says why and holds no address
- **AND** a gem that the project loads with `path:` from the same repository is its own code and gets no gap
- **AND** `https://gem.coop` counts as RubyGems.org, because it copies every public gem, and a path on it such as
  `https://gem.coop/@acme` counts as another source

#### Scenario: A lock that is behind the Gemfile

- **WHEN** a Gemfile requires `~> 3.0` of a gem and the lock installs `2.9.0`
- **THEN** the gem has a coverage gap, and Tech Stack looks nothing up for it

#### Scenario: No lock

- **WHEN** a library commits no `Gemfile.lock`, or the lock is over the metadata size limit
- **THEN** only a requirement of one exact version gives an installed version
- **AND** every other gem has a coverage gap that names the missing lock, and the report finishes

#### Scenario: A transitive gem

- **WHEN** a gem is in the lock and in no Gemfile and no gemspec
- **THEN** Tech Stack looks nothing up for it

#### Scenario: A Gemfile that is partly unreadable

- **WHEN** a Gemfile names some gems through code that can change
- **THEN** the gems that it names directly are checked, and one coverage gap says that the others could not be read

### Requirement: Gem versions compare as RubyGems compares them

Tech Stack SHALL compare versions and requirements as `Gem::Version` and `Gem::Requirement` do: any number of parts,
trailing zeros that change nothing, a letter that makes a prerelease, and the operators `=`, `!=`, `>`, `<`, `>=`, `<=`
and `~>`. Only a release with no letter SHALL be stable. A requirement it cannot read SHALL be a coverage gap for its
gem alone.

#### Scenario: Equal versions

- **WHEN** versions are `1.0`, `1.0.0` and `1`
- **THEN** they are equal, and `1.0.0.rc1` is older than each of them

#### Scenario: A pessimistic requirement

- **WHEN** a requirement is `~> 7.1` or `~> 7.1.2`
- **THEN** the first allows `7.2.0` and not `8.0.0`, and the second allows `7.1.9` and not `7.2.0`

#### Scenario: Several requirements

- **WHEN** a gem has the requirements `>= 6.1`, `< 9` and `!= 7.0.0`
- **THEN** a version has to meet all of them

#### Scenario: A version made to be slow

- **WHEN** a lock or a requirement holds a version of 100,000 characters, of 10,000 parts or with 100,000 spaces
- **THEN** it counts as unreadable, and the report finishes

### Requirement: Bundler recommendations require verifiable releases and uses

A use SHALL count for a direct gem only through the reviewed list of what published gems declare: constants, `require`
paths and the methods for a class body, a routes file or a template. The longest name SHALL decide. The uses of a gem
that is not direct SHALL go to the only direct gem that requires it in one exact version, else to the only one that
brings it in, else to `rails` if it does. A library of Ruby itself SHALL count only if its gem is direct. A similar name
SHALL never bind a use.

#### Scenario: A constant of a gem

- **WHEN** a file calls `Faraday::Retry::Middleware.new`, and the project has `faraday` and `faraday-retry`
- **THEN** the use belongs to `faraday-retry`, and `Faraday.new` belongs to `faraday`

#### Scenario: A method that a gem adds

- **WHEN** a model calls `has_paper_trail`, and the routes file calls `devise_for :users`
- **THEN** the uses belong to `paper_trail` and `devise`

#### Scenario: A gem that another one brings in

- **WHEN** a model names `ActiveRecord::Base`, and the Gemfile lists `rails`, `public_activity` and `kaminari`, which
  all bring in `activerecord`
- **THEN** the use belongs to `rails`, because it alone requires `activerecord` in one exact version
- **AND** so it does in a repository with no lock

#### Scenario: A gem that several others bring in

- **WHEN** a file names `Rack::Utils`, and three direct gems bring in `rack`, none of them in one exact version
- **THEN** the use belongs to `rails` if it is one of the three, and otherwise to no gem

#### Scenario: Two gems with one constant

- **WHEN** a file uses `Paperclip::Attachment`, and the project has only the fork `kt-paperclip`
- **THEN** the use belongs to `kt-paperclip`
- **AND** it belongs to no gem if the project has both `paperclip` and `kt-paperclip`

#### Scenario: A library that Ruby ships

- **WHEN** a file calls `JSON.parse`, and the lock has `json` because `rails` needs it
- **THEN** the use belongs to no gem, because the file would work with Ruby alone
- **AND** it belongs to `json` if the Gemfile lists that gem

#### Scenario: A gem that is not on the list

- **WHEN** a file uses `Fleetwood::Client`, and the Gemfile lists a public gem `fleetwood` that the list lacks
- **THEN** the use binds to no gem, and a coverage gap says that Carl can’t tell which code uses `fleetwood`

#### Scenario: A release that needs a newer Ruby

- **WHEN** the project names Ruby `3.1` in `.ruby-version`, its Gemfile, its gemspec or its lock, and the newest release
  requires `>= 3.2`
- **THEN** that release is no candidate, and an older release that allows Ruby 3.1 can be one
- **AND** the Fix Prompt says so if the project names no Ruby version

#### Scenario: Release notes

- **WHEN** a release's tag names the gem and the version, or it names the version alone in a repository that has the
  gem's name or holds its gemspec at the root, or the release's own metadata links such a tag or the changelog
- **THEN** those notes count as the release's evidence
- **AND** a tag of a repository with several gems counts for none of them without one of these proofs

#### Scenario: Long release notes

- **WHEN** a release of `rails` has notes of 82,000 characters, with a section for each of its gems
- **THEN** Tech Stack reads all of them, because GitHub allows 125,000 characters

#### Scenario: A release note names a Ruby method

- **WHEN** a note names `Client#send_request`, `Client.build` or `Faraday::Client#send_request`, and the pinned code
  calls that method on that class of the gem
- **THEN** the note counts for that call site
- **AND** a note counts for a constant that it names with its module, such as `Faraday::UploadIO`, and for a class body
  method that it writes as code, such as `has_paper_trail`
- **AND** a note that names only a method such as `send_request`, or only a constant such as `Client`, counts for
  nothing

#### Scenario: A gem that its author gave up

- **WHEN** a gem had no release for years, or its description calls it deprecated
- **THEN** Tech Stack claims no deprecation and names no replacement, because RubyGems.org has no field for either

#### Scenario: A release that was taken back

- **WHEN** RubyGems.org lists the gem and no longer lists the installed version
- **THEN** the gem has a coverage gap that says so

### Requirement: A private repository sends only proven public gems

For a private repository Tech Stack SHALL send RubyGems.org a request only for a gem that is proven public without that
repository: RubyGems.org returned the same gem and version in this process for a public repository, or the gem is on the
list of public gems that ships with CarlNotes. The check SHALL run immediately before each request. The repository's own
lock SHALL NOT count as proof. No request SHALL have a credential or an address that the project declares.

#### Scenario: A gem with no proof

- **WHEN** a private repository's lock says that `acme-pricing` comes from `https://rubygems.org/`, because a company
  server passes its gems on under that address
- **THEN** no request names the gem, not even one to learn whether it is public
- **AND** the gem gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A public gem

- **WHEN** a private repository uses `rack`, and the list that ships with CarlNotes holds it
- **THEN** Tech Stack looks the gem up

#### Scenario: A gem from a public read

- **WHEN** RubyGems.org returned the same gem and version during the read of a public repository
- **THEN** Tech Stack looks the gem up
- **AND** it sends no request if the lock has a checksum that differs from the one that RubyGems.org returned

#### Scenario: Private servers and credentials

- **WHEN** a Gemfile declares `source "https://token@gems.acme.example"`, and the repository holds `.bundle/config`
- **THEN** Tech Stack contacts RubyGems.org alone and sends neither the address nor the token anywhere
- **AND** no Inspection kind reads `.bundle/config`

### Requirement: Every worker process shares one RubyGems.org request limit

All worker processes together SHALL start at most five RubyGems.org requests a second, each retry included. A request
SHALL wait for its turn as long as it takes, and the wait SHALL fail no lookup. If Redis cannot be reached, each process
SHALL keep the same pace for its own requests. One Inspection SHALL look up at most 1,000 gems, and the gems past that
number SHALL share one coverage gap.

#### Scenario: Inspections in several processes

- **WHEN** Inspections in several worker processes look gems up at the same time
- **THEN** all of them together start no more than five requests in any second

#### Scenario: A gem that did not change

- **WHEN** a second lookup asks for a gem whose version list the process still holds
- **THEN** the request asks RubyGems.org only whether the list changed
- **AND** a response that nothing changed gives the same evidence as the first lookup

#### Scenario: A gem with nothing to report

- **WHEN** a gem's installed version is its newest release
- **THEN** Tech Stack reads its version list alone and asks for no details of a release

#### Scenario: Redis cannot be reached

- **WHEN** Redis cannot be reached while Ruby lookups run
- **THEN** each process keeps the pace for its own requests and no lookup fails for that reason

### Requirement: RubyGems.org outages leave a report

RubyGems.org reads SHALL retry transient failures under the same rules as other registry reads. After the retries are
exhausted the Inspection SHALL keep verified work, record a coverage gap for each affected gem and finish the report,
Fix Prompts, podcast episode, film and single email through normal publication.

#### Scenario: A lookup recovers

- **WHEN** RubyGems.org fails once and then responds
- **THEN** the gem's changes appear with no coverage gap

#### Scenario: RubyGems.org stays down

- **WHEN** every RubyGems.org request exhausts its retries and an npm, Go, Python, Rust, Java, PHP or C# change has
  evidence
- **THEN** publish the supported action with its Fix Prompt and mark Ruby coverage incomplete
- **AND** each later gem gets the same coverage gap with no further request, and no successful step is charged twice

#### Scenario: RubyGems.org does not list a gem

- **WHEN** RubyGems.org responds that a gem does not exist
- **THEN** the gem has a coverage gap and no retry

#### Scenario: A large or malformed response

- **WHEN** a version list lacks its expected form or passes the size limit
- **THEN** that gem has a coverage gap and every other gem is still checked
- **AND** the lists of the largest public gems, such as `sorbet-static` with 2 MB, are inside the limit

### Requirement: A Bundler Fix Prompt cites the declaration and gives Bundler's commands

A Fix Prompt for a gem SHALL name the gem, the release, its notes, the verified uses and the line that declares it. It
SHALL give the Bundler commands for the folder of the lock, name the gems that hold the release back and give the
command that checks the result. It SHALL say so if the project's Ruby version or the release's Ruby requirement is
unknown.

#### Scenario: A requirement that allows the release

- **WHEN** a Gemfile requires `~> 2.9` of `faraday` and the recommended release is `2.14.0`
- **THEN** the command is `bundle update faraday --conservative`, for the folder of that Gemfile
- **AND** the Fix Prompt says that the lock has to show `2.14.0` afterwards, because Bundler also succeeds with an older
  version if another gem holds the release back
- **AND** it says to read what else changed in the lock, because the command can move other gems up or down

#### Scenario: A requirement that does not allow the release

- **WHEN** a Gemfile requires `~> 2.9` of `faraday` and the recommended release is `3.0.0`
- **THEN** the Fix Prompt names the line and the requirement `~> 3.0`, then gives the same command
- **AND** the package change requires a migration plan

#### Scenario: A declaration in a gemspec

- **WHEN** `fleet.gemspec` adds the gem with a requirement that does not allow the release
- **THEN** the Fix Prompt names the line of the gemspec, and the command runs in the folder of the lock

#### Scenario: Another gem holds the release back

- **WHEN** the lock says that `faraday_middleware` needs `faraday ~> 1.0` and the recommended release is `2.14.0`
- **THEN** the Fix Prompt names `faraday_middleware` with its requirement
- **AND** it says that Bundler moves the gem along if a newer release of it allows `2.14.0`, and to upgrade or remove
  the gem first if the lock still shows the old version
- **AND** it names no gem that the release needs in one exact version, such as `actionpack` for `rails`, because Bundler
  moves that gem with the release

#### Scenario: The release needs another gem at a new version

- **WHEN** the release needs `rack >= 3`, the lock has `rack 2.2.9`, the Gemfile requires `~> 2.2` of `rack`, and the
  installed `rack-legacy` needs `rack < 3`
- **THEN** the Fix Prompt names the line of `rack` with the new requirement
- **AND** it names `rack-legacy` as a gem that can hold the release back

#### Scenario: A project with no lock or no Gemfile

- **WHEN** the project has a Gemfile and no lock
- **THEN** the command is `bundle install`, because Bundler updates no gem without a lock
- **AND** a library with only a gemspec gets no Bundler command, because Bundler runs nothing without a Gemfile

#### Scenario: The check command

- **WHEN** the project declares `rspec-rails` or `rspec`, declares `minitest` beside a `Rakefile`, or is a Rails
  application
- **THEN** the Fix Prompt gives the command of that test runner after `bundle check`

### Requirement: A Bundler file cannot hold the worker

Tech Stack SHALL read a Gemfile, a gemspec and a lock only up to the metadata size limit. It SHALL parse each file once
and SHALL do work in proportion to the file's length, no matter what it holds. A file that cannot be read SHALL be one
coverage gap, and the Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `Gemfile.lock` of 2,000,000 bytes lists one gem 20,000 times, gives one gem 50,000 dependencies or holds a
  line of 1,000,000 characters
- **THEN** the report publishes with every other change
- **AND** the worker's other work continues during the read

#### Scenario: A large real lock

- **WHEN** a lock lists 600 gems with their checksums, as a large Rails application does
- **THEN** Tech Stack reads the installed versions and joins the uses of its gems

#### Scenario: Hundreds of large locks

- **WHEN** a repository holds 172 locks of 2,000,000 bytes, or its Gemfiles declare 160,000 gems
- **THEN** Tech Stack reads up to a shared limit, and one coverage gap names each part that it did not read
- **AND** the `composer.lock` files of a PHP repository share a limit of their own

### Requirement: A migration lists each crossed entry and its verified places
Tech Stack SHALL pair a migration entry with a verified action for the same registry, package, installed version and workspace only when the entry serves Tech Stack and its lower bound is above the installation and at or below the action's target. Include intermediate boundaries. Preserve runtime, peer, release and declaration checks. Keep the migration separate from current findings.

#### Scenario: A target crosses two changes
- **WHEN** an upgrade from 4 to 6 crosses entries starting at 5 and 6 and another starts at 7
- **THEN** list the first two in release order with their own source, reason, remedy and verified file, symbol and line locations
- **AND** show neither the third entry nor a current break attributed to the upgrade

#### Scenario: Different targets and a missing target
- **WHEN** workspaces choose different targets or a replacement has no verified version path for the same package
- **THEN** restrict each action to its own path and infer no migration from the latest available version alone

#### Scenario: No verified place
- **WHEN** a crossed entry has no affected site or its review was interrupted
- **THEN** distinguish a completed review with no observed use from incomplete coverage and invent no location

#### Scenario: Reader and coding agent
- **WHEN** a reader opens the change on web or mobile or selects the same action for a migration Fix Prompt
- **THEN** show the same entries and their affected places within the existing issue and prompt layout, respecting action order and permissions

### Requirement: Current incompatibilities belong to Tech Stack
Tech Stack SHALL accept a verified current issue at its actual file and line even without an upgrade target.

#### Scenario: An installed Zod operation throws
- **WHEN** a Tech Stack-only entry proves a changed operation at one use while another is safe
- **THEN** report the first operation as a current issue and leave the control clear

### Requirement: Swift package declarations and pins are inert evidence
Tech Stack SHALL read bounded Swift manifests, package locks, Xcode package and product references, Podfiles and pod locks as data. It SHALL distinguish direct dependencies from transitive pins, constraints from installed versions and branches or revisions from releases. It SHALL never run build files or resolve dependencies by executing project code.

#### Scenario: A project and a package share a repository
- **WHEN** matching Xcode and package declarations have a compatible exact pin
- **THEN** preserve both declaration locations and use only the matching identity, target and version
- **AND** a same-named fork, incompatible pin, branch or bare revision supplies no installed release

#### Scenario: A computed declaration
- **WHEN** a manifest constructs a dependency at run time or a Podfile includes executable hooks
- **THEN** retain supported literal declarations, report unresolved items and execute nothing

### Requirement: Swift release evidence identifies actual uses
A supported action SHALL tie a declaration to release tags, relevant release notes or changelog evidence, and affected uses proved by target, product or equally unambiguous metadata. Pod evidence SHALL require verified public source metadata for the pod and version. An unsupported association SHALL yield a coverage note. Every finding SHALL expose a Fix Prompt.

#### Scenario: A product exports a differently named module
- **WHEN** verified upstream target and product data connect an import and bound call to a release change
- **THEN** the Fix Prompt names the package, versions, declaration, source, relevant calls and action
- **AND** similar spellings, a shadowed declaration and a sibling product alone prove no use

#### Scenario: A pod has no verified source
- **WHEN** a lock lists a subspec but metadata does not verify its public repository and release
- **THEN** explain the coverage gap and retain every independent package action

### Requirement: Swift lookups preserve private identities
For a private selection every outbound request that identifies a dependency SHALL require independent prior public evidence for that exact coordinate and any disclosed pin. Neither credentials nor unproved repository locations SHALL leave the system. That constraint SHALL hold on redirects, retries, pagination, cache misses and model requests.

#### Scenario: A private fork on a public host
- **WHEN** a public package and a private fork share their last path segment
- **THEN** no probe, lookup or request names the private fork and the report records the gap safely

#### Scenario: Public package in a private app
- **WHEN** the exact owner and repository appear in `swift-package-modules.json`
- **THEN** the record authorizes public lookup and a unique exported module can establish ownership
- **AND** an unknown coordinate without other independent proof gets a note and zero requests

#### Scenario: Permission changes
- **WHEN** previously valid proof expires between pages or a response proposes a different unproved repository
- **THEN** no request to the new or unproved location occurs

### Requirement: A Swift source outage preserves the report
Transient tag, release, changelog and metadata reads SHALL use existing bounded retries and respect cancellation and rate limits. Persistent failures SHALL reduce only attributable coverage. The report SHALL keep verified work and state what is missing.

#### Scenario: One source stays rate limited
- **WHEN** one repository keeps returning a rate limit and another returns valid release evidence
- **THEN** the latter still yields its finding and Fix Prompt, and delivery reports the first source's gap without a duplicate charge

### Requirement: A nested file finds the package of a parent workspace

An npm import SHALL belong to the nearest `package.json` above its file that declares the package. A folder with its own
lockfile SHALL be the last one asked, and an unreadable `package.json` SHALL end the search. Without a declaration the
import SHALL stay unbound, whatever a lockfile holds. The finding SHALL keep the workspace of its file and SHALL name
the `package.json` that declares the package. Other ecosystems SHALL keep their rules.

#### Scenario: The parent declares it

- **WHEN** `server/deployments/aws/index.ts` imports `hono`, its own `package.json` doesn't declare it and
  `server/package.json` does
- **THEN** the use has the version installed for `server`, Tech Stack counts it, and the finding names
  `server/package.json`

#### Scenario: Several declarations

- **WHEN** the file's own `package.json` and one or two above it declare different versions
- **THEN** the nearest one wins

#### Scenario: The search ends

- **WHEN** a nested folder has its own lockfile or a `package.json` that can't be read, and only a folder above declares
  the package
- **THEN** the package is unknown for that file, and no version is guessed from a similar name or a transitive package

#### Scenario: A type alone

- **WHEN** a nested file imports only a type of the parent's package
- **THEN** no runtime use is added

#### Scenario: Declarations next to each file

- **WHEN** a repository declares each package in the `package.json` nearest to its imports
- **THEN** its result is the same as before

### Requirement: A workspace uses the nearest lockfile above it

An npm workspace SHALL take its installed versions from the nearest lockfile in its own folder or above it, and the
Node and Bun versions that the `package.json` beside that lockfile allows SHALL count for it. A picked folder SHALL
bring each `package.json` up to that lockfile, the lockfile, and the root's `package.json`. A `package.json` or a
lockfile that can't be read SHALL end the search.

#### Scenario: A lockfile between workspace and root

- **WHEN** `server/package-lock.json` covers `server/deployments/aws` and the root has no lockfile
- **THEN** the packages of `server/deployments/aws` have their installed versions

#### Scenario: A picked nested folder

- **WHEN** an Inspection reads only `server/deployments/aws`
- **THEN** the packages that `server/package.json` declares are bound with their versions, and no file of `server` is
  read for findings

#### Scenario: A lockfile that can't be read

- **WHEN** a workspace's own lockfile is too large or can't be fetched, and a folder above has another one
- **THEN** the workspace's versions are unknown, the report says so, and none is taken from the folder above

### Requirement: A project's main package can own the bare tags

A repository can tag its main npm package with bare versions and its other packages by name. If a package in a folder
has no tag with its own name, a bare version tag SHALL count as its tag only if the `package.json` in that folder at the
tag of the newest release names this package and that version. A changelog heading SHALL be read with its version inside
`<small>`.

#### Scenario: Vite

- **WHEN** Vite's repository tags `v8.4.6` for Vite and `create-vite@9.4.2` for another package
- **THEN** Tech Stack shows the notes of every Vite version between the installed one and the newest

#### Scenario: A bare tag of another package

- **WHEN** the `package.json` at the bare tag names another package or another version, or can't be read
- **THEN** the package gets no notes from bare tags, and the report says what is missing

### Requirement: Large npm packages can be read

Tech Stack and the Skills SHALL read the npm record of a package up to 100 MB.

#### Scenario: A package with thousands of versions

- **WHEN** a repository uses `vite`, `prisma` or `drizzle-orm`, whose records hold 39, 44 and 65 MB
- **THEN** Tech Stack finds their releases as for any other package
