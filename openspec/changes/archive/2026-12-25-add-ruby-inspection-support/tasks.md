# Tasks

Groups 1 to 5 change Ruby's own files and the shared link step. Group 6 merges main after C# lands, and groups 7 to 9
change the shared lists.

## 1. The shared link step

- [x] 1.1 Write a script that moves the part of `php_syntax/` that names nothing of PHP to `untyped_languages/`, with
      neutral names, and run it. Verify that every PHP crate test and golden result passes with no change to an
      expected value.
- [x] 1.2 Give the shared link step its language data and its trait for finding a type by a written name, and put PHP
      behind both. Verify with the same tests, and that `untyped_languages/` names no PHP framework.

## 2. The grammar, symbols and templates

- [x] 2.1 Pin `tree-sitter-ruby` to the fixed commit and parse each Ruby ending and name. Verify with crate tests for a
      heredoc word of 300 letters, an `&` at the end of a line, a generator's template and a file with a syntax error.
- [x] 2.2 Write `ruby_syntax/` with one walk that lists symbols with their ranges, containers and visibility. Verify
      with a test for each scenario of the requirement on symbols.
- [x] 2.3 Read ERB in place. Verify with tests for loops over several tags, comment tags, `<%%`, `-%>`, printed and raw
      output, and that each line and column stays.
- [x] 2.4 Read Haml and Slim through one indentation step. Verify with tests for nested loops, `else`, attributes,
      texts with `#{…}`, filters and raw output in each of the two.
- [x] 2.5 Measure a scaled Ruby read of 345 MB in two slots with symbols alone. If one run misses 45 seconds or 384 MiB,
      make the reader cheaper before any rule is written. Verify by the recorded measurement.

## 3. Constants, projects and calls

- [x] 3.1 Read projects from Gemfiles, gemspecs and `config/application.rb`, with their gems, `path:` gems and versions.
      Verify with tests for nested projects, engines, packs, conditions, `eval_gemfile` and a hostile Gemfile.
- [x] 3.2 Resolve constants by declaration and by path. Verify with a test for each scenario of the requirements on
      constants, autoloading and split reads.
- [x] 3.3 Resolve `require`, `require_relative`, `load`, `autoload` and loops over a folder. Verify with a test for each
      scenario of the requirement on `require` paths.
- [x] 3.4 Join the parts of a class and its mixins into one member table. Verify with tests for a class that is open in
      two files, `include`, `extend`, `prepend`, `class_methods`, and 20,000 files that open one module.
- [x] 3.5 Type values and record calls, with delegation, aliases, `helper_method`, symbols that name a method and the
      limits on metaprogramming. Verify with a test for each scenario of those requirements and for each row of design
      decision 13, and with the 677 last words of the relations in 60 public repositories for the class of a relation.
- [x] 3.6 Link routes to controllers. Verify with tests for `resources`, `namespace`, `scope`, `module:`, `draw`, Hanami
      and two controllers in one file.
- [x] 3.7 Update the crate's `AGENTS.md` and the module map. Verify that each named path exists.

## 4. Performance checks

- [x] 4.1 Write the ActiveRecord lists and the checks on relations and limits. Verify with a test for each kind of call
  that was tried on Rails 8.1 and each scenario of the requirements on databases, loaded relations and loading ahead.
- [x] 4.2 Add Sequel, Mongoid, ROM and the clients of PostgreSQL, MySQL, SQLite and Redis. Verify with tests for a read
      with and with no limit and a query in a loop for each.
- [x] 4.3 Sort the block methods and count a loop only over data. Verify with a test for each scenario of the
      requirements on loops and on a query one method down.
- [x] 4.4 Check templates through the action, the partial and the component that renders them. Verify with a test for
      each scenario of that requirement in ERB, and one loop each in Haml and Slim.
- [x] 4.5 Check serializers through the code that gives them rows. Verify with a test for each library of design
      decision 10 and each scenario of that requirement.
- [x] 4.6 Add request, fan-out, model call and worker checks. Verify with tests for each library of design decision 11,
  a job, a rake task, a pool and a literal list.

## 5. Security and Quality checks

- [x] 5.1 Write the Security lists and the values that clear them. Verify with a test for each operation of
  `rules/security/ruby/operations.yml` with a changing and with a known value.
- [x] 5.2 Decide raw output by the framework that renders a template. Verify with tests for Rails, Sinatra with and with
      no escaping, Roda, Hanami, Phlex and a template that only a Gemfile explains.
- [x] 5.3 Add structure leads, module boundaries and the duplicate search with no claim about unused Ruby. Verify with a
      test for each scenario of the `quality-inspections` delta.
- [x] 5.4 Run the 517 planted lines, and read 60 public repositories with each kind after groups 4 and 5. Verify by the
  recorded counts and fixes.

## 6. The merge with main

- [x] 6.1 Merge main after C# lands, run the move of group 1 again, keep every language's entries and write the spec
      deltas again from the text on main. Verify with strict validation and the tests of every language.
