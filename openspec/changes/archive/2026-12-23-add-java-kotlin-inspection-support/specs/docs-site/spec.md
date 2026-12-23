# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page lists language support

The guide SHALL list TypeScript, JavaScript, Go, Python, Rust, Java and Kotlin as fully supported and SHALL say that
every other inspectable language is read-only. It SHALL say in customer language what each level covers: symbols and
imports, static checks, verification by symbol and Tech Stack. It SHALL name the limits of Java and Kotlin support.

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
