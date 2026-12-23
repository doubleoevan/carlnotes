# Spec Delta

## MODIFIED Requirements

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source
with its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod`,
Python with a supported project or requirements manifest, Rust with `Cargo.toml`, and Java or Kotlin with a `pom.xml`
or a Gradle build file. Unsupported choices SHALL grant no new access.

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

#### Scenario: A Maven module or a Gradle project

- **WHEN** selected production Java or Kotlin source sits below a readable `pom.xml`, `build.gradle` or
  `build.gradle.kts`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked module keeps the build files of the folders above it: a parent `pom.xml`, the settings file, the
  root build file, `gradle.properties` and the version catalog

#### Scenario: Java or Kotlin source with no build file

- **WHEN** a selection holds Java or Kotlin source and no `pom.xml` or Gradle build file governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a `settings.gradle`, a version catalog or a `gradle.lockfile` alone qualifies no workspace

### Requirement: A Rust, Go, Python, Java or Kotlin file is frontend code only if it draws a page or a screen

Frontend rendering and bundle SHALL include a file of these languages that uses a library that draws a page or a
screen or calls the browser, or that holds a whole HTML page with a script or in a folder such as `web`, and the files
that it imports or that import it. The folder's name alone SHALL NOT be enough. `.html` templates and Android layouts
SHALL count by themselves. Settings, a schema, SQL or a shell script in the folder SHALL count only beside frontend
code or a bundler's configuration.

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

#### Scenario: A Spring service

- **WHEN** a repository holds a Spring service with a `web` package and no frontend code
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Go or Python backend

- **WHEN** a repository holds a Go handler in a `web` folder, or a SQLAlchemy model with
  `relationship("Item", lazy="select")` in a `client` folder, and no frontend code
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Go or Python file that draws a page

- **WHEN** a Go file imports `github.com/a-h/templ`, or a Python file imports `streamlit`, beside an `.html` template
  and a server handler that imports neither
- **THEN** Frontend rendering and bundle reads that file and the template, and leaves the handler out

#### Scenario: A page that a server file holds as text

- **WHEN** a Go or Rust file in a `web` folder holds a whole HTML page as text, or a Python file holds one with a
  script, beside a module in a `mail` folder that builds an HTML email with no script
- **THEN** Frontend rendering and bundle reads that file and leaves the module out

#### Scenario: An Android app

- **WHEN** an app has a Compose screen, a class that the screen shows and a layout file
- **THEN** Frontend rendering and bundle reads all three

#### Scenario: An Android layout file alone

- **WHEN** an app draws its screens from files in `res/layout` and has no Compose code
- **THEN** Frontend rendering and bundle reads the layout files and gets a grade
- **AND** a file in `res/values` gives no grade

## RENAMED Requirements

- FROM: `### Requirement: A Rust file is frontend code only if it draws a page or a screen`
- TO: `### Requirement: A Rust, Go, Python, Java or Kotlin file is frontend code only if it draws a page or a screen`

## ADDED Requirements

### Requirement: Maven and Gradle build output and generated sources are not ordinary source

Every kind SHALL exclude Maven and Gradle build output, the Gradle cache folder and generated source folders by path
alone: `build`, `target`, `out`, `.gradle`, `generated-sources` and `generated-test-sources`. `gradle.lockfile` SHALL
be excluded from ordinary source. Tech Stack SHALL admit `gradle.lockfile`, `gradle.properties` and the version
catalog only as bounded dependency metadata beside a selected build file.

#### Scenario: Build output

- **WHEN** a Java file is under `target/classes`, `build/generated` or `out/production`
- **THEN** it is not inspectable for any kind

#### Scenario: The Gradle cache folder

- **WHEN** a file is under a `.gradle` folder at any depth
- **THEN** it is not inspectable for any kind

#### Scenario: Generated sources