- [x] 6.2 Take the next versions of the rules, the file rules and the scanners, pin the new digest and write the golden
      result of the Ruby fixture. Verify with the whole crate suite, clippy and `cargo fmt --check`.

## 7. Selection, reading and incremental reads

- [x] 7.1 Extend the exclusions, the neighbor rules, the namespace rule and the test rule, and admit the new endings and
      names. Verify with a test for each scenario of the `repository-inspections` delta, for selection, reading order
      and stored findings.
- [x] 7.2 Add Ruby's subject patterns, screens and template endings. Verify with tests for one ordinary file for each
      subject, a Rails API, a new Rails project and mail templates alone.
- [x] 7.3 Merge the prepared change of the secret scan with Ruby's forms, short values and names that are no secrets.
      Verify with a test for each scenario of the `security-inspections` delta and with 116 lines of Ruby.
- [x] 7.4 Extend the finding checks with Ruby's declarations and syntax words. Verify with a test for each scenario of
      the `inspection-findings` delta.
- [x] 7.5 Add `ruby` to `SYNTAX_LANGUAGES` and to the later languages. Verify that a selection with Ruby and an older
      baseline is one full read with reason `baseline`, that templates alone keep their baseline, that a resumed pass
      with no pinned selection continues as a full read and that the map version is unchanged.
- [x] 7.6 Verify with a test for each scenario of "Incremental reads follow Ruby edges" that a changed class brings in
      its callers through autoloading, mixins, delegation, routes and templates, and that the baseline stores the
      compact calls alone.
- [x] 7.7 Update the tables of `packages/pipeline/inspections/AGENTS.md`. Verify against the code.

## 8. Tech Stack

- [x] 8.1 Read Gemfile and gemspec rows from the crate and the lock in TypeScript, and add the `rubygems` ecosystem to
      the contracts, the selection and the picker. Verify with a test for each scenario of the requirement on Bundler
      dependencies and with a cost test on a hostile lock.
- [x] 8.2 Write `rubyGemVersions.ts`. Verify with tests for equal versions, prereleases, each operator and a hostile
      version.
- [x] 8.3 Write `scripts/write-gem-contents.ts` and the reviewed lists, and join uses to gems. Verify with a test for
      each scenario of the requirement on releases and uses, and compare the script's result with the reviewed lists.
- [x] 8.4 Write the RubyGems.org client on the shared registry helpers. Verify against recorded responses with tests for
      entity tags, a missing gem, the size limit, retries, the shared slot and an outage that still ends with a report.
- [x] 8.5 Look up only proven public gems for a private repository. Verify with tests that no request holds a private
      name, a credential or an address, and that the proof is checked right before each request.
- [x] 8.6 Add release evidence, the Ruby version, coverage gaps and Bundler's commands. Verify with report tests for an
      adoption, a review, a development gem and a gemspec, and each command with Bundler itself.
- [x] 8.7 Add Bundler's files and RubyGems.org's hosts to the placeholders. Verify with a test for each scenario of the
      `private-server-placeholders` delta through the real function.
- [x] 8.8 Update the product docs, the privacy page, the domain skill and the messages that list the supported
      languages. Verify with a search for each list that names PHP or Composer.

## 9. The fixtures and the release plan

- [x] 9.1 Write the `bike-rental` fixture with its predecessor, its labels and its unpaid candidate check for
      Performance, Security and Quality. Verify with the check, the fixture digest test and a start with real Rails.
- [x] 9.2 Write `tech-stack-ruby.json`. Verify with the offline fixture test that each action has its evidence and that
      the controls give none.
- [x] 9.3 Add the `ruby-release` plan and refuse RubyGems.org in every suite. Verify with tests for the order, the other
      plans' order, a stop at the limit and a resume.
- [x] 9.4 Add Ruby to the benchmark's scaled mode with one Gemfile for each copy. Verify with its tests that each copy
      keeps its symbols, its templates and its project.
- [x] 9.5 Update `evals/README.md` and the module map. Verify each command as written.

## 10. Integration checks

- [x] 10.1 Run the scaled benchmark for the Ruby tree and for every fixture repository together, for each kind, in two
      slots. Verify that each run meets each limit, and record the results in `apps/docs/telemetry-coverage.md`.
- [x] 10.2 Run the paid Ruby suites and then the remaining suites of the plan with
      `INSPECTION_EVAL_LIMIT_DOLLARS=60`. Verify that each suite holds its bar, or list each unrun suite with its
      estimate. The three Ruby suites passed for $5.61. The other 21 suites were not run again, because they send the
      models the same requests as on `main`. They would cost about $40.34.
- [x] 10.3 Run `bun run check` and the integration suites. Verify that both end without a failure.

## Workflow follow-up

- Run `/ship` up to the manual review. Evan reviews, commits, pushes and archives.
- After the deploy Evan runs a Performance and a Tech Stack inspection of a small public Rails repository.
