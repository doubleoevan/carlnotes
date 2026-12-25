# Spec Delta

## MODIFIED Requirements

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source with
its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod`, Python
with a supported project or requirements manifest, Rust with `Cargo.toml`, Java or Kotlin with a `pom.xml` or a Gradle
build file, PHP with `composer.json`, and C# with a `.csproj`. Unsupported choices SHALL grant no new access.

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
- **AND** a picked module keeps the build files of the folders above it: a parent `pom.xml`, the settings file, the root
  build file, `gradle.properties` and the version catalog

#### Scenario: Java or Kotlin source with no build file

- **WHEN** a selection holds Java or Kotlin source and no `pom.xml` or Gradle build file governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a `settings.gradle`, a version catalog or a `gradle.lockfile` alone qualifies no workspace

#### Scenario: A Composer project

- **WHEN** selected production PHP source sits below a readable `composer.json`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the `composer.json` of the nearest folder above its PHP files, and while no lock sits
  beside it the `composer.json` of each folder above up to the first with a lock

#### Scenario: PHP source with no Composer file

- **WHEN** a selection holds PHP source, such as a WordPress theme, and no `composer.json` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names PHP with `composer.json` among the supported choices
- **AND** neither a `composer.lock` alone nor a Blade or Twig template alone qualifies a workspace

#### Scenario: A .NET project

- **WHEN** selected production C# source sits below a readable `.csproj`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked project keeps the files above it that decide its packages: `Directory.Build.props`,
  `Directory.Build.targets`, `Directory.Packages.props`, `global.json` and `nuget.config`

#### Scenario: C# source with no project

- **WHEN** a selection holds C# source and no `.csproj` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a solution file, a `Directory.Packages.props` or a `packages.lock.json` alone qualifies no workspace
- **AND** the message names C# with a `.csproj` among the supported choices

### Requirement: Server code counts as frontend code only if it draws a page or a screen

Frontend rendering and bundle SHALL include a Rust, Go, Python, Java, Kotlin or C# file that uses a library for pages,
screens or the browser or holds a whole HTML page with a script or in a folder such as `web`, with its imports and
importers. A folder's name alone SHALL NOT be enough. `.html`, Razor, WebForms and XAML files and Android layouts SHALL
count alone. Mail templates, error pages, settings, schemas, SQL and shell scripts SHALL count only beside frontend code
or a bundler's configuration.

#### Scenario: A Rust backend

- **WHEN** a repository holds a Rust service with a `web` crate, a `client` module, `Lazy::new`, settings and SQL files,
  and no code that draws a page or a screen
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

- **WHEN** a repository holds a Go handler in a `web` folder, or a SQLAlchemy model with `relationship("Item",
  lazy="select")` in a `client` folder, and no frontend code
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

#### Scenario: An ASP.NET Core API

- **WHEN** a repository holds controllers in a `Web` folder, settings files and no Razor, XAML or script file
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: Razor pages and Blazor components

- **WHEN** a repository holds `.cshtml` and `.razor` files, the `.cshtml.cs` file behind a page and an API controller
- **THEN** Frontend rendering and bundle reads the pages, the components and the code behind them, and leaves the
  controller out

#### Scenario: Mail templates and an error page

- **WHEN** an ASP.NET Core API holds `Emails/Reminder.cshtml` and `Pages/Error.cshtml` and no other markup
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** beside `Pages/Index.cshtml` it reads all three

#### Scenario: A desktop, mobile or game screen

- **WHEN** a C# file uses WPF, Windows Forms, .NET MAUI, WinUI, Avalonia or Unity's UI
- **THEN** Frontend rendering and bundle reads that file

### Requirement: A large selection is estimated on the inspections worker

The api and the scheduled sweep SHALL measure a selection from the repository's tree listing and the files that shape
it, before they read another file of it to estimate a read. These are the root workspace manifests, `package.json`,
`pnpm-workspace.yaml`, `go.work` and `Cargo.toml`, its Git attributes, and the .NET project files that show which
projects are tests. A person's estimate SHALL run on the inspections worker, and the api SHALL read none of the
repository's source for it. A selection whose measured size is at most 50,000,000 bytes SHALL take a slot on the
`inspection-previews` queue, and a larger one a slot on the `inspections` queue. The scheduled sweep SHALL estimate a
selection of up to 50,000,000 bytes itself and SHALL wait up to 5 minutes for a larger one. A preview that fails or
outlasts its caller's wait SHALL charge nothing and SHALL return the default quote of the Inspection's kind, except that
a client that polls SHALL get a pending response while the preview runs.

#### Scenario: A small selection

- **WHEN** a preview measures a selection of 50,000,000 bytes or less
- **THEN** a person's preview runs on the `inspection-previews` queue, and the sweep's own preview reads the selection
  in the sweep
- **AND** the api reads no file of the selection

#### Scenario: A large selection

- **WHEN** a preview measures a selection above 50,000,000 bytes
- **THEN** the calling process reads no file of the selection but the ones that measure it
- **AND** the preview returns the quote that the inspections worker estimated

#### Scenario: A preview outlasts a request

- **WHEN** a person's request has waited 90 seconds for a large selection's preview
- **THEN** the request returns the default quote of the Inspection's kind and nothing is charged
- **AND** the preview keeps running for up to its 5 minutes

#### Scenario: A repeated request

- **WHEN** the same person asks for the same preview while it runs
- **THEN** the request joins that preview and no second read starts

#### Scenario: No slot is free in time

- **WHEN** no slot estimates a scheduled Inspection's large selection within 5 minutes
- **THEN** the scheduled Inspection uses the default quote of its kind, and the preview itself charges nothing

#### Scenario: A client that polls waits a few seconds a request

- **WHEN** the web app or the mobile app asks for an estimate that takes longer than 4 seconds
- **THEN** each request returns a pending response after 4 seconds, and a later one returns the estimate
- **AND** the person sees one loading state from the first request to the last

### Requirement: Credential settings in .NET, Yarn and Bun files reach a model masked

For every Inspection kind, the passwords and API keys of a `nuget.config` and the tokens of `.yarnrc.yml` and
`bunfig.toml` SHALL reach a model masked. So SHALL a password and a key in a command, a property, an attribute or a
variable of a .NET build file. A reference to an environment variable SHALL stay readable. A masked value SHALL keep its
lines.

#### Scenario: A NuGet source with a password

- **WHEN** a `nuget.config` holds `<add key="ClearTextPassword" value="kettle" />` and an `apikeys` section
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack
- **AND** `value="%NUGET_TOKEN%"` stays as written
- **AND** the placeholder `your-password-here` stays too, and `Example-kettle9` is masked, because it has a digit

#### Scenario: A key in a command of a project file

- **WHEN** a `.csproj` runs `dotnet nuget push app.nupkg -k k3y-4f9a2c` or `nuget setapikey k3y-4f9a2c` in an `Exec`, or
  gives it `EnvironmentVariables="FEED_TOKEN=k3y-4f9a2c"`
- **THEN** the key is masked for every Inspection kind
- **AND** `-k $(NuGetApiKey)` stays as written

#### Scenario: Tokens of npm clients

- **WHEN** `.yarnrc.yml` sets `npmAuthToken` and `bunfig.toml` sets a registry's `token` or `password`
- **THEN** each value is masked for every Inspection kind
- **AND** `npmAuthToken: "${NPM_TOKEN}"` stays as written

## RENAMED Requirements

- FROM: `### Requirement: A Rust, Go, Python, Java or Kotlin file is frontend code only if it draws a page or a screen`
- TO: `### Requirement: Server code counts as frontend code only if it draws a page or a screen`

