# Spec Delta

## MODIFIED Requirements

### Requirement: A public host stays as written

For a private repository an address on the shared list of public hosts and an address of the machine itself SHALL stay
as written. The list SHALL be one for every ecosystem. A public host that also serves private projects, such as
`github.com` or `pkgs.dev.azure.com`, SHALL keep its host and get a placeholder for its path.

#### Scenario: Public registries

- **WHEN** package files name npm, PyPI, crates.io, Maven Central, Gradle's hosts, `api.nuget.org`,
  `repo.packagist.org`, `packages.drupal.org`, `rubygems.org`, `index.rubygems.org`, `gem.coop` and the schema addresses
  of Maven and MSBuild
- **THEN** each address stays as written
- **AND** the password in `https://user:password@rubygems.org` is masked as a secret

#### Scenario: Private packages on a public host

- **WHEN** a private repository's `composer.json` names `https://repo.packagist.com/acme/`, which serves private
  packages
- **THEN** a model reads `https://repo.packagist.com/path-<code>/`, because the path names the company

#### Scenario: A github.com repository

- **WHEN** a package file names `https://github.com/acme/kit`
- **THEN** it stays as written for a public repository
- **AND** a model reads `https://github.com/path-<code>` for a private repository and for an unknown visibility

#### Scenario: The machine itself

- **WHEN** a package file names `http://localhost:4873`
- **THEN** the address stays as written

#### Scenario: A Go module path

- **WHEN** a `go.mod` names the module `git.acme.example/orders/api`
- **THEN** the path stays as written, because the code imports it by that name

### Requirement: The package files of every ecosystem are covered

The placeholders SHALL cover the package files of npm, Python, Cargo, Maven, Gradle, Ivy, Composer, .NET and Bundler. A
file whose name doesn't settle its format SHALL be recognized by its content. A new ecosystem SHALL need only its files
and its public hosts.

#### Scenario: Files of each ecosystem

- **WHEN** a private address is in `package.json`, `.yarnrc.yml`, `bunfig.toml`, `pyproject.toml`, `Pipfile`,
  `requirements-dev.txt`, `pip.conf`, `.cargo/config.toml`, `pom.xml`, `build.gradle.kts`, a wrapper's properties file,
  `composer.json`, `composer.lock`, `nuget.config`, `Directory.Build.props` or a `.csproj`
- **THEN** no model reads the host

#### Scenario: Maven and Gradle files under other names

- **WHEN** a private address is in `parent-pom.xml`, `.mvn/extensions.xml`, `ivysettings.xml`,
  `gradle/verification-metadata.xml` or `local.properties`
- **THEN** no model reads the host

#### Scenario: Composer files under other names

- **WHEN** a private address is in `composer.local.json` or `satis.json`, whose root holds `repositories`, `require` or
  a table of credentials
- **THEN** no model reads the host
- **AND** a JSON file with none of these fields at its root stays as written

#### Scenario: NuGet settings in any letter case

- **WHEN** a repository holds `NuGet.Config`, `nuget.config` or `NuGet.config`
- **THEN** each is treated the same

#### Scenario: Code, workflows and Dockerfiles

- **WHEN** a class, a workflow or a Dockerfile holds the address of a private service
- **THEN** it reaches the model as written, because these placeholders cover package files alone

#### Scenario: Bundler's files

- **WHEN** a private repository's `Gemfile`, `gems.rb`, `Gemfile.lock`, `gems.locked` or gemspec holds
  `source "https://user:token@gems.acme.example/private"`, `remote: https://gems.acme.example/private/` or
  `git "https://git.acme.example/fleet.git"`
- **THEN** no model reads the host, the path or the token
- **AND** the same holds for a `Rakefile`, and for a Ruby file with a line that declares a gem or a gem server
- **AND** `source "https://rubygems.org"` stays as written

#### Scenario: Ruby code in an address

- **WHEN** a private repository's Gemfile holds `source "https://#{ENV["GEM_TOKEN"]}@gems.acme.example"`
- **THEN** a model reads that the variable `GEM_TOKEN` is part of the address, and it does not read the host
