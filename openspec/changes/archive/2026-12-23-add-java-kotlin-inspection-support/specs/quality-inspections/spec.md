# Spec Delta

## ADDED Requirements

### Requirement: Java and Kotlin structure leads use length and nesting

Code Quality SHALL report a structure lead for a Java method or a Kotlin function that passes the existing length or
nesting limit, and for a Java or Kotlin file over the existing line limit. The limit of three public declarations
SHALL NOT apply to a Java or Kotlin file. A Gradle build script SHALL get no structure lead.

#### Scenario: A long method and a deeply nested function

- **WHEN** a Java method runs past 80 lines and a Kotlin function nests past 4 levels
- **THEN** each gets a `functionStructure` lead with its name, path and lines

#### Scenario: A file with many public declarations

- **WHEN** a Kotlin file of 120 lines declares a sealed interface and five classes that implement it
- **THEN** the file gets no `fileStructure` lead
- **AND** a Java or Kotlin file over 400 lines still gets one

#### Scenario: A build script

- **WHEN** `build.gradle.kts` holds a block of 120 lines
- **THEN** it gets no structure lead

### Requirement: A guide is read beside its Maven or Gradle build files

Agent readiness SHALL read `pom.xml`, `build.gradle`, `settings.gradle` and their Kotlin forms with the guides of a
repository, because a documented build command is checked against them. The architecture read of every Inspection kind
SHALL get the text of the same files.

#### Scenario: The guide of a Gradle build

- **WHEN** a repository holds `AGENTS.md`, `settings.gradle.kts` and `orders/build.gradle.kts`
- **THEN** Agent readiness reads the guide and both build files

#### Scenario: The architecture of a Gradle build

- **WHEN** the architecture read of a Gradle repository is made
- **THEN** its prompt holds the included projects of `settings.gradle.kts` and the text of each module's build file

### Requirement: Cleanup makes no reachability claim about Java or Kotlin

Code Quality SHALL NOT report a Java or Kotlin file, export or dependency as unreachable or unused from static
callers alone. A framework loads these classes by annotation scan, manifest, service file or reflection, and the map
does not see it. A Java or Kotlin file SHALL NOT switch reachability off for the other languages of the selection.

#### Scenario: A bean with no caller

- **WHEN** a `@Component` class has no selected caller
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for it

#### Scenario: Files of one package

- **WHEN** two files of one package use each other
- **THEN** Quality reports no import cycle for them

#### Scenario: A declared artifact with no bound use

- **WHEN** a build file declares an artifact and no selected file uses a package the reviewed table maps to it
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: A Kotlin precondition beside scripts

- **WHEN** a mixed selection holds a Kotlin file that calls `require(amount > 0)` and unused TypeScript exports
- **THEN** the TypeScript files keep their reachability leads

#### Scenario: Module boundaries and duplication

- **WHEN** a Java file of one module uses a class of another module's internal package, and two Kotlin functions
  repeat one block
- **THEN** Quality still reviews the module boundary from the resolved reference and the duplication as today
