# private-server-placeholders Specification

## Purpose
Keeps the names of a repository's private package servers away from every model. A model reads a stable placeholder, and
a person who may read the finding's code reads the real name.

## Requirements

### Requirement: A model reads a placeholder for a private package server

In every package file of a private repository, an address of a server that is not on the shared list of public hosts
SHALL reach a model with its host as `private-server-<code>` and its path as `path-<code>`. The scheme, the port and the
file's line count SHALL stay. This SHALL hold for every Inspection kind and for a repository whose visibility is
unknown. Package names, namespaces, versions and code SHALL stay as written.

#### Scenario: A private registry

- **WHEN** a package file names `http://nexus.acme.example:8081/repository/releases`
- **THEN** every model reads `http://private-server-<code>:8081/path-<code>` in its place, on the same line
- **AND** this holds for Performance, Security, Quality and Tech Stack

#### Scenario: One server in several files

- **WHEN** a `pom.xml`, a `.yarnrc.yml` and a `nuget.config` name the same host with different paths
- **THEN** a model reads one server placeholder and two or more path placeholders

#### Scenario: Two servers

- **WHEN** a build uses one server for releases and another one for snapshots
- **THEN** a model reads two different server placeholders

#### Scenario: A network folder

- **WHEN** a `nuget.config` names the source `\\build01\packages`
- **THEN** a model reads `\\private-server-<code>\path-<code>`

#### Scenario: A line that only looks like an address

- **WHEN** a package file holds the group `com.acme.billing`, the namespace `Acme.Billing`, the version `1.2.3` and the
  file name `libs.versions.toml`
- **THEN** each stays as written

### Requirement: A public repository's addresses stay as written

For a public repository every address in a package file SHALL reach a model as written, and only its credentials SHALL
become `[hidden]`. Everything else in the file is public already, and a model may know a registry that the shared list
lacks.

#### Scenario: A registry that the list lacks

- **WHEN** a public repository's `pom.xml` names `https://packages.acme.example/maven`
- **THEN** every model reads the address as written
- **AND** its findings store no placeholder, and its podcast names the server

#### Scenario: A password in a public repository

- **WHEN** a public repository's package file names `https://ci:s3cret@packages.acme.example/maven`
- **THEN** a model reads `https://[hidden]@packages.acme.example/maven`

#### Scenario: A git tag

- **WHEN** a public repository depends on `git+https://github.com/acme/kit.git#v1.2.0`
- **THEN** a model reads the tag
- **AND** a parameter that holds a signature or a token still reaches it as `[hidden]`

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

### Requirement: A credential in an address is only named as present

A user name, a password, a token, a part of a path that looks like a token and a parameter that looks like a credential
SHALL reach a model as `[hidden]`, on a public host too. In a private address every other parameter SHALL be hidden too,
unless it pins the dependency. None of them SHALL be stored with a finding or shown to a person. The user name `git` and
a reference to a variable SHALL stay.

#### Scenario: A user name and a password

- **WHEN** a private repository's package file names `https://ci:s3cret@nexus.acme.example/nuget?sig=9`
- **THEN** a model reads `https://[hidden]@private-server-<code>/path-<code>?sig=[hidden]`
- **AND** a person who may read the code reads `https://[hidden]@nexus.acme.example/nuget?sig=[hidden]`

#### Scenario: A password from a variable

- **WHEN** a package file names `https://ci:${NEXUS_PASSWORD}@nexus.acme.example/maven`
- **THEN** a model and a person read the name of the variable, because the file holds no password

#### Scenario: A token in the path

- **WHEN** a feed's address holds its key as one part of its path, in a private or a public repository
- **THEN** neither a model nor a person reads that part

#### Scenario: A credential for a public host

- **WHEN** a package file names `https://user:token@api.nuget.org/v3/index.json`
- **THEN** a model reads the public host and no part of the credential

#### Scenario: A film of a package file

- **WHEN** a film shows the lines of a package file that holds a password, for any Inspection kind and visibility
- **THEN** the film shows the real address with `[hidden]` in place of the password

### Requirement: What a dependency is pinned to stays readable

The tag, branch, commit, version, package or folder that an address pins SHALL stay as written beside the placeholders,
unless it looks like a credential. The name of a package's file and the version of an image at the end of a path SHALL
stay too. A person can then follow a Fix Prompt that changes the dependency.

#### Scenario: A git tag of a private repository

- **WHEN** a package file names `git+https://git.acme.example/acme/kit.git#v1.2.0`
- **THEN** a model reads `git+https://private-server-<code>/path-<code>#v1.2.0`

