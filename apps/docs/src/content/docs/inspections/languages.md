---
title: Languages in inspections
description: >-
  Which languages Carl follows from file to file, what his local checks look for in each one, and the limits that
  explain a result.
sidebar:
  order: 4
---

Carl inspects a repository in any language below. Before he reads, local checks point him at code worth a look. How
much they tell him depends on the language.

| Support | Languages | What the local checks do |
| --- | --- | --- |
| Full | TypeScript, JavaScript, Vue, Svelte, Python, Go, Rust, Java, Kotlin, PHP, C#, Ruby and Swift | Parse each file, list its functions and types, and follow imports and calls between files. Tech Stack checks the packages. |
| Read-only | [Other languages](#other-languages) | Match patterns in the text. They miss how files connect. Tech Stack checks no packages. |

These rules hold for every fully supported language:

- **A match is a lead.** Carl reads the code and reports an issue only if the code supports it.
- **Carl parses your code.** He never runs or compiles it. A call on a value of unknown type links to no function.
- **Tests.** Performance and Tech Stack skip test code. Security reads tests for secrets, and Code Quality reads them in
  full.
- **Generated code stays out.** So do dependencies, build output and file names that contain `.gen.`, `.generated.`,
  `_pb2.` or `.pb.`.
- **Packages.** Tech Stack checks no advisory database. One inspection looks up at most 1,000 packages. If a registry
  stays down, **Show incomplete checks** lists the gaps.
- **Private repositories.** Carl looks up a package only if a public source shows that it is public.
  [Package names](/docs/inspections/private-repositories/#package-names) has the rule for each language.

Some checks are off for a language because of how the language loads code:

| Check | Off for |
| --- | --- |
| Import cycles | Rust, Java, Kotlin, PHP, C# and Ruby |
| Unused code and unused packages | Java, Kotlin, PHP, C# and Ruby |

In these six languages Code Quality takes a lead from a file over 400 lines. It also takes one from a function over 80
lines or nested four levels deep.

## TypeScript and JavaScript

Carl follows imports and calls between your files, with JSX and TSX.

- **Looks for**: a query in a loop, an unsafe call and an overgrown function. For Code Quality also unused code and
  dependencies, import cycles, module boundaries and matching code.
- **Packages**: npm. For each file Carl takes the nearest `package.json` above it that names the package, with the
  version in the nearest lockfile.
- **Limits**: a folder with its own lockfile is a project of its own, so Carl looks no further up. He reads entry points
  and exclusions from `knip.json` and `knip.jsonc` and never runs Knip.

## Vue and Svelte

Carl reads a `.vue` or `.svelte` file as one component, and issue links point to the original lines. He follows
explicit imports, literal aliases such as `@` for `./src`, Nuxt components and composables, and SvelteKit loaders.

- **Looks for**: a request for each row, a growing list rendered in full and a deep watcher that saves a whole list on
  every edit. Also requests that run one after another, raw HTML and calls that use untrusted values.
- **Packages**: npm. If the code gives a tag no owner, Carl checks the component lists of the declared packages.
- **Skips**: `.nuxt`, `.output` and `.svelte-kit`.
- **Limits**: if a plugin chooses a component at runtime, Carl leaves that link open. He reads a block in another
  language such as Pug as text.

## Python

Carl follows calls through packages, including names that `__init__.py` exports.

- **Looks for**: repeated Django or SQLAlchemy queries, blocking work in an async handler and batches of tasks with no
  limit.
- **Packages**: `pyproject.toml`, requirements files and `Pipfile`, with the versions in `uv.lock`, `poetry.lock` or
  `Pipfile.lock`, on PyPI. Carl skips private indexes and local replacements.
- **Tests**: `tests/`, `test_*.py`, `*_test.py` and `conftest.py`.
- **Skips**: `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `.tox`, `.nox`, `build`, `dist`, the tool caches
  and folders that end in `.egg-info`.
- **Limits**: a lockfile alone doesn't tell Carl which packages you chose. Include the dependency file.

## Go

Carl follows imports and calls between your Go files.

- **Looks for**: queries in a loop, SQL reads with no limit, and calls that wait for a file, a web request or a command.
  Shell commands, raw SQL, raw HTML and file paths that take a changing value.
- **Packages**: each module that `go.mod` requires directly, with the version confirmed in `go.sum`, on the Go module
  proxy. An issue names a new feature for a function you call, a breaking change, a deprecated module or a version that
  its author retracted.
- **Limits**: Carl skips modules marked `// indirect` and modules that you replace with a local folder. A new major
  version has its own module path, such as `example.com/router/v6`, so the issue tells you to change each import.

## Rust

Carl follows calls through the modules of a crate and between the crates of a Cargo workspace.

- **Looks for**: sqlx, Diesel, SeaORM and MongoDB queries in a loop, SQL reads with no limit, and blocking calls or
  `std::thread::sleep` in async code. Shell commands, raw SQL and file paths that take a changing value, and crates and
  public items that nothing uses.
- **Packages**: each crate that a `Cargo.toml` declares, with the version in `Cargo.lock`, on crates.io. A release that
  needs a newer Rust than your `rust-version` gets no recommendation, and neither does a yanked one.
- **Tests**: `tests/`, `benches/`, `*_test.rs`, and code marked `#[cfg(test)]` or `#[test]`.
- **Skips**: `target` and `vendor`.
- **Limits**:
  - The checks expand no macro, resolve no trait and run no build script.
  - Carl looks up no crate from git, another registry, `[patch]` or `[replace]`.
  - Carl can't match a crate that sets its own library name, such as `md-5`, to its calls.
  - crates.io allows one request a second, so 300 direct crates take about five minutes.

## Java and Kotlin

Carl follows calls between files, between the modules of a Maven or Gradle build, and between Java and Kotlin.

- **Looks for**: JPA, JDBC and repository queries in a loop, `findAll()` with no page, and blocking calls in WebFlux and
  coroutine code. Shell commands, raw SQL and file paths that take a changing value, and passwords in code, settings
  files and Gradle scripts.
- **Packages**: `pom.xml`, Gradle build files, `gradle/libs.versions.toml` and `gradle.lockfile`, on Maven Central. Carl
  follows parent POMs and BOMs, so he knows a version that Spring Boot manages.
- **Tests**: `src/test`, `src/androidTest`, `src/testFixtures` and classes named like `OrderTest` or `OrderIT`.
- **Skips**: `build`, `target`, `out`, `.gradle` and `generated-sources`.
- **Limits**:
  - A Gradle project with no lockfile shows **Declared** in place of **Installed**, because Gradle can pick a higher
    version.
  - A feature recommendation needs a library on Carl's reviewed list, such as Spring, Jackson or OkHttp, and an import
    that names the class.
  - Carl skips `androidx` and `com.google.android` libraries, test dependencies and annotation processors.
  - The checks don't look for unsafe Java deserialization or XML external entities.

## PHP

Carl follows calls between files through Composer's autoload rules, `require` paths, Laravel facades and class aliases.

- **Looks for**: Eloquent and Doctrine relations read once for each row, also in Blade and Twig templates, and queries
  in a loop. Web requests and `sleep` while a visitor waits, and shell commands, `unserialize`, raw SQL and raw HTML
  that take a changing value.
- **Packages**: `require` and `require-dev` in `composer.json`, with the version in `composer.lock`, on Packagist. Carl
  reports an abandoned package and skips one from a local path, git, a branch such as `dev-main` or your own Composer
  server.
- **Tests**: `test` and `tests` folders and classes named like `OrderTest` or `OrderCest`.
- **Skips**: `vendor`, `bootstrap/cache`, `public/build`, Laravel's `storage` and framework folders such as `wp-admin`.
- **Limits**:
  - A package with only a class map, such as PHPUnit, gets no feature recommendation.
  - An inherited method such as `$this->hasMany()` and a helper such as `collect()` don't count as calls to a package.
  - With no `composer.lock` Carl checks only a requirement of one exact version.
  - `echo` gets a lead only for PHP's own request variables, such as `$_GET`.

## C#

Carl follows calls between files through namespaces, `using` lines and project references. A Razor, WebForms or XAML
page links to the class behind it.

- **Looks for**: queries in a loop with Entity Framework, Dapper and ADO.NET, `ToList` with no limit, and `.Result` or
  `.Wait()` while a visitor waits. Shell commands, unsafe deserialization and raw SQL that take a changing value, and
  passwords in code and settings.
- **Packages**: project files, `Directory.Packages.props` and `packages.config`, with the versions in
  `packages.lock.json`, on nuget.org. Carl reports a package that NuGet marks as deprecated.
- **Tests**: folders named like `Clinic.Api.Tests` and projects that use a test runner.
- **Skips**: `bin`, `obj`, `*.g.cs`, `*.generated.cs` and `*.Designer.cs`.
- **Limits**:
  - A floating version such as `9.*` needs a `packages.lock.json`.
  - If you change a class that other code reaches only through an interface, the next inspection reads the class and the
    interface, not that other code.
  - Carl knows the types and methods of 4,808 packages. Any other package gets no feature recommendation.
  - Carl reads the packages of C# projects alone, not those of F#, Visual Basic, Unity or Paket.
  - The checks don't look for XML external entities, LDAP injection or XPath injection.

## Ruby

Carl follows calls between files through Rails' autoload rules, `require`, `include`, `extend` and `delegate`. He reads
ERB, Haml and Slim templates as code.

- **Looks for**: Active Record relations that no `includes` loads, read once for each row in code, templates and
  serializers. Queries in a loop, `deliver_now` and `sleep` while a visitor waits, and shell commands, `Marshal.load`
  and raw SQL that take a changing value.
- **Packages**: a `Gemfile`, a `gems.rb` or a gemspec, with the version in `Gemfile.lock` or `gems.locked`, on
  RubyGems.org. Carl skips a gem from a local path, git or another gem server, such as `sidekiq-pro`.
- **Tests**: `test` and `spec` folders, `*_test.rb` and `*_spec.rb`.
- **Skips**: `vendor` and `coverage`, and beside a `Gemfile` also `tmp`, `log`, `public/assets` and `public/packs`.
- **Limits**:
  - Carl knows what 3,411 public gems declare. Any other gem gets no feature recommendation.
  - RubyGems.org marks no gem as abandoned, so Carl reports no abandoned gem and no replacement.
  - A call counts only if it leads to one gem in your `Gemfile`.
  - The checks don't follow `method_missing`, `send(name)` or `define_method` in a loop.

## Swift

Carl reads iOS and macOS apps, Swift packages and server code. He follows calls between files in the same target even
if neither file imports the other, and he follows extensions and protocol implementations.

- **Packages**: `Package.swift`, an Xcode project or a `Podfile`, with the versions in `Package.resolved` or
  `Podfile.lock`. Carl matches a Swift package by its GitHub owner and repository, and a pod by public metadata that
  links the release to its source.
- **Tests**: test targets, `Tests/`, UI tests and `*Tests.swift`.
- **Skips**: build products, downloaded dependencies, generated Swift, asset catalogs, storyboards and interface files.
- **Limits**:
  - A branch, a commit without a release and conflicting pins leave the version unknown.
  - An overload, a key path, a dynamic call or an Objective-C bridge leaves several possible callers. Carl reports the
    uncertainty.
  - Carl reads up to 4 MB for `project.pbxproj` and 2 MB for `project.xcproj`. For a missing or unreadable project,
    XcodeGen or Tuist, he uses the folders and tells you where that limits the read.

## Other languages

Carl reads these as text and reports the Performance, Code Quality and Security issues he finds:

- Scala, C, C++, F#, Objective-C, Elixir, Erlang, Clojure, Dart, Lua, Zig and shell scripts.
- Astro files, Blade and Twig templates, and Razor, WebForms and XAML pages.
- HTML, stylesheets, SQL, schemas and configuration.

The local checks find secrets, repeated code and likely queries here. Code Quality also reads source files in languages
outside this list, such as Perl and R.

If the local checks can't read a file, Carl inspects the rest. **Report** lists the file under **Files Carl could not
read**.

## Frontend code

A backend with no frontend code gets no grade for **Frontend rendering and bundle**. In Go, Python, Rust, Java, Kotlin,
PHP, C# and Ruby a file counts as frontend code in these cases:

- It uses a library that draws a page or a screen, such as `templ`, Streamlit, Leptos, Compose, Livewire, Blazor or
  ViewComponent.
- It is a template or a page: `.html`, Blade, Twig, `.phtml`, ERB, Haml, Slim, an Android layout, Razor, WebForms or
  XAML.
- It is a PHP file with HTML between its code.

Mail templates, error pages and the unchanged frontend files of a new Laravel or Rails project count only beside other
frontend code.