- **WHEN** an annotation processor writes `OrderMapperImpl.java` under `target/generated-sources/annotations/` or
  under a `generated-sources` folder outside the build output
- **THEN** the file is not inspectable for any kind

#### Scenario: The Gradle lock

- **WHEN** a selection holds `build.gradle.kts`, `gradle.lockfile`, `gradle.properties` and
  `gradle/libs.versions.toml`
- **THEN** every kind excludes `gradle.lockfile` from ordinary source
- **AND** a Tech Stack read uses the lock, the properties and the catalog as metadata within the metadata size limit

### Requirement: Below a Java or Kotlin source root a folder is a package

Below `src/<set>/java/` or `src/<set>/kotlin/` a folder SHALL be read as a package and never as a category. No folder
rule SHALL exclude it, except the folder names of generated source and of Gradle's cache. File name rules SHALL apply
everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and the filter of stored
findings and package evidence.

#### Scenario: Ports and adapters

- **WHEN** a file is `src/main/java/com/acme/adapter/out/persistence/OrderJpaAdapter.java` or
  `src/main/kotlin/com/acme/port/out/OrderPort.kt`
- **THEN** it is inspectable for every kind

#### Scenario: A package named like build output

- **WHEN** a file is `src/main/java/com/acme/build/BuildPlan.java` or `src/main/java/com/acme/target/Target.java`
- **THEN** it is inspectable for every kind
- **AND** `build/classes/com/acme/BuildPlan.class` beside the source root is still excluded

#### Scenario: A package named like a support folder

- **WHEN** a file is `src/main/java/com/example/demo/DemoApplication.java` or
  `src/main/java/com/acme/vendor/VendorService.java`
- **THEN** it is inspectable and reads in the ordinary reading order, not as an example or a vendored file

#### Scenario: A generated package

- **WHEN** a file is `src/main/java/com/acme/generated/OrderProto.java`
- **THEN** it is not inspectable, because the folder name `generated` still applies
- **AND** the same holds for `__generated__`, `generated-sources`, `generated-test-sources` and `.gradle` below a source
  root

#### Scenario: A layout with no source root

- **WHEN** a file is `src/com/acme/out/Writer.java`, with no `java` or `kotlin` folder below a source set
- **THEN** today's folder rules apply and the file is excluded

#### Scenario: A stored finding below a source root

- **WHEN** a stored finding or package change cites `src/main/java/com/acme/adapter/out/OrderClient.java`
- **THEN** every read of stored findings keeps it

### Requirement: Java and Kotlin tests follow the per-kind test rule

A Java or Kotlin file SHALL follow the test rule of each kind if it sits in a test source set or has a test name. A
test source set is `src/test`, `src/androidTest`, `src/testFixtures` or another folder directly below `src` whose
name ends in `Test`. A test name is a base name that ends in `Test`, `Tests` or `TestCase`, or in `IT` or `ITCase` after
a lowercase letter or a digit. A package named `test` below a main source root SHALL NOT be a test folder.

#### Scenario: Test source sets

- **WHEN** files sit under `src/test/java`, `src/androidTest/kotlin`, `src/integrationTest/java` and
  `src/testFixtures/kotlin`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file under `src/main/java` is named `OrderServiceTest.java`, `OrderTests.kt` or `OrderIT.java`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are named `Contest.java`, `KIT.java` and `Latest.kt`
- **THEN** none is a test

#### Scenario: A package named test

- **WHEN** a file is `src/main/java/com/acme/test/Probe.java`
- **THEN** it is production source for every kind

#### Scenario: Test dependencies

- **WHEN** a build file declares `testImplementation` dependencies or a `pom.xml` declares dependencies with the
  scope `test`
- **THEN** Tech Stack retains the build file and excludes test calls

### Requirement: A subject reads the Java and Kotlin files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a Java or Kotlin file that holds one of
its operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include Java, Kotlin and `.properties` files by the same path rule as other languages. Configuration SHALL include
`AndroidManifest.xml`. The names of Java and Kotlin operations SHALL NOT widen a subject for another language.

