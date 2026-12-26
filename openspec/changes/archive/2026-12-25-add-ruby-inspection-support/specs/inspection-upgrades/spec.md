# Spec Delta

## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go, Python, Cargo, Maven, Composer, NuGet and RubyGems packages SHALL produce
one Tech Stack report. Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older
change with no ecosystem SHALL still read as npm.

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

#### Scenario: A .NET project beside the others

- **WHEN** a selection holds a .NET project beside npm, Go, Python, Cargo, Maven or Gradle workspaces and a package
  shares a name with a package of another ecosystem
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a NuGet row links the line that decides its version and uses nuget.org for registry links

#### Scenario: A Bundler project beside the others

- **WHEN** a selection holds a Bundler project beside npm, Go, Python, Cargo, Maven or Composer workspaces
- **THEN** the report keeps a separate row, evidence, call sites and Fix Prompt for each package
- **AND** a Ruby row names its gem, links its line in the Gemfile or the gemspec and uses RubyGems.org for registry
  links

## ADDED Requirements

### Requirement: Tech Stack reads Bundler dependencies

Tech Stack SHALL read each project's direct gems from its `Gemfile` or `gems.rb` and from the gemspecs beside it, and
each installed version from the lock beside it. A gemspec with no Gemfile SHALL be a project of its own. With no
readable lock, only a requirement of one exact version SHALL give a version. No Ruby file of the repository SHALL run.
Ruby itself and Bundler SHALL NOT be dependencies.

#### Scenario: A direct gem with a newer release

- **WHEN** a Gemfile lists `gem "faraday", "~> 2.9"`, the lock installs `2.9.0`, RubyGems.org lists `2.14.0`, a Ruby
  file calls a method of the gem's client and the release notes of `2.14.0` name that method
- **THEN** the report holds a package change with its release evidence, its line in the Gemfile and the call site

#### Scenario: A gem for development

- **WHEN** a gem is only in the groups `development` and `test`, or a gemspec adds it with
  `add_development_dependency`
- **THEN** the report can hold a package change for it that cites its line and says that it is for development

#### Scenario: A version for one platform

- **WHEN** the lock lists `nokogiri (1.18.0)`, `nokogiri (1.18.0-arm64-darwin)` and `nokogiri (1.18.0-x86_64-linux-gnu)`
- **THEN** the installed version is `1.18.0` for all of them

#### Scenario: A gem with its own dependencies

- **WHEN** a Gemfile holds `gemspec`, and `fleet.gemspec` adds `faraday` on line 14
- **THEN** `faraday` is a direct gem of that project, and its package change cites line 14 of `fleet.gemspec`

#### Scenario: Several projects in one repository

- **WHEN** `apps/shop` and `apps/admin` each hold a Gemfile with a lock, and the engine `engines/billing` has only a
  gemspec that both load with `path:`
- **THEN** the gems of each Gemfile belong to its own workspace
- **AND** the gems of the engine take the versions of the nearest lock whose Gemfile loads it

#### Scenario: A gem from another source

- **WHEN** a gem comes from `git:` or `github:`, or from a `source` other than RubyGems.org, such as the paid gem
  `sidekiq-pro`
- **THEN** Tech Stack looks nothing up for it and lists a coverage gap that says why and holds no address
- **AND** a gem that the project loads with `path:` from the same repository is its own code and gets no gap
- **AND** `https://gem.coop` counts as RubyGems.org, because it copies every public gem, and a path on it such as
  `https://gem.coop/@acme` counts as another source

#### Scenario: A lock that is behind the Gemfile

- **WHEN** a Gemfile requires `~> 3.0` of a gem and the lock installs `2.9.0`
- **THEN** the gem has a coverage gap, and Tech Stack looks nothing up for it

#### Scenario: No lock

- **WHEN** a library commits no `Gemfile.lock`, or the lock is over the metadata size limit
- **THEN** only a requirement of one exact version gives an installed version
- **AND** every other gem has a coverage gap that names the missing lock, and the report finishes

#### Scenario: A transitive gem

- **WHEN** a gem is in the lock and in no Gemfile and no gemspec
- **THEN** Tech Stack looks nothing up for it

#### Scenario: A Gemfile that is partly unreadable

- **WHEN** a Gemfile names some gems through code that can change
- **THEN** the gems that it names directly are checked, and one coverage gap says that the others could not be read

### Requirement: Gem versions compare as RubyGems compares them

