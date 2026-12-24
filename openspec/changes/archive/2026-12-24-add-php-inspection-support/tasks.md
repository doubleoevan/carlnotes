# Tasks

## 1. The grammar in the reader

- [x] 1.1 Add `tree-sitter-php = "=0.25.2"`, read `.php`, `.phtml` and Drupal's endings with `LANGUAGE_PHP` and give
      `.blade.php` and `.twig` their own line languages. Verify with crate tests that a class file, an HTML page and an
      attribute parse, and that a Blade file with a loop never counts as parsed and keeps its line checks.
- [x] 1.2 Write `php_syntax/` with one walk that resolves namespaces, `use` clauses and names, and lists symbols with
      their ranges. Verify with tests for grouped `use`, function and constant fallback, two namespace blocks, letter
      case, doc comments, attributes, traits, enums, promoted properties and anonymous classes.
- [x] 1.3 Share the name table and the number packing of the Java facts with PHP under names that both languages fit.
      Verify that every Java and Kotlin crate test and golden result stays the same.
- [x] 1.4 Add PHP to the benchmark's scaled mode, with a header that keeps the opening tag, `namespace` and `use` lines
      and one `composer.json` for each copy. Verify with its tests that each copy keeps its symbols and its projects.
- [x] 1.5 Measure a scaled PHP read of 345 MB in two slots with symbols alone. If one run misses 45 seconds or 384 MiB,
      make the reader cheaper before any rule is written. Take the C# story's memory pool file unchanged only then, and
      compare three runs with it and three without it. Verify by the recorded measurement.

## 2. Composer projects and links

- [x] 2.1 Read every selected `composer.json` into autoload rules and resolve a class through the three rings. Verify
      with tests for the longest prefix, several folders, the empty prefix, PSR-0, `autoload-dev`, path repositories,
      nested projects, a framework with four folders for one prefix, a hostile file and a file limit.
- [x] 2.2 Index the classes, functions and constants that a batch declares and link names to files: at most eight files
      for one name, a reason for a missing class. Verify with tests for `classmap`, WordPress functions, `files`, an
      ambiguous class and a missing class.
- [x] 2.3 Compute `require` and `include` paths from constant parts. Verify with tests for `__DIR__`, `dirname`, project
      helpers, constants of another file, a changing part and a path outside the selection.
- [x] 2.4 Stream `composer.json` and the `autoload.files` files with every batch in `sourceReader.ts`. Verify that a
      split read keeps the edges and calls of a whole read, except those that the spec names.
- [x] 2.5 Type values, record calls and make facades, `class_alias` and configured aliases re-exports. Verify with tests
      for parents, traits, interfaces, promoted properties, doc comments, container reads, real-time facades, a facade
      with two bindings and a framework facade.
- [x] 2.6 Update the crate's AGENTS.md and the module map for the new modules. Verify that each named path exists.

## 3. Performance and Security checks

- [x] 3.1 Write the Performance rule list and the Eloquent checks. Verify with tests for each planted case and each
      clear case of design decision 8, one candidate for each relation of a loop, and a split read.
- [x] 3.2 Add the Doctrine, PDO, mysqli, DBAL and `$wpdb` checks. Verify with tests for limits, fetch joins, getters,
      batched `flush` and query texts.
- [x] 3.3 Add request, fan-out, model call and worker checks. Verify with tests for each library of decision 10, a local
      file path, a queued job, a command, `concurrency` and a literal list.
- [x] 3.4 Link everything that renders a template to the template's file and check the loops of Blade and Twig files.
      Verify with tests for `compact`, arrays, `with`, `Route::view`, a Livewire component, a mailable, `#[Template]`,
      `renderView`, two controllers, nested loops, a loaded relation and a template that nothing renders.
- [x] 3.5 Check the relation reads of API resources through the code that passes them rows. Verify with tests for
      `collection`, `new`, `make`, `toResourceCollection`, `toResource`, a resource inside a resource, `whenLoaded`, a
      loaded relation, a single row and a resource that nothing uses.
- [x] 3.6 Follow loaded relations through declared types, routes, `setRelation`, `chaperone`, guards and `loadMissing`,
      and give migrations no candidate. Verify with a test for each scenario of the requirement on loaded relations.
- [x] 3.7 Count a loop only over data: lists in the code, lists that code fills, batches and the condition of a `while`.
      Verify with a test for each scenario of the requirement on loops.
- [x] 3.8 Find a query one method down, name it in the lead and follow it in an incremental read. Verify with crate
      tests for interfaces, caches and closures and with TypeScript tests for the prompt, the scope and the selection.
- [x] 3.9 Follow the repositories and query builders of packages and of the project to their model. Verify with a test
      for each scenario of the requirement on repositories.
- [x] 3.10 Order the leads of a subject with more than 100 in every language. Verify with tests that a route, a loop and
      the first lead of a file come first and that 100 leads keep their order.
- [x] 3.11 Keep a very long name out of symbols and observations in every language. Verify with a test that the result
      of each language stays smaller than its file.
- [x] 3.12 Write the Security rule list and the text rules for raw template output. Verify with tests for each operation
      with a changing and with a constant value.
- [x] 3.13 Raise the reader's rule version in the crate and in `packages/contracts/sourceReader.ts`, pin the new digest
      and update the golden results. Verify with the whole crate suite, clippy and `cargo fmt --check`.

## 4. The shared selection and the other checks

- [x] 4.1 Extend the exclusions, the neighbor rules, the namespace folder rule and the test rule, admit Drupal's PHP
      files beside a `*.info.yml` file and raise `INSPECTABLE_FILE_RULES_VERSION`. Verify with a selection test for
      each scenario of the `repository-inspections` delta, for selection, reading order and stored findings.
