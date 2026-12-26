# Proposal

## Why

Carl reads a Ruby file as lines of text. He cannot follow a changed class to its callers, he misses the lazy
ActiveRecord read that makes a Rails page slow, and Tech Stack refuses a Ruby repository. Go, Python, Rust, Java,
Kotlin, PHP and C# already have full support, and Ruby can use the same reader, the same check names and the same
report.

## What Changes

- **The source reader parses Ruby as syntax.** Classes, modules and methods get their line ranges. Names resolve through
  Ruby's own constant lookup, Zeitwerk's rule from constant to path, `require` and `require_relative`. A mixed-in
  module, `delegate` and Forwardable count as re-exports.
- **ERB, Haml and Slim templates are read as Ruby code at their own lines.** A Rails page reads its rows in its
  template, so a template loop is checked through the code that renders it.
- **Every Inspection kind's static checks read Ruby under today's check names.** They cover ActiveRecord, Sequel,
  Mongoid, ROM and raw SQL, the Ruby web clients, model clients and job libraries, and the Security sinks of Rails,
  Sinatra, Roda, Grape and Hanami.
- **A lead says what helps.** `rental.bikes.count` in a loop runs a query even after `includes`, so its lead never asks
  for `includes`.
- **Tech Stack reads `Gemfile`, `Gemfile.lock` and gemspecs.** RubyGems.org supplies versions and release evidence, and
  a reviewed list of what each gem publishes joins a use to its gem. Each finding gets a Fix Prompt with Bundler's
  commands.
- **A private repository sends RubyGems.org only proven public gem names.** A private gem server gets the placeholder
  that every other package server has.
- **The selection policy knows Ruby projects.** It leaves out generated folders beside a Gemfile, applies each kind's
  test rule to `spec/` and `test/`, and reads a namespace folder such as `app/models/ci/build/` that a folder rule drops
  today.
- **Incremental reads follow Ruby edges.** A baseline whose read took Ruby as lines causes one full read with reason
  `baseline`. The map version stays 2, so no other Topic pays for a full read.
- **PHP and Ruby share one link step.** The part of the PHP reader that knows nothing of PHP moves into a module that
  both use. Three PHP results change, and each one closes a gap: the text of a query that grows in a branch, an address
  whose host ends at `?` or `#`, and a method behind modules that include each other.
- **The evaluation gains Ruby.** It adds a Rails fixture repository, a Ruby Tech Stack fixture, a Ruby release plan and
  Ruby source in the scaled read benchmark. Every existing bar stays.

Nothing in this change is breaking. No stored map or finding is rewritten, and there is no migration.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-reader`: Ruby joins the languages with full support, with requirements for its symbols, constants, load paths,
  mixins, value types, static checks, templates, gem uses, Gemfile rows and build limits.
- `inspection-read-planning`: a line-based Ruby baseline causes one full read, the list of syntax languages gains Ruby,
  and incremental reads follow Ruby edges with the compact baseline.
- `inspection-upgrades`: Tech Stack reads Bundler dependencies, compares versions as RubyGems does, verifies releases
  and uses, proves names for private repositories, shares one RubyGems.org request limit, survives an outage and writes
  Bundler Fix Prompts.
- `repository-inspections`: Tech Stack accepts Ruby with a Gemfile or a gemspec, and the selection, subject and frontend
  rules cover Ruby projects.
- `private-server-placeholders`: the package files and the public hosts gain Bundler's.
- `quality-inspections`: structure leads cover Ruby, and Cleanup claims nothing about whether Ruby code is used.
- `security-inspections`: Secrets in code reads the settings of Ruby repositories.
- `inspection-findings`: cited Ruby lines are checked with Ruby's syntax.
- `inspection-source-metrics`: the scaled benchmark measures Ruby at the current size limit.
- `eval-harness`: Ruby suites are scored apart from the release gate and run first in a Ruby release plan.
- `docs-site`: the language table lists Ruby with full support and names its limits.

## Impact

- **Crate:** `crates/source-reader` gains `tree-sitter-ruby` at a pinned commit, a Ruby walk, a template step, a
  constant resolver and Ruby rule files. About two thirds of `php_syntax/` move to `untyped_languages/`. CI's
  `source-reader` job still builds the binary, and no Dockerfile step changes.
- **Pipeline:** `packages/pipeline/inspections/` gains a RubyGems.org client, gem version rules, Gemfile and lock
  readers, a list of gem contents and Ruby file rules. `packages/contracts/` gains the `rubygems` ecosystem, the Gemfile
  rows and the symbol kind `module`.
- **Evals and benchmark:** `evals/inspection-findings/` and `scripts/inspectionReaderBenchmark.ts`.
- **Docs:** the Health Code Inspections page, the privacy page, the telemetry, deployment and runtime guides and the
  agent guides.
- **Requests:** `index.rubygems.org` and `rubygems.org` join the registries that the worker reads.
- **No** new setting, new route, new table or new model call. A Topic with Ruby source pays for one full read.
- **Largest risk:** Ruby writes no types. A value without proof gets no lead, so the reader misses some slow code rather
  than give a wrong lead.
- **Order:** Ruby builds on C#, Vue and Svelte, which are on main, and takes the rule versions after theirs.