#### Scenario: A revision after the repository

- **WHEN** a requirements file names `git+https://git.acme.example/acme/kit.git@v1.2#egg=kit&subdirectory=python`
- **THEN** a model reads the revision, the package and the folder

#### Scenario: A package's file

- **WHEN** a wrapper's properties name `https\://nexus.acme.example/dist/gradle-8.5-bin.zip`
- **THEN** a model reads `https\://private-server-<code>/path-<code>/gradle-8.5-bin.zip`

#### Scenario: A token in the fragment

- **WHEN** the fragment of a git address has the shape of a token
- **THEN** a model reads `#[hidden]`

### Requirement: An address that can't be split safely keeps the plain mask

If an address that a model may not read as written runs over several lines, or if a character makes the end of its
credential unclear, the whole address SHALL be replaced by `[redacted URL]` for models and for people. The mask SHALL
keep the line count.

#### Scenario: An address over two lines

- **WHEN** a properties file breaks `https\://deploy\:s3cret@nexus.acme.example` with a backslash at the end of a line
- **THEN** each of its lines holds the mask and no part of the host or the password

#### Scenario: An unclear credential

- **WHEN** an address has a second `@` after its host that no npm scope, version or git revision explains
- **THEN** the whole address is masked

#### Scenario: Escaped characters

- **WHEN** a file escapes the colon as `https\://`, the slash as `&#47;` or a character as `\u002f`
- **THEN** the address is still found and gets its placeholder or the mask

### Requirement: A host without a scheme gets its placeholder

In a private repository's package file, a host written without a scheme SHALL get the same placeholder if the same host
is in a private address of any package file, or if the setting's name says that it is a server, such as host, proxy,
registry, repository, feed, source, mirror, server or Composer's `http-basic`. Capital letters SHALL count under a
setting that names a host or proxy, and under each of them before a port. A package, a namespace, a version and a file's
name SHALL stay.

#### Scenario: A host that another file names

- **WHEN** `settings.xml` names `https://nexus.acme.example/releases` and `gradle.properties` holds
  `internalNexus=nexus.acme.example`
- **THEN** both hold the same server placeholder

#### Scenario: A proxy setting

- **WHEN** `gradle.properties` holds `systemProp.https.proxyHost=proxy.acme.example`
- **THEN** a model reads `private-server-<code>` as its value

#### Scenario: The statements of a Gradle script

- **WHEN** a script holds `mirrorUrl = "nexus.acme.example/a;url=b"`, a call such as
  `args("--registry=main", "nexus.acme.example:8443")` or `proxy(host: "squid", fallbackHost: "cache")`, or a line that
  ends with 200 KB of semicolons after its server
- **THEN** each server reaches a model as its placeholder, because a semicolon inside a quoted text ends no statement
  and each host setting of a statement counts
- **AND** `url = "a;uri=deploy:kettle99@nexus.acme.example:8443"` hides the password in a public repository too

#### Scenario: A host in capitals

- **WHEN** a `nuget.config` sets `http_proxy` to `PROXY.ACME.LOCAL:8080` and a feed of another file is `Acme.Billing`
- **THEN** a model reads `private-server-<code>:8080` for the first, and the second stays as written

#### Scenario: A Composer table of hosts

- **WHEN** a `composer.json` names `packages.acme.example` in one of the settings of `config` that hold a host:
  `http-basic`, `bearer`, `custom-headers`, `client-certificate`, `github-domains`, `github-oauth`, `gitlab-domains`,
  `gitlab-oauth`, `gitlab-token`, `forgejo-domains`, `forgejo-token`, `bitbucket-oauth` or `secure-svn-domains`
- **THEN** a model reads `private-server-<code>` in its place

#### Scenario: A package that is called like a setting

- **WHEN** a lockfile holds `http-proxy: 1.18.1(debug@4.3.4)` and a manifest holds `"virtual-host": "next"`
- **THEN** both stay as written

#### Scenario: A step that reads only some files

- **WHEN** a step sends a file that holds only the bare host, and the address that names it is in another file of the
  snapshot
- **THEN** the step still sends the placeholder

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

### Requirement: One server has one placeholder in every step

A placeholder SHALL depend only on the repository, the address and a secret of the app. The finder, the architecture
read, the guidance step, a recheck, the comparison and a later Inspection of the same repository SHALL use the same
placeholder for one server. Two repositories with one server SHALL get different placeholders. Nobody SHALL find a
server's name by hashing a list of names.