- [x] 4.2 Add PHP's subject patterns, screens and template endings, count mail templates, error pages and a new Laravel
      project's files only beside other frontend code, and read `#[` as code in the three places. Verify with tests for
      one ordinary file per subject, an API with no screen, an API with a new project's files, mail alone, a WordPress
      theme and an attribute line.
- [x] 4.3 Add PHP to the Quality checks with no reachability claim. Verify with tests for length, nesting, many types,
      route texts, a changing `require` beside TypeScript and repeated blocks.
- [x] 4.4 Check the forms of PHP secrets against the secret scan and add what is missing. Verify with tests for each
      scenario of the `security-inspections` delta.
- [x] 4.5 Extend the finding checks with PHP's declarations and syntax words. Verify with tests for each scenario of the
      `inspection-findings` delta.
- [x] 4.6 Update the subject, selection and language tables of `packages/pipeline/inspections/AGENTS.md`. Verify against
      the code.

## 5. Incremental reads

- [x] 5.1 Add `php` to `SYNTAX_LANGUAGES` and to the later languages. Verify that a selection with PHP and an older
      baseline is one full read with reason `baseline`, that a selection with Blade files alone keeps its baseline and
      that the map version is unchanged.
- [x] 5.2 Verify with tests that a changed class brings in its callers through a direct call, a parent, a trait, a
      facade, `class_alias` and a route, and that a changed controller brings in its template.
- [x] 5.3 Verify with tests that a resumed pass with no pinned selection continues as a full read, that one with a
      pinned selection finishes and records the gap, and that the stored baseline holds the compact calls alone.

## 6. Tech Stack

- [x] 6.1 Read `composer.json` rows in the crate and `composer.lock` in TypeScript, and add the `composer` ecosystem to
      the contracts, the selection and the picker. Verify with tests for each group, platform packages, a missing lock,
      `replace`, path repositories, PHP versions, malformed files and size limits.
- [x] 6.2 Write `composerVersions.ts`. Verify with tests for four-part versions, stabilities, patch releases, branches
      and every constraint form, and with a cost test on a hostile constraint.
- [x] 6.3 Emit package uses for Tech Stack and join them by autoload prefix. Verify with tests for nested prefixes, a
      shared prefix, PSR-0, a class map, functions and an unbound use.
- [x] 6.4 Write the Packagist client on the shared registry helpers. Verify against recorded responses with tests for
      the minified form, `__unset`, `abandoned`, entity tags, a missing package, the size limit, retries, the shared
      slot across processes and an outage that still ends with a report.
- [x] 6.5 Look up only proven public names for a private repository. Verify with tests that no request holds a private
      name, a credential or an address, and that the proof is checked right before each request.
- [x] 6.6 Add release evidence, compatibility with the PHP version, coverage gaps and Composer's Fix Prompt commands,
      with the line about `composer why-not`.
      Verify with report tests for an adoption, a replacement, a review, a development package and a nested project.
- [x] 6.7 Update the product docs, the privacy page, the domain skill and the messages that list the supported
      languages. Verify with a search for each list that names Java or Maven.

## 7. The fixtures and the release plan

- [x] 7.1 Write the `recipe-marketplace` fixture with its predecessor, its labels and its unpaid candidate check for
      Performance, Security and Quality, with one planted and one clear API resource. Verify with the check, `php -l`
      on each file and the fixture digest test.
- [x] 7.2 Write `tech-stack-php.json`. Verify with the offline fixture test that each action has its evidence and that
      the controls give none.
- [x] 7.3 Add the `php-release` plan with its price references and refuse Packagist in every suite. Verify with tests
      for the order, the other plans' order, a stop at the limit and a resume.
- [x] 7.4 Update `evals/README.md` and the module map. Verify each command as written.

## 8. Shared addresses and the rebase

- [x] 8.1 Rebase on main, keep every language's entries, take the next rule versions and rebuild the changed
      requirements from the text on main. Verify with strict validation and the tests of every language.
- [x] 8.2 Add Composer's files, its settings that hold a host and its public hosts to the shared address function, and
      use the words of C#'s placeholder requirement in the spec. Verify with made-up Composer files through the real
      function for each scenario of the `private-server-placeholders` delta, and correct the docs to what the tests
      show.
- [x] 8.3 Take the placeholders of the C# story unchanged, with their migration, their specs, their design and their
      docs, because PHP reaches main first. Verify their tests in every workspace, `bun run db:replay`, and that the
      list of steps in `serverPlaceholderModelRequests.test.ts` is the list of callers that a search of the source
      finds.
- [x] 8.4 Take the early exit of the release check and the parser's allocator of the C# story unchanged. Verify the
      golden results of every language and compare a scaled read of another language with the one on main.

## 9. Integration checks

- [x] 9.1 Run the scaled benchmark for the PHP tree and for every fixture repository together, for each kind, in two
      slots. Verify that each run meets each limit, and record the results in `apps/docs/telemetry-coverage.md`.
- [x] 9.2 Run the paid PHP suites and then the remaining suites of the plan with
      `INSPECTION_EVAL_LIMIT_DOLLARS=60`. Verify that each suite holds its bar, or list each unrun suite with its
      estimate.
- [x] 9.3 Run `bun run check` and the integration suites. Verify that both end without a failure.

## Workflow follow-up

- Run `/ship` up to the manual review. Evan reviews, commits, pushes and archives.
- After the deploy Evan runs a Performance and a Tech Stack inspection of a small public Laravel repository.