## ADDED Requirements

### Requirement: .NET build output and generated files are not ordinary source

Every kind SHALL exclude `*.Designer.cs`, `*.g.cs`, `*.g.i.cs` and `*.generated.cs` in any letter case, a migration's
model snapshot, a `.cs` file below `bin/` or `obj/`, and every file below a `bin/` or `obj/` folder beside a .NET
project file. `packages.lock.json` SHALL be excluded from ordinary source. Tech Stack SHALL admit it, `packages.config`
and `global.json` as bounded metadata beside a selected project.

#### Scenario: Build output

- **WHEN** a repository commits `src/Api/obj/project.assets.json` and `src/Api/bin/Release/appsettings.json` beside
  `src/Api/Api.csproj`
- **THEN** neither is inspectable for any kind

#### Scenario: A bin folder of scripts

- **WHEN** a repository holds `bin/deploy.sh` and `bin/release.ts` with no .NET project file beside the folder
- **THEN** both are inspectable

#### Scenario: Generated code

- **WHEN** files are named `Resources.Designer.cs`, `Form1.designer.cs`, `Visit.g.cs`, `App.g.i.cs`,
  `Client.Generated.cs` and `ClinicContextModelSnapshot.cs`
- **THEN** none is inspectable
- **AND** a hand-written migration, a file named `ModelSnapshot.cs` and `src/Cars/CarModelSnapshot.cs` are

