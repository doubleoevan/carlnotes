# Proposal

## Why

Carl reads a PHP file as lines of text. He cannot follow a changed class to its callers, he misses a lazy Eloquent or
Doctrine read inside a loop, and Tech Stack refuses a PHP repository. Go, Python, Rust, Java and Kotlin already have
full support, and PHP can use the same reader, the same check names and the same report.

The same change fixes what a model reads of a private package server. Some package files show its address and others
show a blank, so Carl either learns a private name or cannot tell two servers apart. The C# story built this part, and
it reaches main with PHP.

## What Changes

- **The source reader parses PHP as syntax.** Classes, interfaces, traits, enums, functions and methods get their line
  ranges. Names resolve through namespaces, `use` statements, Composer's autoload rules and `require` paths. A Laravel
  facade and a `class_alias` count as re-exports.
- **Every Inspection kind's static checks read PHP under today's check names.** They cover Eloquent, Doctrine and raw
  SQL, Guzzle and Laravel's HTTP client, queues, Horizon and Messenger, the PHP model clients and the Security sinks.
  They also know the queries, web clients and workers of WordPress, Drupal, CodeIgniter, CakePHP, Yii, Joomla, Magento,
  Moodle, Nextcloud, TYPO3 and other PHP frameworks.
- **Blade and Twig templates stay text and keep their line checks.** They count as screens for the frontend grade. A
  lazy relation read in a template loop or in a Laravel API resource is a lead only if selected code passes it a list
  of rows without that relation.
- **Tech Stack reads `composer.json` and `composer.lock`.** Packagist supplies versions and release evidence, and the
  lock's autoload rules join a use to its package. Each finding gets a Fix Prompt with Composer's commands.
- **A private repository sends Packagist only proven public packages.** An `auth.json` beside a `composer.json` is never
  read.
- **Placeholders for private package servers.** In the package files of a private repository a model reads a placeholder
  such as `https://private-server-4f2a9c1b/path-81d2e0aa` in place of a private address. The scheme, the port and the
  fact that an address holds a password stay visible. People read the real address again in the report, the Fix Prompt,
  the full email and the MCP tools. The podcast and the chat say "your private package server". The placeholders replace
  the mask of Cargo, Maven and Gradle files and cover Python, JavaScript, .NET and Composer files, which show addresses
  today. A public repository's addresses stay as written, and only their credentials are hidden.
- **The selection policy knows PHP projects.** It leaves out Laravel's and Symfony's generated files and the core of a
  framework that an application commits, such as WordPress. It reads a namespace folder such as `app/Evaluation/` that a
  folder rule drops today, reads the hooks of a Drupal module and applies each kind's test rule to PHP tests.
- **Incremental reads follow PHP edges.** A baseline whose read took PHP as lines causes one full read with reason
  `baseline`. The map version stays 2, so no other Topic pays for a full read.
- **The evaluation gains PHP.** It adds a Laravel fixture repository, a PHP Tech Stack fixture, a PHP release plan and
  PHP source in the scaled read benchmark. Every existing bar stays.
- **Every language's read gets faster.** The parser takes its memory from mimalloc, and the one text rule that runs on
  every file leaves a file with no deployment word early.

Nothing in this change is breaking. No stored map or finding is rewritten. One migration adds a nullable column.

## Capabilities

### New Capabilities

- `private-server-placeholders`: what a model reads in place of a private package server's address, where people read
  the real address again, and how a finding keeps its placeholders.

### Modified Capabilities

- `source-reader`: PHP joins the languages with full support, with requirements for its symbols, names, autoload rules,
  include paths, facades, value types, static checks, templates, package uses, Composer files and build limits.
- `inspection-read-planning`: a line-based PHP baseline causes one full read, the list of syntax languages gains PHP,
  and incremental reads follow PHP edges with the compact baseline.
- `inspection-upgrades`: Tech Stack reads Composer dependencies, verifies releases and uses, proves names for private
  repositories, shares one Packagist request limit, survives an outage and writes Composer Fix Prompts. One Inspection
  looks up at most 1,000 packages on each of crates.io and Packagist.
- `repository-inspections`: Tech Stack accepts PHP with `composer.json`, the selection, subject and frontend rules cover
  PHP projects, the credentials of Composer, .NET, Yarn and Bun files are masked, and the two mask requirements move to
  the placeholders.
- `quality-inspections`: structure leads cover PHP, Cleanup claims nothing about whether PHP code is used, and Agent
  readiness reads `composer.json` beside the guides.
- `security-inspections`: Secrets in code reads PHP settings, constants and Laravel's application key.
- `inspection-findings`: cited PHP lines are checked with PHP's syntax, where `#[` starts an attribute. In every
  language a Performance or Security prompt holds at most 100 leads of a subject, the strongest first. A lead on a call
  whose method runs a query names that query.
- `inspection-source-metrics`: the scaled benchmark measures PHP at the current size limit.
- `eval-harness`: PHP suites are scored apart from the release gate and run first in a PHP release plan.
- `docs-site`: the language table lists PHP with full support and names its limits, and the guide says what a model
  reads of a private package server.

## Impact

- **Crate:** `crates/source-reader` gains `tree-sitter-php`, a PHP walk, a Composer resolver and PHP rule files. CI's
  `source-reader` job still builds the binary, and no Dockerfile step changes.
- **Pipeline:** `packages/pipeline/inspections/` gains a Packagist client, Composer version rules, a lock reader and
  PHP file rules. `packages/contracts/` gains the `composer` ecosystem and manifest.
- **Evals and benchmark:** `evals/inspection-findings/` and `scripts/inspectionReaderBenchmark.ts`.
- **Docs:** the Health Code Inspections page, the Security FAQ, the privacy page, the telemetry, deployment and runtime
  guides and the agent guides.
- **Requests:** Packagist's public metadata host, `repo.packagist.org`, joins the registries that the worker reads.
- **Database:** `inspection_findings` gains one nullable, encrypted column for the placeholders of a finding. A finding
  without placeholders stores nothing.
- **Api and clients:** Every read of a finding's text gives the real address back through one shared function.
- **No** new setting, new route or new model call. A Topic with PHP source pays for one full read.
- **Largest risk:** PHP parses at half of Java's speed, and before this change a scaled Java read already took 42.5 of
  its 45 seconds.
- **Order:** C# is built at the same time. PHP reaches main first and holds what C# built for both: the placeholders,
  the faster release check and the allocator. C# drops its copies when it rebases.
