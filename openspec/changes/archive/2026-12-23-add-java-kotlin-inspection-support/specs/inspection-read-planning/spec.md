# Spec Delta

## MODIFIED Requirements

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline whose read evidence does
not list, among its syntax languages, a language with syntax support that the selected snapshot holds. Choose a full
read with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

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

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax,
whether or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL
extend the list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus
Python if it has the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java and Kotlin
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java or Kotlin source is full with reason `baseline`

#### Scenario: A Rust file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Rust file
- **WHEN** a commit adds the first Rust file
- **THEN** the next read can be incremental and reads the Rust file as a changed file

#### Scenario: A Kotlin file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Kotlin file
- **WHEN** a commit adds the first Kotlin file
- **THEN** the next read can be incremental and reads the Kotlin file as a changed file

## ADDED Requirements

### Requirement: Incremental reads follow Java and Kotlin edges

An incremental read SHALL follow the imports, same-package references and calls of Java and Kotlin files in both
maps, under the existing limits. A use through a Kotlin typealias SHALL count as a call through a re-export. A use
through a Kotlin import alias SHALL reach the aliased declaration.

#### Scenario: A changed class brings in its callers

- **GIVEN** `OrderController.java` of the same package uses `OrderService.java` with no import, and `InvoiceJob.kt` of
  another package imports it
- **WHEN** only `OrderService.java` changes
- **THEN** the incremental read selects all three files
- **AND** a file of that package that references none of the three, and that none of them references, is not selected
  for that change

#### Scenario: A changed class with no access modifier

- **GIVEN** `OrderPolicy.java` declares a class with no access modifier, `OrderService.java` of its package uses
  it, and `OrderController.java` uses `OrderService`
- **WHEN** only `OrderPolicy.java` changes
- **THEN** the incremental read selects `OrderService.java` and, as the caller of a direct caller,
  `OrderController.java`

#### Scenario: A changed supertype

- **GIVEN** `Report.kt` calls `logChange` on an `OrderService`, and only its supertype's file, `BaseService.java`,
  declares `logChange`
- **WHEN** only `BaseService.java` changes
- **THEN** the incremental read selects `Report.kt`, because its entry references `BaseService.java`

#### Scenario: A changed class behind a typealias

- **GIVEN** `Aliases.kt` declares `typealias Orders = OrderService` and `Api.kt` calls `Orders` through it
- **WHEN** only the file that declares `OrderService` changes
- **THEN** the incremental read selects that file, `Aliases.kt` and `Api.kt`

#### Scenario: A caller through an import alias

- **GIVEN** `Report.kt` imports `OrderService as Orders` and calls it
- **WHEN** the file that declares `OrderService` changes or disappears
- **THEN** the incremental read selects `Report.kt`

#### Scenario: A deleted or renamed class

- **GIVEN** an unchanged Java or Kotlin file used a class at the last complete read
- **WHEN** the class is deleted or renamed, or the file that declared it is deleted or renamed
- **THEN** the incremental read selects the unchanged file from the previous map's references and calls

#### Scenario: A caller in a test source set

- **GIVEN** a test under `src/test` calls a changed class
- **WHEN** a Performance read widens
- **THEN** it does not select the test

### Requirement: Java and Kotlin keep the compact read baseline

A completed Java or Kotlin read SHALL store its import and same-package edges and only the calls that every language
stores: each call through a re-export, once per file, as a name and a path. For Java and Kotlin files those are the
calls through a Kotlin typealias alone. A version change during a paid read SHALL preserve the pinned work and the
existing lost-baseline behavior.

#### Scenario: Direct and same-package calls

- **WHEN** a file calls a method of a class it imports and a method of a class of its own package
- **THEN** the stored file keeps both references and stores neither call

#### Scenario: A call through a typealias

- **WHEN** a file calls `OrderService` twice through `Orders`, a typealias that `Aliases.kt` declares
- **THEN** the stored file holds `OrderService` and the path of `Aliases.kt` once, with no line

#### Scenario: A method that no selected file declares

- **GIVEN** several selected files export a method named `getId`
- **WHEN** a Java file calls `getId()` on a Lombok entity whose file declares no such method
- **THEN** the map records no call, the stored file holds none and the caller index links the file to no file that
  exports `getId`

#### Scenario: An older incremental pass resumes

- **WHEN** an interrupted incremental pass has pinned its selection and its baseline read Java or Kotlin as lines
- **THEN** finish on the pinned selection, record the baseline gap, preserve completed charges and publish without
  replacing the baseline
- **AND** if no attempt pinned a selection, re-plan a full read with reason `baseline` and continue without closing
  early