#### Scenario: Project files and markup

- **WHEN** a repository holds a `.csproj`, `Directory.Build.props`, a `.targets` file, a `.sln`, a `.slnx`,
  `nuget.config`, `web.config`, a `.cshtml`, a `.razor`, an `.aspx`, a `.xaml` and an `.axaml` file
- **THEN** Performance, Security and Quality can inspect each
- **AND** Tech Stack reads those that decide a project's packages

### Requirement: A designer file links the code that uses its classes and is never inspected

The source reader SHALL read a designer file beside the `.dbml`, `.edmx`, `.xsd`, `.aspx`, `.ascx` or `.master` file of
the same base name in any letter case, and only to link the code that uses its classes. No model SHALL read it, and no
map entry, finding, grade or price SHALL count it. It SHALL follow the rules of a C# file in its folder, with a limit of
1,000,000 bytes for one and 20,000,000 bytes for all. No other designer file SHALL be read.

#### Scenario: LINQ to SQL

- **GIVEN** `Shop.designer.cs` stands beside `Shop.dbml` and declares the data context and its tables
- **WHEN** a loop in `OrderReport.cs` reads one order of that context for each id
- **THEN** the loop is a candidate for a query in a loop
- **AND** the map has no entry for the designer file and no reference to it

#### Scenario: The older Entity Framework

- **WHEN** `Shop.Designer.cs` stands beside `Shop.edmx`
- **THEN** the reader links the code that uses its context and its entities

#### Scenario: A typed dataset

- **WHEN** `shop.designer.cs` stands beside `Shop.xsd`
- **THEN** the reader links the code that uses its table adapters

#### Scenario: A WebForms page

- **GIVEN** `Search.aspx.designer.cs` declares the label `Results` of `Search.aspx`
- **WHEN** `Search.aspx.cs` writes a text of the request into `Results.Text`
- **THEN** the line is a candidate for raw HTML

#### Scenario: Other designer files

- **WHEN** a repository holds `Form1.Designer.cs`, `Resources.Designer.cs` and the designer file of a migration
- **THEN** the source reader gets none of them

#### Scenario: A designer file that ends the reader

- **WHEN** the source reader ends each time it gets a designer file
- **THEN** every file of the selection is read together without it, and no file is recorded as unread

### Requirement: The sweep's own estimate leaves its job its memory

The scheduled sweep SHALL estimate one small selection at a time in its own process. The source reader SHALL get 45
seconds and 512 MiB for such a read. An estimate whose read passes a limit SHALL fall back to the default quote. The
rule SHALL hold for every language, and the inspections worker SHALL keep the source reader's own limits.

#### Scenario: Several small selections at once

- **WHEN** the sweep asks for three estimates of small selections at once
- **THEN** it takes the snapshot of the second only after it has read the source of the first

#### Scenario: The limits of the source reader

- **WHEN** the sweep and the inspections worker estimate the same read
- **THEN** both give the same quote
- **AND** the source reader gets 45 seconds and 512 MiB from the sweep, and its own limits from the worker

### Requirement: In a .NET path a capitalized folder is a namespace

