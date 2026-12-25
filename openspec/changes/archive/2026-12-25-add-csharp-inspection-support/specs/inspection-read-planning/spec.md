# Spec Delta

## MODIFIED Requirements

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline whose read evidence does not
list, among its syntax languages, a language with syntax support that the selected snapshot holds. Choose a full read
with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

#### Scenario: The first incremental read after the source reader ships

- **GIVEN** a Topic whose read baseline has a map from the earlier reader, of map version 1
- **WHEN** its next Inspection is planned
- **THEN** the plan is a full read with reason baseline
- **AND** nothing fails

#### Scenario: An unreadable baseline

- **WHEN** the stored read baseline cannot be decrypted, unzipped or parsed, or its map has no file list, or a file
  lacks its path, hash, size, imports, importers, unresolved imports, symbols or queries
- **THEN** the plan is a full read with reason baseline
- **AND** the worker logs a warning and sends it to Sentry
- **AND** the rechecks call the model for every outstanding finding, as with a missing baseline

#### Scenario: A line-based Python baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline from before Python syntax support
- **WHEN** its selected snapshot includes a Python file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks

#### Scenario: Only a complete read restores eligibility

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next eligible Python read still requires a full read
- **AND** after a complete refresh an unchanged Python file with zero calls can support incremental planning

#### Scenario: No selected Python

- **WHEN** an otherwise compatible Topic contains Python only under excluded paths or has no Python
- **THEN** releasing Python support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Rust baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took Rust files as lines
- **WHEN** its selected snapshot includes a Rust file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: One full read restores Rust eligibility

- **WHEN** the full read of a Rust selection completes
- **THEN** the next Inspection can be incremental, and an unchanged Rust file with zero calls can support its planning
- **AND** a partial refresh leaves the last complete baseline in place and the next read is still full

#### Scenario: No selected Rust

- **WHEN** an otherwise compatible Topic has no Rust source or has Rust only under excluded paths
- **THEN** releasing Rust support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Java or Kotlin baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read parsed neither Java nor Kotlin as syntax
- **WHEN** its selected snapshot includes a `.java`, `.kt` or `.kts` file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks

#### Scenario: A partial Java or Kotlin refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with Java or Kotlin source is full again
- **AND** after a complete refresh an unchanged Java or Kotlin file with zero calls can support incremental planning

#### Scenario: No selected Java or Kotlin

- **WHEN** an otherwise compatible Topic contains Java and Kotlin only under excluded paths or has neither
- **THEN** releasing Java and Kotlin support alone causes no full read and the existing map version remains usable

#### Scenario: A Gradle Kotlin build script alone

- **GIVEN** an inspected Topic whose baseline read parsed no Kotlin as syntax
- **WHEN** its selected snapshot holds `build.gradle.kts` and no other `.java`, `.kt` or `.kts` file
- **THEN** the plan is a full read with reason `baseline`, because a `.kts` file counts as Kotlin

#### Scenario: A line-based PHP baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took PHP files as lines
- **WHEN** its selected snapshot includes a `.php` or `.phtml` file or a Drupal file such as `shop.module`, even one
  with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: A partial PHP refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with PHP source is full again
- **AND** after a complete refresh an unchanged PHP file with zero calls can support incremental planning

#### Scenario: No selected PHP

- **WHEN** an otherwise compatible Topic has no PHP source, has PHP only under excluded paths or holds only `.blade.php`
  files
- **THEN** releasing PHP support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based C# baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took C# files as lines
- **WHEN** its selected snapshot includes a `.cs` file, even one with no usings or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks, and the map version stays 2

#### Scenario: A partial C# refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with C# source is full again
- **AND** after a complete refresh an unchanged C# file with zero calls can support incremental planning

#### Scenario: No selected C#

- **WHEN** an otherwise compatible Topic has no C# source, or has C# only in generated files or below `bin/` and `obj/`
- **THEN** releasing C# support alone causes no full read and the existing map version remains usable

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax, whether
or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL extend the
list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus Python if it has
the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java, Kotlin, PHP and C#
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java, Kotlin, PHP or C# source is full with reason `baseline`

#### Scenario: A Rust file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Rust file
- **WHEN** a commit adds the first Rust file
- **THEN** the next read can be incremental and reads the Rust file as a changed file

#### Scenario: A Kotlin file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Kotlin file
- **WHEN** a commit adds the first Kotlin file
- **THEN** the next read can be incremental and reads the Kotlin file as a changed file