Tech Stack SHALL compare versions and requirements as `Gem::Version` and `Gem::Requirement` do: any number of parts,
trailing zeros that change nothing, a letter that makes a prerelease, and the operators `=`, `!=`, `>`, `<`, `>=`, `<=`
and `~>`. Only a release with no letter SHALL be stable. A requirement it cannot read SHALL be a coverage gap for its
gem alone.

#### Scenario: Equal versions

- **WHEN** versions are `1.0`, `1.0.0` and `1`
- **THEN** they are equal, and `1.0.0.rc1` is older than each of them

#### Scenario: A pessimistic requirement

- **WHEN** a requirement is `~> 7.1` or `~> 7.1.2`
- **THEN** the first allows `7.2.0` and not `8.0.0`, and the second allows `7.1.9` and not `7.2.0`

#### Scenario: Several requirements

- **WHEN** a gem has the requirements `>= 6.1`, `< 9` and `!= 7.0.0`
- **THEN** a version has to meet all of them

#### Scenario: A version made to be slow

- **WHEN** a lock or a requirement holds a version of 100,000 characters, of 10,000 parts or with 100,000 spaces
- **THEN** it counts as unreadable, and the report finishes

### Requirement: Bundler recommendations require verifiable releases and uses

A use SHALL count for a direct gem only through the reviewed list of what published gems declare: constants, `require`
paths and the methods for a class body, a routes file or a template. The longest name SHALL decide. The uses of a gem
that is not direct SHALL go to the only direct gem that requires it in one exact version, else to the only one that
brings it in, else to `rails` if it does. A library of Ruby itself SHALL count only if its gem is direct. A similar name
SHALL never bind a use.

#### Scenario: A constant of a gem

- **WHEN** a file calls `Faraday::Retry::Middleware.new`, and the project has `faraday` and `faraday-retry`
- **THEN** the use belongs to `faraday-retry`, and `Faraday.new` belongs to `faraday`

#### Scenario: A method that a gem adds

- **WHEN** a model calls `has_paper_trail`, and the routes file calls `devise_for :users`
- **THEN** the uses belong to `paper_trail` and `devise`

#### Scenario: A gem that another one brings in

- **WHEN** a model names `ActiveRecord::Base`, and the Gemfile lists `rails`, `public_activity` and `kaminari`, which
  all bring in `activerecord`
- **THEN** the use belongs to `rails`, because it alone requires `activerecord` in one exact version
- **AND** so it does in a repository with no lock

#### Scenario: A gem that several others bring in

- **WHEN** a file names `Rack::Utils`, and three direct gems bring in `rack`, none of them in one exact version
- **THEN** the use belongs to `rails` if it is one of the three, and otherwise to no gem

#### Scenario: Two gems with one constant

- **WHEN** a file uses `Paperclip::Attachment`, and the project has only the fork `kt-paperclip`
- **THEN** the use belongs to `kt-paperclip`
- **AND** it belongs to no gem if the project has both `paperclip` and `kt-paperclip`

#### Scenario: A library that Ruby ships

- **WHEN** a file calls `JSON.parse`, and the lock has `json` because `rails` needs it
- **THEN** the use belongs to no gem, because the file would work with Ruby alone
- **AND** it belongs to `json` if the Gemfile lists that gem

#### Scenario: A gem that is not on the list

- **WHEN** a file uses `Fleetwood::Client`, and the Gemfile lists a public gem `fleetwood` that the list lacks
- **THEN** the use binds to no gem, and a coverage gap says that Carl can’t tell which code uses `fleetwood`

#### Scenario: A release that needs a newer Ruby

- **WHEN** the project names Ruby `3.1` in `.ruby-version`, its Gemfile, its gemspec or its lock, and the newest release
  requires `>= 3.2`
- **THEN** that release is no candidate, and an older release that allows Ruby 3.1 can be one
- **AND** the Fix Prompt says so if the project names no Ruby version

#### Scenario: Release notes

- **WHEN** a release's tag names the gem and the version, or it names the version alone in a repository that has the
  gem's name or holds its gemspec at the root, or the release's own metadata links such a tag or the changelog
- **THEN** those notes count as the release's evidence
- **AND** a tag of a repository with several gems counts for none of them without one of these proofs

#### Scenario: Long release notes

- **WHEN** a release of `rails` has notes of 82,000 characters, with a section for each of its gems
- **THEN** Tech Stack reads all of them, because GitHub allows 125,000 characters