#### Scenario: A finding that is checked again

- **WHEN** one Inspection reports a finding with a placeholder and a later one rechecks it with other files
- **THEN** both use the same placeholder and the finding keeps its identity

#### Scenario: Two repositories

- **WHEN** two repositories use `nexus.acme.example`
- **THEN** their placeholders differ

#### Scenario: A list of likely names

- **WHEN** a person who has a placeholder and the repository's id hashes every likely host name
- **THEN** no hash is the placeholder, because the app signs each name with its own secret

### Requirement: A request with a placeholder explains it once

A model request that holds a placeholder SHALL say in one sentence what it stands for and that it has to be copied
exactly. A request with no placeholder SHALL stay the same byte for byte as before this change.

#### Scenario: A request with a placeholder

- **WHEN** a finder, guidance, recheck, title, ranking or field notes request holds a placeholder
- **THEN** it holds the explanation once

#### Scenario: A repository with public addresses only

- **WHEN** a repository is public or every address in its package files is, and no address holds a credential
- **THEN** each request is the same as before

### Requirement: No model request holds a private package server's name

For a private repository, every request that an Inspection, its podcast, its field notes or the chat sends to a model
SHALL hold no private host that comes from a package file. This SHALL cover text that an earlier step stored since this
change.

#### Scenario: Each step that calls a model

- **WHEN** a private repository's package files name a private host and the finder, the architecture read, the guidance
  step, a recheck, titles, ranking, field notes, the podcast's script, the chat and its suggested replies each run
- **THEN** no request holds the host, its path or its credential

#### Scenario: A person types the name

- **WHEN** a person writes a private host into a note, a dismissal or a chat message
- **THEN** that text reaches the model as the person wrote it

### Requirement: A person who may read the code reads the real name

The report on web and mobile, every format of the Fix Prompt, the full report email, the MCP tools and the film's code
SHALL show the real address in place of a placeholder, for a reader who may read the finding's code. A placeholder in
any letter case SHALL be replaced. A placeholder that belongs to no stored name SHALL stay. A finding's text with its
real names SHALL keep the length limits of the released API contract.

#### Scenario: A fix that names a feed

- **WHEN** a model writes a fix sketch that adds a source for `https://private-server-<code>/path-<code>`
- **THEN** the report, the copied Fix Prompt, the MCP tool and the full email show the real address
- **AND** none of them shows a password, a token or a query

#### Scenario: Months later

- **WHEN** the pinned files of an Inspection are deleted and a reader opens its finding
- **THEN** the finding still shows the real address

#### Scenario: A changed placeholder

- **WHEN** a model writes a placeholder with a capital first letter, or invents one
- **THEN** the first shows the real name and the second stays as written

#### Scenario: Field notes

- **WHEN** a field note holds a placeholder of a finding that the reader may open, and another that no finding holds
- **THEN** the reader sees the real address for the first and "your private package server" for the second

#### Scenario: A real name that makes a text too long

- **WHEN** a real address makes a finding's title, mechanism or fix longer than the contract's limit
- **THEN** the text ends at a word with "…" inside the limit, and a released mobile app reads the finding

### Requirement: Other text says "your private package server"

Where a person may not read the finding's code, and where a sentence is spoken or chatted, a placeholder SHALL show as
"your private package server". This covers the restricted email, a share card, the podcast and the chat.

#### Scenario: A podcast episode

- **WHEN** a podcast episode covers a finding about a private feed
- **THEN** the script says "your private package server" and holds neither the placeholder nor the name

#### Scenario: A question in the chat

- **WHEN** a reader asks Carl about that finding
- **THEN** Carl's reply says "your private package server"

#### Scenario: A restricted email

- **WHEN** a report email goes to a reader who gets no code
- **THEN** no title in it holds the real name

### Requirement: A finding keeps its real names encrypted

A finding SHALL keep the real value of each placeholder that its text holds or held in an earlier Inspection, encrypted,
and of no other placeholder. It SHALL keep no credential. Its other stored text SHALL keep the placeholder. A finding
with no placeholder SHALL store nothing.

#### Scenario: A finding with one placeholder

- **WHEN** the package files name three private servers and a finding's text holds one of them
- **THEN** the finding keeps one real name, encrypted

#### Scenario: New guidance

- **WHEN** a later Inspection writes new guidance with another placeholder for the same finding
- **THEN** the finding keeps both real names

#### Scenario: A finding from before this change

- **WHEN** a stored finding holds `[redacted URL]`
- **THEN** it still shows the mask, because the real address was never stored
