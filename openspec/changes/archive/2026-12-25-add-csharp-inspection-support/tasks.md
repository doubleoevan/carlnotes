# Tasks

Group 1 covers private servers and credentials in .NET files. Groups 2 to 8 build the reader, groups 9 to 11 the
selection, the read planning and Quality, and groups 12 to 14 Tech Stack. Groups 15 to 17 prove it. No task commits,
pushes or starts an Inspection of a real repository. Every test run and gate uses `REDIS_URL=redis://127.0.0.1:1`.

## 1. Private servers and credentials in .NET files

The placeholders for private package servers reached `main` with `add-php-inspection-support`, .NET files included.

- [x] 1.1 Record every model request of every eval suite with a stubbed model before any change. Verify a second
  recording of the same commit is the same byte for byte.
- [x] 1.2 Give every private address and host of a .NET file the shared placeholder. Verify one test for each kind of
  .NET file, with a private address, a network folder, a proxy setting and a C# namespace that stays as written.
- [x] 1.3 Mask a password and a key in a command, a property, an attribute and a variable of a .NET build file, for
  every kind. Verify tests keep a reference and a placeholder readable, keep the line count and read a hostile file of
  the largest admitted size in linear time.
- [x] 1.4 Mask the secrets of `.config`, `.props`, `.targets` and project files in the stored Performance snapshot.
  Verify a test with a connection string in each kind of file.

## 2. One link step for typed languages

- [x] 2.1 Record the result of the current reader for the 351 MB Java and Kotlin stream and for each fixture repository.
  Verify a second run gives the same bytes.
- [x] 2.2 Move the facts, the link index, the file scope, value typing, file links and the checks of Java and Kotlin to
  `typed_languages/`, and leave the readers and name rules of Java and Kotlin in `jvm_syntax/`. Verify the recorded results
  are the same byte for byte.

## 3. Grammar, symbols and the first measurement

- [x] 3.1 Add `tree-sitter-c-sharp` 0.25.0, `SyntaxLanguage::CSharp` and `to_parser_language`, and give
  `to_ast_grep_language` no language for C#. Verify a test parses C# 14 syntax with no error node and
  `tests/no_network.rs` passes.
- [x] 3.2 Extend `packages/contracts/sourceReader.ts`: `csharp`, the .NET manifest kinds, the `nuget` ecosystem, the
  optional `declarationPaths` and the next rules version. Verify the contract tests accept a sample of each and refuse
  an unknown kind.
- [x] 3.3 Write the C# walk with one cursor: symbols, map lines and facts in one pass. Verify goldens cover each symbol
  kind, both namespace forms, attributes, top-level statements, `#if`, `extension` blocks and a syntax error, and a test
  nests blocks thousands of levels deep.
- [x] 3.4 Measure the walk alone at 345 MB in two slots in the container. Verify parser, walk and stream take 39 seconds
  or less. If they don't, stop before group 4 and ask for a decision.
- [x] 3.5 Record build time, build memory and binary size before and after in `apps/docs/deployment.md`. Verify the
  build with its tests stays under the CI job's limit of 30 minutes and under 5 GiB.

## 4. Projects and names

- [x] 4.1 Read `.csproj`, `.props`, `.targets`, `.projitems`, `.sln`, `.slnx` and `packages.config` in the crate, each
  with a limit on size, depth and rows. Verify tests cover each form of the specs, hostile XML, entities and broken
  files, and every project file of the 19 public repositories is read.
- [x] 4.2 Resolve projects in `import_resolver/dotnet_projects.rs`: ownership, references with properties, linked files,
  shared projects and solutions. Verify a test for each scenario of the project requirement.
- [x] 4.3 Resolve names in the compiler's order through the table of declared names, with type parameters counted.
  Verify a test for each scenario, two usings with one name, `global::` and an extern alias.
- [x] 4.4 Give each project one list of usings from directives, items, `Directory.Build.props` and the SDK. Verify tests
  cover each SDK's list, a project that turns them off, and the references of the file that holds a directive.
- [x] 4.5 Treat the parts of a partial type as one type. Verify tests cover two parts, a part that a generator writes,
  65 parts and two projects with one name.

## 5. Split reads and markup files

- [x] 5.1 Write the declaration scanner. Verify a test compares it with the parser on every file of the 19 public
  repositories that parses with no error, and hostile strings and comments are read in linear time.
- [x] 5.2 Give Razor and XAML files their references with a small text scanner. Verify tests cover each scenario of the
  spec and a hostile page is read in linear time.
