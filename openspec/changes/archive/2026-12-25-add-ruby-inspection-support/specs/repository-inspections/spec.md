# Spec Delta

## MODIFIED Requirements

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source with
its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod`, Python
with a supported project or requirements manifest, Rust with `Cargo.toml`, Java or Kotlin with a `pom.xml` or a Gradle
build file, PHP with `composer.json`, C# with a `.csproj`, and Ruby with a Gemfile, a `gems.rb` or a gemspec.
Unsupported choices SHALL grant no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains Python source without a governing dependency manifest
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

#### Scenario: A Python workspace

- **WHEN** selected production Python source belongs to a readable `pyproject.toml`, requirements file or Pipfile
  project
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** neither an unrelated sibling manifest nor a lock alone qualifies a workspace

#### Scenario: A Rust crate

- **WHEN** selected production Rust source belongs to a readable `Cargo.toml`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked workspace member reads the workspace root's manifest and lock for its inherited declarations
- **AND** neither an unrelated sibling manifest nor a `Cargo.lock` alone qualifies a workspace

#### Scenario: Rust source with no manifest

- **WHEN** a selection contains Rust source and no `Cargo.toml` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Rust with `Cargo.toml` among the supported choices

#### Scenario: A Maven module or a Gradle project

- **WHEN** selected production Java or Kotlin source sits below a readable `pom.xml`, `build.gradle` or
  `build.gradle.kts`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked module keeps the build files of the folders above it: a parent `pom.xml`, the settings file, the root
  build file, `gradle.properties` and the version catalog

#### Scenario: Java or Kotlin source with no build file

- **WHEN** a selection holds Java or Kotlin source and no `pom.xml` or Gradle build file governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a `settings.gradle`, a version catalog or a `gradle.lockfile` alone qualifies no workspace

#### Scenario: A Composer project

- **WHEN** selected production PHP source sits below a readable `composer.json`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the `composer.json` of the nearest folder above its PHP files, and while no lock sits
  beside it the `composer.json` of each folder above up to the first with a lock

#### Scenario: PHP source with no Composer file

- **WHEN** a selection holds PHP source, such as a WordPress theme, and no `composer.json` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names PHP with `composer.json` among the supported choices
- **AND** neither a `composer.lock` alone nor a Blade or Twig template alone qualifies a workspace

#### Scenario: A .NET project

- **WHEN** selected production C# source sits below a readable `.csproj`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked project keeps the files above it that decide its packages: `Directory.Build.props`,
  `Directory.Build.targets`, `Directory.Packages.props`, `global.json` and `nuget.config`

#### Scenario: C# source with no project

- **WHEN** a selection holds C# source and no `.csproj` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a solution file, a `Directory.Packages.props` or a `packages.lock.json` alone qualifies no workspace
- **AND** the message names C# with a `.csproj` among the supported choices

#### Scenario: A Bundler project

- **WHEN** selected production Ruby source sits below a readable `Gemfile`, `gems.rb` or gemspec
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the Gemfile and the gemspec of the nearest folder above its Ruby files. If no lock is
  beside them, it also keeps those of each folder above, up to the first folder with a lock

#### Scenario: Ruby source with no Gemfile

- **WHEN** a selection holds Ruby source, such as a folder of scripts, and no Gemfile, `gems.rb` or gemspec governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Ruby with a Gemfile or a gemspec among the supported choices
- **AND** neither a `Gemfile.lock` alone nor a template alone qualifies a workspace

## ADDED Requirements

### Requirement: Bundler and Rails output is not ordinary source

Every kind SHALL exclude `tmp`, `log`, `public/assets`, `public/packs` and `public/packs-test` beside the `Gemfile`,
`gems.rb` or gemspec of a project with Ruby code, and `vendor` and `coverage` wherever the folder is no namespace.
`Gemfile.lock` and `gems.locked` SHALL be excluded from ordinary source. Tech Stack SHALL admit them only as bounded
dependency metadata beside a selected `Gemfile` or `gems.rb`. A key file and `.bundle/config` SHALL never be read.

#### Scenario: Installed gems and built assets

- **WHEN** a Rails application commits `vendor/bundle/ruby/3.4.0/gems/rack-3.1.0/lib/rack.rb`,
  `public/assets/application-3f2a.js`, `public/packs/js/app.js`, `tmp/cache/bootsnap/load.rb`, `log/tasks.rb` and
  `coverage/index.html`
- **THEN** none is inspectable for any kind

#### Scenario: The same folders in another project

- **WHEN** a folder with no Gemfile and no gemspec, or with a Gemfile and no Ruby code, holds `log/writer.go` and
  `tmp/plan.py`
- **THEN** both stay inspectable

#### Scenario: Keys and Bundler's settings

- **WHEN** a repository commits `config/master.key`, `config/credentials/production.key`, `config/credentials.yml.enc`
  and `.bundle/config`
- **THEN** no kind reads any of them

#### Scenario: The lockfile

- **WHEN** a selection holds `Gemfile` and `Gemfile.lock`
- **THEN** every kind excludes the lock from ordinary source
- **AND** a Tech Stack read uses the lock as metadata within the metadata size limit

#### Scenario: The version matrix of a gem

- **WHEN** a gem keeps `gemfiles/rails_7.gemfile` and `gemfiles/rails_8.gemfile` with their locks
- **THEN** Tech Stack reads neither as a project

### Requirement: The database schema is evidence for Performance alone

Performance SHALL be able to read `db/schema.rb`, because it says which columns have an index. The reader SHALL take no
candidate from it. Security, Quality and Tech Stack SHALL exclude it and `db/structure.sql` as generated files.

#### Scenario: A lead about a missing index

- **WHEN** a Performance read reviews a query by `rentals.number`, and `db/schema.rb` holds no index for that column
- **THEN** the read can cite the table's lines in `db/schema.rb`

#### Scenario: Other kinds

- **WHEN** a Quality read selects a Rails application
- **THEN** `db/schema.rb` gets no lead for its length

### Requirement: A Ruby namespace folder is no category

For a Ruby file or template, a folder below `app/<folder>/` or `lib/` SHALL be read as a namespace and SHALL match no
folder rule, except the names of tests, generated code, fixtures and snapshots, and of vendored code below `lib/`. File
name rules SHALL apply everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and
the filter of stored findings and package evidence.

#### Scenario: Namespaces named like a category

- **WHEN** files are `app/models/ci/build/finish.rb`, `lib/fleet/target/plan.rb`, `app/services/examples/copy.rb`,
  `app/views/docs/show.html.erb` and `app/models/vendor/payout.rb`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: Folders outside the application's code

- **WHEN** files are `build/tools.rb`, `examples/basic.rb`, `samples/config.rb` and `lib/vendor/tar.rb`
- **THEN** the folder rules of every language apply and each is excluded

#### Scenario: Another language

- **WHEN** a TypeScript file is `app/javascript/build/plan.ts`
- **THEN** the folder rules of every language apply and the file is excluded

### Requirement: Ruby tests follow the per-kind test rule

A Ruby file SHALL follow the test rule of each kind if it sits in a `spec`, `specs`, `test` or `tests` folder or in
Cucumber's `features/step_definitions` or `features/support`, or if its name ends in `_spec.rb` or `_test.rb`. A folder
named `features` alone SHALL be no test folder. Seeds SHALL be production source.

#### Scenario: Test folders

- **WHEN** files are `spec/models/rental_spec.rb`, `spec/factories/rentals.rb`, `test/system/rentals_test.rb` and
  `features/step_definitions/rental_steps.rb`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file is `lib/fleet/price_test.rb` or `packs/fleet/price_spec.rb`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are `app/models/contest.rb`, `app/models/test.rb`, `app/features/checkout.rb` and
  `lib/specification.rb`
- **THEN** none is a test

#### Scenario: Test dependencies

- **WHEN** a Gemfile lists `rspec-rails` in `group :test`
- **THEN** Tech Stack retains the Gemfile and excludes the uses in test files

### Requirement: A Gemfile of phone tools makes no Ruby project

A `Gemfile` with no Ruby code in its folder or below it SHALL qualify no workspace for Tech Stack and SHALL turn on no
folder rule. A `Rakefile` and the files below `fastlane/` SHALL NOT count as that code. A `Gemfile` whose gems are all
build tools for phone apps, such as `cocoapods`, `fastlane` and `xcpretty`, SHALL add no package to a Tech Stack read.
`Podfile` and `Fastfile` SHALL stay out of every kind.

#### Scenario: An iPhone app

- **WHEN** a Swift repository holds a `Gemfile` with `cocoapods` and `fastlane`, a `Podfile` and `fastlane/Fastfile`
- **THEN** Tech Stack is not offered for Ruby, and no kind reads the last two files

#### Scenario: Phone tools beside a script

- **WHEN** the same repository also holds `scripts/release.rb`
- **THEN** the report holds no package change for `cocoapods` or `fastlane`

### Requirement: A subject reads the Ruby files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a Ruby file or template that holds one of
its operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include Ruby files by the same path rule as other languages. The names of Ruby operations SHALL NOT widen a subject for
another language.

#### Scenario: An operation with no static check

- **WHEN** one Ruby file calls `OpenSSL::Cipher.new`, one sets `verify_mode` to `OpenSSL::SSL::VERIFY_NONE`, one calls
  `params.permit!`, one calls `skip_forgery_protection` and one traps `TERM` for a worker
- **THEN** Cryptography, Configuration, Input handling, Access control and Worker reliability read those files

#### Scenario: Limits in a file of their own

- **WHEN** `config/sidekiq.yml` sets `:concurrency:`, `config/puma.rb` sets the threads and
  `app/support/retry_config.rb` limits the retries of a model call
- **THEN** Worker reliability reads the first two files and AI guardrails reads the third one

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `perform_async`
- **THEN** no subject reads it for that name

### Requirement: Ruby templates are frontend code

Frontend rendering and bundle SHALL include a template that prints HTML by its ending alone, and a Ruby file only if it
declares a component, a page of an admin panel or a page in its own text. Mail templates, text templates, error pages
and the frontend files of a new Rails project SHALL count only beside other frontend code.

#### Scenario: A Rails application with screens

- **WHEN** a repository holds controllers, models and `app/views/rentals/index.html.erb`
- **THEN** Frontend rendering and bundle reads the template and gets a grade

#### Scenario: A Rails API

- **WHEN** an API holds only `app/views/layouts/mailer.html.erb`, `app/views/rental_mailer/receipt.text.erb`,
  `app/views/rentals/index.json.jbuilder` and `public/404.html`
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: The files of a new Rails project

- **WHEN** the only screens are the `application.html.erb` layout, `app/javascript/controllers/hello_controller.js` and
  the PWA files as `rails new` writes them
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: Components

- **WHEN** a class extends `ViewComponent::Base` or `Phlex::HTML`, and another file calls `ActiveAdmin.register`
- **THEN** Frontend rendering and bundle reads both
