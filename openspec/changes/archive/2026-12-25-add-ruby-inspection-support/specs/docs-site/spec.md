# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page lists language support

The guide SHALL list TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte and Ruby as fully
supported and SHALL say that every other inspectable language is read-only. It SHALL say in customer language what each
level covers: symbols and imports, static checks, verification by symbol and Tech Stack. It SHALL name the limits of
Java and Kotlin support, of PHP and C# support, of Vue and Svelte support and of Ruby support.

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
- **THEN** the page lists both with full support and says Tech Stack reads `pom.xml` and Gradle build files and checks
  Maven Central

#### Scenario: A reader wants the limits of Java and Kotlin support

- **WHEN** a reader looks for what Java and Kotlin support leaves out
- **THEN** the page says a Topic with Java or Kotlin files, a Gradle Kotlin build script included, gets one full read
- **AND** it says a package folder below a Java or Kotlin source root is read even if its name is `build`, `out` or
  `demo`, and that `generated` and `__generated__` folders are skipped everywhere
- **AND** it says a Gradle project with no lockfile shows declared versions, a library on Google's Maven repository is
  skipped, and a package outside the reviewed list or a class behind a star import gets no adoption finding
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

#### Scenario: A reader has a .NET service

- **WHEN** a reader checks whether C# is supported
- **THEN** the page lists C# with full support and says Tech Stack reads `.csproj` files, `Directory.Packages.props` and
  `packages.lock.json` and checks NuGet

#### Scenario: A reader wants the limits of C# support

- **WHEN** a reader looks for what C# support leaves out
- **THEN** the page says a Topic with C# files gets one full read
- **AND** it says generated files, `bin` and `obj` are skipped, and Razor and XAML files are read as text
- **AND** it says a class that callers reach only through an interface does not bring those callers into an incremental
  read
- **AND** it says a floating version needs a lockfile, and a package that Carl doesn't know gets no adoption finding
- **AND** it says Unity packages and Paket files are not read, and that XML external entities are not checked

#### Scenario: A reader has a Vue or Svelte project

- **WHEN** the reader checks what a Health Code Inspection covers
- **THEN** the guide explains that scripts and templates belong to one file, that findings link to the
  original lines and that Tech Stack uses the project's npm dependencies and verified component uses
- **AND** it explains how a selected component previously read as text leads to one full read, while
  ordinary TypeScript and JavaScript modules alone do not require that refresh

#### Scenario: Framework conventions and their limits

- **WHEN** a reader checks how Carl follows a component
- **THEN** give examples of Nuxt auto-imports, SvelteKit routes and `$lib`, and static aliases
- **AND** explain that Carl keeps unresolvable uses in scope without guessing their targets, runs no project
  configuration and reads only a damaged block as text while checking the rest as code

#### Scenario: A reader has a Rails application

- **WHEN** a reader checks whether Ruby is supported
- **THEN** the page lists Ruby with full support and says Tech Stack reads the Gemfile, its lock and gemspecs and checks
  RubyGems.org

#### Scenario: A reader wants the limits of Ruby support

- **WHEN** a reader looks for what Ruby support leaves out
- **THEN** the page says a Topic whose earlier Inspection read Ruby as plain text gets one full read
- **AND** it says ERB, Haml and Slim templates are read as code with the action that renders them
- **AND** it says a method that Ruby only makes while it runs is not followed, and names `method_missing` as the example
- **AND** it says the local checks look for no unused code, no unused gem and no import cycle
- **AND** it says a Gemfile is read and never run, and that a gem outside the reviewed list gets no feature
  recommendation
- **AND** it says that with no `Gemfile.lock` only a requirement of one exact version is checked