#### Scenario: A PHP file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no PHP file
- **WHEN** a commit adds the first PHP file
- **THEN** the next read can be incremental and reads the PHP file as a changed file

#### Scenario: A C# file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no C# file
- **WHEN** a commit adds the first C# file
- **THEN** the next read can be incremental and reads the C# file as a changed file

## ADDED Requirements

### Requirement: Incremental reads follow C# edges

An incremental read SHALL follow the type references, the parts of partial types and the calls of C# files in both maps,
under the existing limits. A `global using` SHALL bring in only the files that take a name through it. A call through a
`global using` alias SHALL count as a call through a re-export.

#### Scenario: A changed class brings in its callers

- **GIVEN** `VisitController.cs` uses `VisitService.cs` through a using and `Reminders.cs` of the same namespace uses it
  with none
- **WHEN** only `VisitService.cs` changes
- **THEN** the incremental read selects all three files
- **AND** a file of that namespace that references none of the three, and that none of them references, is not selected

#### Scenario: A changed part of a type

- **GIVEN** `Visit.cs` and `Visit.Billing.cs` are parts of one type, and `Report.cs` calls a method of the second
- **WHEN** only `Visit.cs` changes
- **THEN** the incremental read selects `Visit.Billing.cs` and `Report.cs`

#### Scenario: A changed base type

- **GIVEN** `Report.cs` calls `Log` on a `VisitService`, and only its base type's file, `BaseService.cs`, declares `Log`
- **WHEN** only `BaseService.cs` changes
- **THEN** the incremental read selects `Report.cs`

#### Scenario: A changed global using

- **GIVEN** `GlobalUsings.cs` brings in `Acme.Billing`, two files take a name through it and 40 files don't
- **WHEN** only `GlobalUsings.cs` changes
- **THEN** the incremental read selects the two files and not the 40

#### Scenario: A changed type behind a global using

- **GIVEN** `VisitService.cs` uses `Invoice` through a `global using`
- **WHEN** only `Invoice.cs` changes
- **THEN** the incremental read selects `VisitService.cs`
- **AND** a file that uses another type of `Acme.Billing` through the same directive is not selected for that change

#### Scenario: A changed type behind a global alias

- **GIVEN** `GlobalUsings.cs` holds an alias for `VisitSchedule` and `VisitService.cs` calls it by the alias
- **WHEN** only `VisitSchedule.cs` changes
- **THEN** the incremental read selects `GlobalUsings.cs` and `VisitService.cs`

#### Scenario: A changed class behind a page

- **WHEN** `Index.cshtml.cs` changes and `Index.cshtml` shows its values
- **THEN** the incremental read selects the page too

#### Scenario: A deleted or renamed type

- **GIVEN** an unchanged C# file used a type at the last complete read
- **WHEN** the type is deleted or renamed, or the file that declared it is deleted or renamed
- **THEN** the incremental read selects the unchanged file from the previous map's references and calls

#### Scenario: A class behind an interface

- **GIVEN** a controller calls `IVisitService`, which `VisitService` implements and `Program.cs` registers
- **WHEN** only `VisitService.cs` changes
- **THEN** the incremental read selects `IVisitService.cs` and `Program.cs`
- **AND** the controller is not selected for that change, and the docs name this limit

#### Scenario: A caller in a test project

- **GIVEN** a test of `Acme.Visits.Tests` calls a changed class
- **WHEN** a Performance read widens
- **THEN** it does not select the test

### Requirement: C# keeps the compact read baseline

A completed C# read SHALL store its references and only the calls that every language stores: each call through a
re-export, once per file, as a name and a path. For C# files those are the calls through a `global using` alias alone. A
version change during a paid read SHALL preserve the pinned work and the existing lost-baseline behavior.

#### Scenario: Direct calls

- **WHEN** a file calls a method of a class that it reaches through a using, and one of its own namespace
- **THEN** the stored file keeps both references and stores neither call

#### Scenario: A call through a global alias

- **WHEN** a file calls `Create` twice through an alias that `GlobalUsings.cs` holds
- **THEN** the stored file holds `Create` and the path of `GlobalUsings.cs` once, with no line

#### Scenario: An older incremental pass resumes

- **WHEN** an interrupted incremental pass has pinned its selection and its baseline read C# as lines
- **THEN** finish on the pinned selection, record the baseline gap, preserve completed charges and publish without
  replacing the baseline
- **AND** if no attempt pinned a selection, re-plan a full read with reason `baseline` and continue without closing
  early
