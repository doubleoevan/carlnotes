# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page lists language support

The guide SHALL list TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin and PHP as fully supported and SHALL say
that every other inspectable language is read-only. It SHALL say in customer language what each level covers: symbols
and imports, static checks, verification by symbol and Tech Stack. It SHALL name the limits of Java and Kotlin support
and of PHP support.

#### Scenario: A reader has a Go service

- **WHEN** a reader checks whether Go is supported
- **THEN** the page lists Go with full support and says Tech Stack reads `go.mod`

#### Scenario: A reader has a Python service

- **WHEN** a reader checks whether Python is supported
- **THEN** the page lists Python with full support
- **AND** it says Tech Stack reads Python project and requirements files and checks PyPI

#### Scenario: A reader has a Rust service

- **WHEN** a reader checks whether Rust is supported
- **THEN** the page lists Rust with full support and says Tech Stack reads `Cargo.toml` and checks crates.io

#### Scenario: A reader has a Java or Kotlin service

- **WHEN** a reader checks whether Java or Kotlin is supported
- **THEN** the page lists both with full support and says Tech Stack reads `pom.xml` and Gradle build files and
  checks Maven Central

#### Scenario: A reader wants the limits of Java and Kotlin support

- **WHEN** a reader looks for what Java and Kotlin support leaves out
- **THEN** the page says a Topic with Java or Kotlin files, a Gradle Kotlin build script included, gets one full read
- **AND** it says a package folder below a Java or Kotlin source root is read even if its name is `build`, `out` or
  `demo`, and that `generated` and `__generated__` folders are skipped everywhere
- **AND** it says a Gradle project with no lockfile shows declared versions, a library on Google's Maven repository
  is skipped, and a package outside the reviewed list or a class behind a star import gets no adoption finding
- **AND** it says an extension function of a library counts only in a file that calls it once
- **AND** it says a build that needs more than 350 parents and BOMs leaves some versions unknown
- **AND** it says a password in a settings file or a call is found only if it holds a digit
- **AND** it says Java deserialization and XML external entities are not checked

#### Scenario: A reader has a PHP application

- **WHEN** a reader checks whether PHP is supported
- **THEN** the page lists PHP with full support and says Tech Stack reads `composer.json` and `composer.lock` and checks
  Packagist

#### Scenario: A reader wants the limits of PHP support

- **WHEN** a reader looks for what PHP support leaves out
- **THEN** the page says a Topic whose earlier Inspection read PHP as plain text gets one full read
- **AND** it says Blade and Twig templates are read as text, with their loops and no PHP inside them
- **AND** it says the local checks look for no unused code, no unused package and no import cycle
- **AND** it says a package with only a class map, and two packages with one namespace, get no feature recommendation
- **AND** it says that with no `composer.lock` only a requirement of one exact version is checked
- **AND** it says routes and services in Symfony's YAML files are not read, and XML external entities are not checked

## ADDED Requirements

### Requirement: The docs say what a model reads of a private package server

The guide's privacy section SHALL say that a model reads a placeholder in place of a private package server's name in a
package file, that a reader who may see the code reads the real name, and that a credential in an address is never kept.
It SHALL name what stays as written: package names, code, workflows and the text that people type. It SHALL promise
nothing that no test shows.

#### Scenario: A reader with a private feed

- **WHEN** a reader wonders what Carl's models see of a private NuGet, npm, Python, Cargo, Maven or Composer server
- **THEN** the page shows an address before and after
- **AND** no page still says that a whole address is blanked, except for an address that can't be split safely