- [x] 5.3 Send the other C# files of the selection with `declarationPaths` when a batch is split, and accept a result
  that names only the batch's own files. Verify tests cover the three scenarios of the split read, a file that ends the
  reader, and a request without the field that is the same byte for byte as before.

## 6. Values and calls

- [x] 6.1 Type values from declarations, tasks, collections, type arguments and query syntax. Verify a test for each
  scenario of the receiver requirement and for `await`, `ConfigureAwait` and a deconstruction.
- [x] 6.2 Record calls: parts, base types, interfaces, extension methods, constructors and global aliases, at most 200
  for each file. Verify a test for each scenario of the requirements on calls and global aliases.

## 7. Performance rules

- [x] 7.1 Write `loopQuery` and the query side of `unboundedRead` for EF Core, EF6, Dapper, ADO.NET and the packages
  whose own classes run queries. Verify a positive and a clean test for each operation and for each way to clear a lead.
- [x] 7.2 Write lazy navigation reads. Verify tests cover proxies, `ILazyLoader`, EF6, `Include` and a project that
  turns nothing on.
- [x] 7.3 Write `blockingRequest` for blocked tasks and for new clients. Verify tests cover each request form, startup,
  an awaited task, a type of the repository with a `Result` property, a static client and a client factory.
- [x] 7.4 Write the fan-out side of `unboundedRead`. Verify tests cover each limit that clears it.
- [x] 7.5 Write `modelCall` and `workerQueue` for each library of the design. Verify a test for each library against its
  real type names, and for a method of the same name on a type of the repository.
- [x] 7.6 Mark a call in a loop whose method runs a query, with the resolver that PHP shares. Verify tests cover the
  cache, the closure, the interface with one of three and two of three implementing queries, and the loop forms.
- [x] 7.7 Read the candidates of the 19 public repositories by hand, at least 30 for each check. Verify the share of
  wrong leads is recorded and each cause is fixed or named in the design, and that the checks find each planted line of
  a set of crafted cases.

## 8. Security rules and the other places that read C# text

- [x] 8.1 Write the Security operations. Verify a positive and a constant test for each, that an API that turns an
  interpolated string into parameters stays clear, and that a list or a text that the code fills later is no constant.
- [x] 8.2 Extend `namedSettings.ts` for C#'s string forms and .NET's XML settings. Verify tests cover each form of the
  spec, the values that stay readable and a crafted file of 200 KB.
- [x] 8.3 Add C#'s forms to the subject patterns, the model and worker control paths, the declaration lines and the
  syntax words. Verify one ordinary file for each subject goes through `inspectionSubjectPaths`, and the crate's
  settings paths and the pipeline's stay equal.

## 9. Selection policy

- [x] 9.1 Add the build output, generated files, new endings and lock names to `inspectionFileRules.ts` and the
  capital-letter rule to `inspectionPathExclusion` as one function with a list for each language. Verify a test for each
  scenario and count the changed paths of the 19 public repositories against design decision 15.
- [x] 9.2 Mark test projects by name and by content, with a limited read of project files before the selection. Verify
  the two public test projects that no name shows are found, the estimate and the pin select the same paths, and a
  repository with 65 such projects still finishes.
- [x] 9.3 Offer Tech Stack for a `.csproj` and keep the files above a picked project. Verify tests for each scenario of
  the picker and the refusal text on web, mobile and MCP.
- [x] 9.4 Count Razor and XAML files as screens, a C# file by its libraries, and mail templates and error pages only
  beside other frontend code. Verify an API gets no frontend grade, with and without mail templates.
- [x] 9.5 Raise `INSPECTABLE_FILE_RULES_VERSION` for all four kinds. Verify every policy key changes and
  `INSPECTION_MAP_VERSION` is 2.

## 10. Read planning

- [x] 10.1 Add `csharp` to the later syntax languages. Verify tests cover the line-based baseline, the partial refresh,
  a Topic with no C#, and the first C# file of a TypeScript Topic.
- [x] 10.2 Test each scenario of the C# edges through the real reader and `toInspectionReadNeighbors`, the interface
  limit included. Verify a change to `GlobalUsings.cs` in a project of 200 files selects only the files that use it.
- [x] 10.3 Test a resumed pass with no pinned selection and one with a pinned selection. Verify the first plans a full
  read with reason `baseline` and continues, and the second publishes.

## 11. Quality

- [x] 11.1 Write `functionStructure` for C# and leave C# out of reachability, unused exports, cycles and declared
  dependencies. Verify a test for each scenario of the spec.
- [x] 11.2 Give generated files no Quality lead and migrations no structure and no duplication lead. Verify a test for
  each scenario, and that a migration keeps its Security checks.
