# Spec Delta

## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python, Cargo, Maven and Composer packages SHALL produce one Tech Stack
report. Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older change with no
ecosystem SHALL still read as npm.

#### Scenario: A mixed repository

- **WHEN** a selection holds a `package.json` workspace and a Go module
- **THEN** the report lists package changes for both
- **AND** a Go package change links `go.mod` and an npm package change links `package.json`

#### Scenario: An older stored package change

- **WHEN** a package change stored before Go support has no ecosystem
- **THEN** every read treats it as npm

#### Scenario: Three ecosystems with overlapping names

- **WHEN** npm, Go and Python dependencies have verified changes in the same selection
- **THEN** keep distinct identities, evidence, call sites and Fix Prompts even if two packages share a name
- **AND** Python rows link to their actual declarations and use PyPI for registry links

#### Scenario: A Rust crate beside the others

- **WHEN** a selection holds a Cargo workspace beside npm, Go or Python workspaces and a crate shares a name with a
  package of another ecosystem
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each
- **AND** a Rust row links its declaration in `Cargo.toml` and uses crates.io for registry links

#### Scenario: A Maven or Gradle workspace beside the others

- **WHEN** a selection holds a Maven module or a Gradle project beside npm, Go, Python or Cargo workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a Maven row names its package as `group:artifact`, links the declaration that decides its version and uses
  Maven Central for registry links

#### Scenario: A Composer project beside the others

- **WHEN** a selection holds a Composer project beside npm, Go, Python, Cargo or Maven workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a PHP row names its package as `vendor/package`, links its line in `composer.json` and uses Packagist for
  registry links

## ADDED Requirements

### Requirement: Tech Stack reads Composer dependencies

Tech Stack SHALL read each project's direct requirements from `composer.json` and each exact installed version from the
`composer.lock` beside it or, with none beside it, the nearest one in a folder above. With no readable lock, only an
exact constraint of a project with no `repositories` SHALL give a version. PHP, its extensions and Composer's own
platform names SHALL NOT be dependencies. A package from a source other than Packagist SHALL never be looked up.

#### Scenario: A direct requirement with a newer release

- **WHEN** `composer.json` requires `guzzlehttp/guzzle` at `^7.8`, the lock installs `7.8.1`, Packagist lists `7.10.0`,
  a PHP file calls a method of the package's client and the release notes of `7.10.0` name that method
- **THEN** the report holds a package change with its release evidence, its line in `composer.json` and the call site

#### Scenario: A requirement for development

- **WHEN** `require-dev` lists `phpunit/phpunit` and the lock lists it under `packages-dev`
- **THEN** the report can hold a package change for it that cites its line, and the Fix Prompt's command keeps it a
  development requirement

#### Scenario: Platform requirements

- **WHEN** `composer.json` requires `php`, `ext-redis`, `lib-openssl` and `composer-runtime-api`
- **THEN** none is a dependency, none is looked up and none leaves a coverage gap

#### Scenario: Several projects in one repository

- **WHEN** `apps/shop` and `packages/catalog` each hold a `composer.json`, and only `apps/shop` has a lock
- **THEN** each project's requirements belong to its own workspace
- **AND** a requirement that names another selected project is local and is never looked up, unless the lock takes that
  package from Packagist

#### Scenario: A copy of an installed package

- **WHEN** the lock takes `guzzlehttp/guzzle` from Packagist, and `libraries/Guzzle/composer.json` in the same
  repository has that name too
- **THEN** the requirement keeps its row, and the package is marked as having incomplete call coverage, because the copy
  has the same class names

#### Scenario: A module that shares the lock above it

- **WHEN** `packages/billing/composer.json` has no lock beside it, and the repository's root has one
- **THEN** its requirements belong to `packages/billing` and take the installed versions, the PHP version and the check
  commands of the root project
- **AND** if a lock beside the module exists and could not be read, no version comes from the lock above

#### Scenario: A lock that is behind composer.json

- **WHEN** `composer.json` requires `^3` of a package and the lock installs `2.9.0`
- **THEN** the package has a coverage gap, and Tech Stack looks nothing up for it

#### Scenario: A package that another one replaces

- **WHEN** `composer.json` requires `illuminate/support` and the lock installs `laravel/framework`, which replaces it
- **THEN** Tech Stack looks nothing up for `illuminate/support` and lists a coverage gap that names
  `laravel/framework`

#### Scenario: A development branch

- **WHEN** the lock installs `dev-main` or `2.x-dev` of a package
- **THEN** the package has a coverage gap that says it is installed from a branch, and no claim uses a guessed version

#### Scenario: No lock

