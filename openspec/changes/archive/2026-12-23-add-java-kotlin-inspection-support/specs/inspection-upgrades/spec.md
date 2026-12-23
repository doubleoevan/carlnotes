# Spec Delta

## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python, Cargo and Maven packages SHALL produce one Tech Stack report.
Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older change with no ecosystem
SHALL still read as npm.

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

## ADDED Requirements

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