#### Scenario: A release note names a Ruby method

- **WHEN** a note names `Client#send_request`, `Client.build` or `Faraday::Client#send_request`, and the pinned code
  calls that method on that class of the gem
- **THEN** the note counts for that call site
- **AND** a note counts for a constant that it names with its module, such as `Faraday::UploadIO`, and for a class body
  method that it writes as code, such as `has_paper_trail`
- **AND** a note that names only a method such as `send_request`, or only a constant such as `Client`, counts for
  nothing

#### Scenario: A gem that its author gave up

- **WHEN** a gem had no release for years, or its description calls it deprecated
- **THEN** Tech Stack claims no deprecation and names no replacement, because RubyGems.org has no field for either

#### Scenario: A release that was taken back

- **WHEN** RubyGems.org lists the gem and no longer lists the installed version
- **THEN** the gem has a coverage gap that says so

### Requirement: A private repository sends only proven public gems

For a private repository Tech Stack SHALL send RubyGems.org a request only for a gem that is proven public without that
repository: RubyGems.org returned the same gem and version in this process for a public repository, or the gem is on the
list of public gems that ships with CarlNotes. The check SHALL run immediately before each request. The repository's own
lock SHALL NOT count as proof. No request SHALL have a credential or an address that the project declares.

#### Scenario: A gem with no proof

- **WHEN** a private repository's lock says that `acme-pricing` comes from `https://rubygems.org/`, because a company
  server passes its gems on under that address
- **THEN** no request names the gem, not even one to learn whether it is public
- **AND** the gem gets the reason that Carl couldn’t confirm this package version was public

#### Scenario: A public gem

- **WHEN** a private repository uses `rack`, and the list that ships with CarlNotes holds it
- **THEN** Tech Stack looks the gem up

#### Scenario: A gem from a public read

- **WHEN** RubyGems.org returned the same gem and version during the read of a public repository
- **THEN** Tech Stack looks the gem up
- **AND** it sends no request if the lock has a checksum that differs from the one that RubyGems.org returned

#### Scenario: Private servers and credentials

- **WHEN** a Gemfile declares `source "https://token@gems.acme.example"`, and the repository holds `.bundle/config`
- **THEN** Tech Stack contacts RubyGems.org alone and sends neither the address nor the token anywhere
- **AND** no Inspection kind reads `.bundle/config`

### Requirement: Every worker process shares one RubyGems.org request limit

All worker processes together SHALL start at most five RubyGems.org requests a second, each retry included. A request
SHALL wait for its turn as long as it takes, and the wait SHALL fail no lookup. If Redis cannot be reached, each process
SHALL keep the same pace for its own requests. One Inspection SHALL look up at most 1,000 gems, and the gems past that
number SHALL share one coverage gap.

#### Scenario: Inspections in several processes

- **WHEN** Inspections in several worker processes look gems up at the same time
- **THEN** all of them together start no more than five requests in any second

#### Scenario: A gem that did not change

- **WHEN** a second lookup asks for a gem whose version list the process still holds
- **THEN** the request asks RubyGems.org only whether the list changed
- **AND** a response that nothing changed gives the same evidence as the first lookup

#### Scenario: A gem with nothing to report

- **WHEN** a gem's installed version is its newest release
- **THEN** Tech Stack reads its version list alone and asks for no details of a release

#### Scenario: Redis cannot be reached

- **WHEN** Redis cannot be reached while Ruby lookups run
- **THEN** each process keeps the pace for its own requests and no lookup fails for that reason

### Requirement: RubyGems.org outages leave a report

RubyGems.org reads SHALL retry transient failures under the same rules as other registry reads. After the retries are
exhausted the Inspection SHALL keep verified work, record a coverage gap for each affected gem and finish the report,
Fix Prompts, podcast episode, film and single email through normal publication.

#### Scenario: A lookup recovers

- **WHEN** RubyGems.org fails once and then responds
- **THEN** the gem's changes appear with no coverage gap

#### Scenario: RubyGems.org stays down

- **WHEN** every RubyGems.org request exhausts its retries and an npm, Go, Python, Rust, Java, PHP or C# change has
  evidence
- **THEN** publish the supported action with its Fix Prompt and mark Ruby coverage incomplete
- **AND** each later gem gets the same coverage gap with no further request, and no successful step is charged twice