- **WHEN** a project has no `composer.lock`, or its lock is over the metadata size limit or no valid JSON
- **THEN** only a constraint of one exact version gives an installed version, and none does if the project lists
  `repositories`, because the package can come from one of them
- **AND** the gap about the uses of such a package names the missing lock
- **AND** every other requirement has a coverage gap, and the report finishes

#### Scenario: A transitive package

- **WHEN** a package is in the lock and in no selected `composer.json`
- **THEN** Tech Stack looks nothing up for it

### Requirement: Composer's own rules compare versions and constraints

Tech Stack SHALL compare Composer versions and constraints as Composer does: up to four numbers, an optional `v`, the
order `dev`, `alpha`, `beta`, `RC`, release, patch, and the operators `^`, `~`, `*`, a range with a hyphen, `,` and
`||`. Only a release SHALL be a stable version. A constraint it cannot read SHALL be a coverage gap for its package
alone.

#### Scenario: Stable versions

- **WHEN** Packagist lists `v7.4.0`, `7.4.1-RC1`, `7.4.0.1`, `7.4.0-p1` and `8.0.0-beta2`
- **THEN** `v7.4.0`, `7.4.0-p1` and `7.4.0.1` are stable, in that order
- **AND** the release candidate and the beta are no candidates

#### Scenario: A caret and a tilde

- **WHEN** constraints are `^1.2.3`, `^0.3.1`, `~1.2` and `~1.2.3`
- **THEN** they allow versions below `2.0.0`, `0.4.0`, `2.0.0` and `1.3.0`

#### Scenario: A list of constraints

- **WHEN** a constraint is `^11.0 || ^12.0`, `>=8.1 <8.5`, `1.0 - 2.0` or `^2.0@beta`
- **THEN** each allows the versions that Composer allows for it

#### Scenario: A constraint or a version made to be slow

- **WHEN** a `composer.json` holds a constraint of 100,000 characters, or a lock holds a version of that length
- **THEN** the package has a coverage gap, and every other package is still checked

### Requirement: Composer recommendations require verifiable releases and uses

A Composer recommendation SHALL rest on Packagist's list of tagged releases, their publish times, and release notes
from the repository that Packagist names for the package. A use SHALL bind to a package only through the autoload rules
of the installed packages in `composer.lock`. Tech Stack SHALL never recommend a release that needs a newer PHP version
than the project's.

#### Scenario: A use that an autoload rule binds