#### Scenario: An operation with no static check

- **WHEN** a Java class runs a method with `@Async`, another loads rows through an `EntityManager` field and a Kotlin
  file turns off host name checks with `hostnameVerifier`
- **THEN** Concurrency and jobs, Database queries and Cryptography read those files

#### Scenario: Limits in a file of their own

- **WHEN** `RetryConfig.java` limits the retries of a model call and `application.properties` sets `orders.queues=2`
- **THEN** AI guardrails reads the class and Worker reliability reads the settings file

#### Scenario: An Android manifest

- **WHEN** `AndroidManifest.xml` sets `android:debuggable="true"`
- **THEN** Configuration reads it

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `launch`
- **THEN** no subject reads it for that name

#### Scenario: Ordinary collection code

- **WHEN** a service calls `messages.stream()` on a list, keeps rows in a `HashMap` and has no model call and no
  cryptography
- **THEN** AI guardrails and Cryptography have no file to read

### Requirement: Maven and Gradle files reach a model with their private addresses masked

For every Inspection kind, a Maven build or settings file, a Gradle script, `gradle.properties`, a version catalog and
a wrapper's properties file SHALL reach a model, a Fix Prompt and a coverage reason with every address masked, except
an address on the public hosts of Maven and Gradle and, for a public repository, a `github.com` repository address. An
address with a user name, a query or a fragment SHALL always be masked. A masked address SHALL keep its line.

#### Scenario: A private repository with no credential

- **WHEN** a build file declares a repository at `https://nexus.acme.example/repository/releases`, with no user name,
  token or query
- **THEN** the model's copy of the file holds a mask in place of the address and the same number of lines
- **AND** this holds for Performance, Security, Quality and Tech Stack

#### Scenario: A repository address with a credential

- **WHEN** a build file declares a repository at `https://deploy:s3cret@nexus.acme.example/repository/releases`
- **THEN** the address is masked for a public and for a private repository
- **AND** a properties file that escapes the colons, as in `https\://deploy\:s3cret@nexus.acme.example`, is masked too,
  even if a line break splits the address

#### Scenario: A public address

- **WHEN** a `pom.xml` names `https://repo.maven.apache.org/maven2` and its schema address, and a wrapper names
  `https\://services.gradle.org/distributions/gradle-9.2.0-bin.zip`
- **THEN** each address stays as written for a public and for a private repository

#### Scenario: A github.com address

- **WHEN** a `pom.xml` names `https://github.com/acme/parcel-kit` in its `scm` element
- **THEN** the address stays for a public repository and is masked for a private one or an unknown visibility

#### Scenario: An address in source code

- **WHEN** a Java or Kotlin class holds the address of a private service in its code
- **THEN** the class reaches the model as written, because this rule reads build files alone

### Requirement: Credential settings in Maven and Gradle files reach a model masked

For every Inspection kind, the password and token elements of a Maven settings file, the credentials of
`gradle.properties` and the secret-shaped values of a build script SHALL reach a model masked. A reference to an
environment variable or a property SHALL stay readable. A masked value SHALL keep its lines.

#### Scenario: A short password in Maven settings

- **WHEN** a file with a `<settings` element, under any name, holds `<password>kettle</password>` and a server header
  with a token
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack
- **AND** `<password>${env.NEXUS_PASSWORD}</password>` stays as written

#### Scenario: Credentials in gradle.properties

- **WHEN** `gradle.properties` gives `nexusPassword`, `systemProp.https.proxyPassword` or `signing.password` a value
- **THEN** each value is masked for every Inspection kind
- **AND** `signing.keyId` and `org.gradle.parallel` keep their values

#### Scenario: A package with the name token

- **WHEN** a version catalog declares the version of a package under the name `token`
- **THEN** the version stays readable