In a .NET file's path a folder that starts with a capital letter SHALL be read as a namespace and not as a category. The
last part of its name SHALL still count if it names generated code, fixtures, mocks, snapshots, samples, examples or
demos, and a benchmark word in any part. Each language SHALL list its own exceptions. MSBuild settings below `build/`
SHALL be read. The rule SHALL apply to selection, reading order and the filter of stored findings and package evidence.

#### Scenario: Namespaces named like categories

- **WHEN** files sit in `src/Insurance/Coverage/`, `src/Orders/Vendor/`, `src/Catalog/Design/` and `src/Projects/Build/`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: Folders that stay out

- **WHEN** files sit in `src/Api/Generated/`, `tests/Api/Fixtures/`, `Samples/Basic/`, `src/Clinic.Samples/` and
  `src/Clinic.Benchmarks.Core/`
- **THEN** none is inspectable

#### Scenario: Lower case

- **WHEN** a `.cs` file sits in `build/` or `samples/`
- **THEN** the folder rules of every language apply and the file is excluded

#### Scenario: Settings that projects share

- **WHEN** a repository holds `build/Common.props`, `build/Packages.targets` and `build/publish.ts`
- **THEN** the first two are inspectable and the script is not

#### Scenario: Another language

- **WHEN** a TypeScript file sits in `src/Coverage/`
- **THEN** the folder rules of every language apply to it

### Requirement: C# tests follow the per-kind test rule

A .NET file SHALL follow each kind's test rule if a folder above it is named as a test or its project file declares one,
with a test SDK or `IsTestProject`. Such a name is `Test` or `Tests`, or ends in `Test`, `Tests`, `Spec` or `Specs`
after a separator, a digit or a lower-case letter, a plural also after a capital letter. At most 64 project files SHALL
be read for this before the selection: those that no name settles, with a file named like a test class and no start file
of an app.

#### Scenario: A test project by its name

- **WHEN** files sit in `tests/Clinic.Api.Tests/` and `src/ClinicSpecs/`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test project by its content

- **WHEN** `src/Clinic.Checks/Clinic.Checks.csproj` references `Microsoft.NET.Test.Sdk` and holds `BookingTests.cs`
- **THEN** every file of that project follows the test rule, in the estimate and in the pinned read

#### Scenario: Names that only look like tests

- **WHEN** projects are named `Contest`, `Latest` and `Clinic.Testing.Tools` with no test SDK
- **THEN** none is a test project

#### Scenario: An app with its tests inside

- **WHEN** a web project with its own `Program.cs` references a test SDK and holds `VisitTests.cs`
- **THEN** its files count as production code, and its project file is not read before the selection

#### Scenario: More project files than the limit

- **WHEN** 65 projects hold a file named like a test class and no name settles any of them
- **THEN** the first 64 by path are read, the last one counts as production code, and the Inspection finishes

#### Scenario: Project files that cannot be read

- **WHEN** GitHub fails twice while the project files are read
- **THEN** the failure is reported, every project counts as production code, and the selection goes on

#### Scenario: Test packages

- **WHEN** a test project declares `xunit` and `Moq`
- **THEN** Tech Stack keeps the project file, excludes the test calls and sends no request for the two packages

### Requirement: A subject reads the C# files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a C# file that holds one of its
operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL include
C# files and `appsettings` files by the same path rule as other languages. The names of C# operations SHALL NOT widen a
subject for another language.

#### Scenario: An operation with no static check

- **WHEN** a C# class reads rows with a compiled query, another holds a `Channel` and a third one sets
  `ServerCertificateCustomValidationCallback`
- **THEN** Database queries, Concurrency and jobs and Cryptography read those files

#### Scenario: Limits in a file of their own

- **WHEN** `ResilienceOptions.cs` limits the retries of a model call and `appsettings.json` sets the worker count
- **THEN** AI guardrails reads the class and Worker reliability reads the settings file

#### Scenario: Ordinary code

- **WHEN** a service maps a list with `Select` and formats a date, with no query, model call or cryptography
- **THEN** none of those subjects has a file to read for it