- **WHEN** a file uses `Symfony\Component\HttpClient\HttpClient` and the lock lists `symfony/http-client` with the
  prefix `Symfony\Component\HttpClient\`
- **THEN** the use binds to `symfony/http-client`
- **AND** a use of a class below a longer prefix of another package binds to that other package

#### Scenario: A use in one of several projects

- **WHEN** a file of `packages/billing` uses a class of a package, and both `packages/billing/composer.json` and the
  root's `composer.json` can require it
- **THEN** the use binds to the requirement of the nearest `composer.json` that has one

#### Scenario: Two packages with one prefix

- **WHEN** two installed packages map the same prefix, and a file uses a class below it
- **THEN** the use binds to neither, and both packages are marked as having incomplete call coverage

#### Scenario: A package that adds classes to a namespace of another package

- **WHEN** the lock holds `laravel/framework` and `laravel/slack-notification-channel`, and both cover
  `Illuminate\Notifications\`
- **THEN** a use of `Illuminate\Notifications\Messages\MailMessage` binds to `laravel/framework`, and a use of
  `Illuminate\Notifications\Messages\SlackMessage` binds to the Slack package
- **AND** the same holds for each package whose added classes are listed

#### Scenario: A package with no prefix

- **WHEN** an installed package loads its classes by `classmap` alone, as PHPUnit does
- **THEN** its uses cannot be verified, and it gets no adoption finding
- **AND** a replacement or a review of that package cites its line in `composer.json`

#### Scenario: A called name that holds words

- **WHEN** code calls a member of a package's class through a name with words between white space
- **THEN** Tech Stack records no use for the name, so no model reads those words
- **AND** the package is marked as having incomplete call coverage

#### Scenario: A package that reaches the code through a dependency

- **WHEN** a file uses a class of a package that is in the lock and in no `composer.json`
- **THEN** the use binds to no direct requirement

#### Scenario: A release that needs a newer PHP

- **WHEN** the project pins PHP `8.2` in `config.platform.php` or requires `^8.2`, and the newest release requires
  `>=8.4`
- **THEN** that release is no candidate, and an older release that allows PHP 8.2 can be one
- **AND** a release that names no PHP version stays a candidate and its Fix Prompt says so

#### Scenario: An abandoned package

- **WHEN** Packagist marks an installed direct requirement as abandoned and names `symfony/mailer` in its place
- **THEN** Tech Stack reports a replacement that cites Packagist's mark, after it finds `symfony/mailer` there
- **AND** the replacement cites the line in `composer.json` if no use of the package can be verified
- **AND** a package that is marked with no named replacement gets a review as a deprecation

#### Scenario: Release notes

- **WHEN** a release's tag in the package's repository has release notes, or the repository's changelog has a section
  for that version
- **THEN** those notes count as the release's evidence
- **AND** a package that is a read-only copy of a folder of a larger repository gets notes only from its own repository

#### Scenario: A release note names a PHP method

- **WHEN** a note names `Client::sendRequest` and the pinned code calls `sendRequest` on that class of the package
- **THEN** the note counts for that call site, and so does one that names `Client->sendRequest` or the full class name
- **AND** a note that names `sendRequest` or `Client` alone does not count for it

#### Scenario: Missing proof

- **WHEN** only a package description, a similar package name or a use with no binding is available
- **THEN** Tech Stack withholds the unsupported action, identifies the gap and keeps independently verified changes

#### Scenario: A version that Packagist writes in another form

- **WHEN** a project with no lock requires exactly `1.9.2` and Packagist lists `v1.9.2`
- **THEN** both name the same release, and the report shows the version as Packagist lists it

### Requirement: A private repository sends only proven public Composer packages

For a private repository Tech Stack SHALL send Packagist a request only for a package and version that Packagist
already returned in this process for a public repository, with the same source commit. The check SHALL run immediately
before each request. The repository's own lock SHALL NOT count as proof. No request SHALL have a credential or an
address that the project declares. An `auth.json` beside a `composer.json` SHALL never be read.

#### Scenario: A package with no proof

- **WHEN** a private repository's lock says that `acme/pricing` comes from Packagist, and no public read returned it
- **THEN** no request names the package, not even one to learn whether it is public
- **AND** the package gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A proven package

- **WHEN** Packagist returned the same package, version and source commit during the read of a public repository
- **THEN** Tech Stack looks the package up

#### Scenario: A replacement package

- **WHEN** a recommendation would name a replacement with no proof that it is public
- **THEN** Tech Stack withholds the replacement and sends no request that names it

#### Scenario: Private Composer repositories and credentials

- **WHEN** a `composer.json` declares a `repositories` entry with a company address, and an `auth.json` beside it holds
  a token
- **THEN** Tech Stack contacts Packagist alone and sends neither the address nor the token anywhere
- **AND** no Inspection kind reads that `auth.json`

#### Scenario: A package from another source

- **WHEN** a public repository's lock installs a package from a `path`, a `vcs` or a company repository
- **THEN** Tech Stack looks nothing up for it and lists a coverage gap that says why and holds no address

### Requirement: Every worker process shares one Packagist request limit

All worker processes together SHALL have at most 10 Packagist requests in flight, each retry included. A request SHALL
wait for its turn as long as it takes. The wait SHALL fail no lookup and SHALL take no time from the lookup's retries.
If Redis cannot be reached, each process SHALL keep the same pace for its own requests. Each request SHALL name
CarlNotes and its website as the client.

#### Scenario: Inspections in several processes

- **WHEN** Inspections in several worker processes look packages up at the same time, and every request lasts as long
  as its time limit allows
- **THEN** no more than 10 requests of all of them are in flight at any moment

#### Scenario: A package that did not change

- **WHEN** a second lookup asks for a package whose metadata the process still holds
- **THEN** the request asks Packagist only whether the metadata changed
- **AND** a response that nothing changed gives the same evidence as the first lookup

#### Scenario: Redis cannot be reached

- **WHEN** Redis cannot be reached while PHP lookups run
- **THEN** each process keeps the pace for its own requests and no lookup fails for that reason

### Requirement: One long list of packages cannot hold up other Inspections

Every Inspection shares the pace of crates.io and the pace of Packagist. One Inspection SHALL therefore look up at most
1,000 packages on each of the two. The packages past that number SHALL share one coverage gap that says how many were
skipped, and the report SHALL publish with every other change. A stopped Inspection SHALL look up no further package.

#### Scenario: A repository with a very long list

- **WHEN** a repository requires 1,002 packages from Packagist
- **THEN** Tech Stack looks 1,000 of them up
- **AND** one coverage gap says that Carl looks up at most 1,000 packages on Packagist and skipped 2

#### Scenario: A reader stops the Inspection during the lookups

- **WHEN** a reader stops an Inspection after the first of three packages was looked up
- **THEN** Tech Stack asks about neither of the other two and publishes the changes of the first one
- **AND** one coverage gap says that the Inspection was stopped before Carl looked up every package

### Requirement: Packagist outages leave a report

Packagist reads SHALL retry transient failures under the same rules as other registry reads. After the retries are
exhausted the Inspection SHALL keep verified work, record a coverage gap for each affected package and finish the
report, Fix Prompts, podcast episode, film and single email through normal publication.

#### Scenario: A lookup recovers

- **WHEN** Packagist fails once and then responds
- **THEN** the package's changes appear with no coverage gap

#### Scenario: Packagist stays down

- **WHEN** every Packagist request exhausts its retries and an npm, Go, Python, Rust or Java change has evidence
- **THEN** publish the supported action with its Fix Prompt and mark PHP coverage incomplete
- **AND** each later package gets the same coverage gap with no further request, and no successful step is charged
  twice

#### Scenario: Packagist does not list a package

- **WHEN** Packagist responds that a package does not exist
- **THEN** the package has a coverage gap and no retry

#### Scenario: A large or malformed response

- **WHEN** Packagist's response lacks the expected fields or passes the size limit
- **THEN** that package has a coverage gap and every other package is still checked
- **AND** the metadata of the largest public packages, such as `aws/aws-sdk-php`, is inside the limit

#### Scenario: No subject finishes

- **WHEN** a PHP-only outage leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge

### Requirement: A Composer Fix Prompt cites the requirement and gives Composer's commands

A Fix Prompt for a PHP package SHALL name the package, the release, its notes, the verified uses and the line of the
requirement in `composer.json`. It SHALL give the Composer commands for the folder with the lock, the way out if another
package holds the release back and the command that checks the result. It SHALL say so if the project's PHP version or
the release's PHP requirement is unknown.

#### Scenario: A constraint that allows the release

- **WHEN** `composer.json` requires `^7.8` and the recommended release is `7.10.0`
- **THEN** the command is `composer update guzzlehttp/guzzle --with-dependencies`, for the folder of that
  `composer.json`

#### Scenario: A constraint that does not allow the release

- **WHEN** `composer.json` requires `^7.8` and the recommended release is `8.0.0`
- **THEN** the command is `composer require "guzzlehttp/guzzle:^8.0" --with-dependencies`, with `--dev` for a
  development requirement
- **AND** the package change requires a migration plan
- **AND** a requirement of one exact version gets the exact version of the release

#### Scenario: A module that shares the lock above it

- **WHEN** `packages/billing/composer.json` requires the package, only the root has a lock and the requirement does not
  allow the release
- **THEN** the Fix Prompt names the module's line and its new constraint, because `composer require` would write to the
  root's `composer.json`
- **AND** it gives `composer update guzzlehttp/guzzle --with-dependencies` for the root

#### Scenario: A replacement

- **WHEN** `symfony/mailer` replaces `swiftmailer/swiftmailer`
- **THEN** the Fix Prompt says to change each use, run `composer remove swiftmailer/swiftmailer --no-update` and then
  `composer require` for the new package, because a replacement can conflict with the old package
- **AND** both commands have `--dev` if the old package is a development requirement

#### Scenario: Another package holds the release back

- **WHEN** a Fix Prompt gives a `composer update` or a `composer require` command for a release of the same package
- **THEN** it gives `composer why-not` with the package and the release, for a conflict and for an update that keeps the
  old version, because `composer update` reports no error then
- **AND** it says to upgrade the packages that this command names too, with `--with-all-dependencies` in place of
  `--with-dependencies`

#### Scenario: Another package conflicts with a replacement

- **WHEN** a Fix Prompt gives the commands that put a replacement in
- **THEN** it says to upgrade the packages that cause a conflict too, with `--with-all-dependencies` in place of
  `--with-dependencies`
- **AND** it gives no `composer why-not`, because that command fails for a package that is not installed

#### Scenario: The check command

- **WHEN** `composer.json` declares a `test` script
- **THEN** the Fix Prompt says to run `composer validate --no-check-publish` and `composer test`
- **AND** a project with no such script gets `composer validate --no-check-publish` and, if `composer.json` requires
  Pest or PHPUnit, the command of that test runner

### Requirement: A Composer file cannot hold the worker

Tech Stack SHALL read a `composer.json` and a `composer.lock` only up to the metadata size limit. It SHALL parse each
file once and SHALL do work in proportion to the file's length, no matter what it holds. A file that cannot be read
SHALL be one coverage gap, and the Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `composer.lock` of 2,000,000 bytes lists one package 20,000 times, nests objects thousands of levels deep
  or gives one package 50,000 autoload prefixes
- **THEN** the report publishes with every other change
- **AND** the worker's other work continues during the read

#### Scenario: A large real lock

- **WHEN** a lock lists 400 packages with their autoload rules, as a large Laravel or Drupal project does
- **THEN** Tech Stack reads the installed versions and joins the uses of its packages