- [x] 11.3 Read solution and project files for Agent readiness and the architecture read. Verify a test for each.

## 12. Tech Stack: packages and versions

- [x] 12.1 Read `packages.lock.json` and `global.json` with a limit on size and rows, and join project, central and
  inherited rows into packages with their deciding lines. Verify tests for each scenario of the declaration requirement.
- [x] 12.2 Add NuGet's version order and the installed-version rules to `packageVersions.ts`. Verify tests cover four
  numbers, prerelease order, ranges, floating versions, an outdated lockfile and one with two frameworks.
- [x] 12.3 Try the reader on every project file of the 19 public repositories. Verify each package with no version has a
  reason, and record the shares.

## 13. Tech Stack: uses

- [x] 13.1 Write the script that builds the package table from the metadata of the packages' assemblies, and commit the
  table. Verify the script runs no code of a package and gives the same table twice, the table names the version of each
  package, and AGENTS.md lists it under "Never read".
- [x] 13.2 Report uses with the package that ships the type or the extension method. Verify tests cover shared
  namespaces, a type of the repository and a package outside the table.
- [x] 13.3 Bind a use to the declared package. Verify tests cover a declared package, one of a referenced project, one
  that brings the type in, two that do, a type of the shared framework, a name in two packages and a declared package
  with no known version.

## 14. Tech Stack: NuGet

- [x] 14.1 Write the NuGet client on `readRegistryDocument`. Verify recorded answers cover inline and separate pages, an
  unlisted version, a deprecation, a 404, a 429 with `Retry-After`, an oversized page and a refused redirect.
- [x] 14.2 Read release notes with the tag rules and the optional read of a tag's commit. Verify tests cover a package
  tag, a repository with the package's name, a shared tag with the package's commit, one with another commit, a linked
  changelog and release notes in the package itself.
- [x] 14.3 Keep releases that support every target framework. Verify tests for `net8.0`, `net48`, `netstandard2.0` and a
  release that names none.
- [x] 14.4 Ask NuGet only about proven packages for a private repository. Verify a test counts zero requests for a
  private name, an alternate package and a dependency, and that no request holds a credential or an address of the
  build.
- [x] 14.5 Finish the report through an outage. Verify tests cover a recovery, one throttled package, three in a row and
  a NuGet-only selection, with one email and no second charge.
- [x] 14.6 Write the .NET Fix Prompt. Verify tests cover a central version, a second project with the package, a package
  that the release needs, a lockfile, pinned versions, a solution, a `packages.config` and an unknown framework.

## 15. Fixtures and evals

- [x] 15.1 Build `clinic-scheduling` with its paired revision, labels and expected results. Verify the unpaid static
  check passes for the three kinds and the older fixtures give the candidates they gave before.
- [x] 15.2 Build `tech-stack-dotnet.json` with frozen release evidence and refuse `api.nuget.org` and `www.nuget.org` in
  evals. Verify the production finder gives the three actions and nothing else.
- [x] 15.3 Add the `csharp-release` plan and its script. Verify the plan's order, its price from the spend record and a
  stopped run that reports each unrun suite.
- [x] 15.4 Run the plan at `INSPECTION_EVAL_LIMIT_DOLLARS=60`. Verify the results are committed as they came, and the
  hand-off names each unrun suite with its cost.

## 16. The scaled benchmark

- [x] 16.1 Teach the benchmark to split a C# module and to repeat it below its own project files. Verify each copy
  resolves its own types.
- [x] 16.2 Run each kind three times on `clinic-scheduling` and on every fixture repository, at 345 MB in two slots.
  Verify every limit holds, fix the reader if one doesn't, and record every run in `apps/docs/telemetry-coverage.md`.
- [x] 16.3 Write the measured seconds of each part of a C# read beside the plan of design decision 4. Verify the parts
  add up to the read.

## 17. Docs and the hand-off

- [x] 17.1 Move C# to full support in the inspection docs with its limits, and update telemetry coverage, the
  domain-model skill if a term is new, and each AGENTS.md. Verify `bun run build:docs` passes and every named function
  exists.
- [x] 17.2 Rebase on `main`, take the next version numbers and keep every language's entries. Verify the recorded
  requests show which suites changed, and run only those again.
- [x] 17.3 Run `bash scripts/preflight.sh`, the integration suites and the crate's tests. Verify all pass.
- [x] 17.4 List for the hand-off each default that was taken, and the callers through an interface as one follow-up for
  every language. Verify the ship report holds both.

## Workflow follow-up

- Verify the change with `openspec-verify-change`, then run steps 1 to 11 of the ship skill.
- Stop at step 12 for the manual review. Archive, commit and push only after it.