#### Scenario: RubyGems.org does not list a gem

- **WHEN** RubyGems.org responds that a gem does not exist
- **THEN** the gem has a coverage gap and no retry

#### Scenario: A large or malformed response

- **WHEN** a version list lacks its expected form or passes the size limit
- **THEN** that gem has a coverage gap and every other gem is still checked
- **AND** the lists of the largest public gems, such as `sorbet-static` with 2 MB, are inside the limit

### Requirement: A Bundler Fix Prompt cites the declaration and gives Bundler's commands

A Fix Prompt for a gem SHALL name the gem, the release, its notes, the verified uses and the line that declares it. It
SHALL give the Bundler commands for the folder of the lock, name the gems that hold the release back and give the
command that checks the result. It SHALL say so if the project's Ruby version or the release's Ruby requirement is
unknown.

#### Scenario: A requirement that allows the release

- **WHEN** a Gemfile requires `~> 2.9` of `faraday` and the recommended release is `2.14.0`
- **THEN** the command is `bundle update faraday --conservative`, for the folder of that Gemfile
- **AND** the Fix Prompt says that the lock has to show `2.14.0` afterwards, because Bundler also succeeds with an older
  version if another gem holds the release back
- **AND** it says to read what else changed in the lock, because the command can move other gems up or down

#### Scenario: A requirement that does not allow the release

- **WHEN** a Gemfile requires `~> 2.9` of `faraday` and the recommended release is `3.0.0`
- **THEN** the Fix Prompt names the line and the requirement `~> 3.0`, then gives the same command
- **AND** the package change requires a migration plan

#### Scenario: A declaration in a gemspec

- **WHEN** `fleet.gemspec` adds the gem with a requirement that does not allow the release
- **THEN** the Fix Prompt names the line of the gemspec, and the command runs in the folder of the lock

#### Scenario: Another gem holds the release back

- **WHEN** the lock says that `faraday_middleware` needs `faraday ~> 1.0` and the recommended release is `2.14.0`
- **THEN** the Fix Prompt names `faraday_middleware` with its requirement
- **AND** it says that Bundler moves the gem along if a newer release of it allows `2.14.0`, and to upgrade or remove
  the gem first if the lock still shows the old version
- **AND** it names no gem that the release needs in one exact version, such as `actionpack` for `rails`, because Bundler
  moves that gem with the release

#### Scenario: The release needs another gem at a new version

- **WHEN** the release needs `rack >= 3`, the lock has `rack 2.2.9`, the Gemfile requires `~> 2.2` of `rack`, and the
  installed `rack-legacy` needs `rack < 3`
- **THEN** the Fix Prompt names the line of `rack` with the new requirement
- **AND** it names `rack-legacy` as a gem that can hold the release back

#### Scenario: A project with no lock or no Gemfile

- **WHEN** the project has a Gemfile and no lock
- **THEN** the command is `bundle install`, because Bundler updates no gem without a lock
- **AND** a library with only a gemspec gets no Bundler command, because Bundler runs nothing without a Gemfile

#### Scenario: The check command

- **WHEN** the project declares `rspec-rails` or `rspec`, declares `minitest` beside a `Rakefile`, or is a Rails
  application
- **THEN** the Fix Prompt gives the command of that test runner after `bundle check`

### Requirement: A Bundler file cannot hold the worker

Tech Stack SHALL read a Gemfile, a gemspec and a lock only up to the metadata size limit. It SHALL parse each file once
and SHALL do work in proportion to the file's length, no matter what it holds. A file that cannot be read SHALL be one
coverage gap, and the Inspection SHALL go on.

#### Scenario: A lock made to be slow

- **WHEN** a `Gemfile.lock` of 2,000,000 bytes lists one gem 20,000 times, gives one gem 50,000 dependencies or holds a
  line of 1,000,000 characters
- **THEN** the report publishes with every other change
- **AND** the worker's other work continues during the read

#### Scenario: A large real lock

- **WHEN** a lock lists 600 gems with their checksums, as a large Rails application does
- **THEN** Tech Stack reads the installed versions and joins the uses of its gems

#### Scenario: Hundreds of large locks

- **WHEN** a repository holds 172 locks of 2,000,000 bytes, or its Gemfiles declare 160,000 gems
- **THEN** Tech Stack reads up to a shared limit, and one coverage gap names each part that it did not read
- **AND** the `composer.lock` files of a PHP repository share a limit of their own
