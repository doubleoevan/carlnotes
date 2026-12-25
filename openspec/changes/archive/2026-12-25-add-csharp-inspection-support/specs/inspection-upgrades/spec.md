# Spec Delta

## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python, Cargo, Maven, Composer and NuGet packages SHALL produce one Tech
Stack report. Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older change with no
ecosystem SHALL still read as npm.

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

## ADDED Requirements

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
