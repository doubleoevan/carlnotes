# Proposal

## Why

C# files are read as lines today. An Inspection of an ASP.NET Core repository gets no symbol ranges, no imports or calls
between files, no syntax rules and no Tech Stack check. The docs list C# as read-only. This change gives C# the full
support that TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin and PHP have.

## What Changes

- **Selection policy.** Every kind leaves out `bin/` and `obj/` output, `*.Designer.cs`, `*.g.cs`, `*.g.i.cs`,
  `*.generated.cs` and Entity Framework model snapshots. A folder with a test name is a test project under each kind's
  test rule, and so is the folder of a `.csproj` with a test SDK. A folder such as `Coverage` or `Vendor` in a `.cs`
  path is a namespace and is read. Razor and XAML files are read as text and reference the code behind them.
  `INSPECTABLE_FILE_RULES_VERSION` rises for all four kinds.
- **Source reader.** The crate parses `.cs` as syntax. The map lists classes, records, structs, interfaces, enums,
  delegates, methods and properties with their line ranges. Names resolve in the compiler's order through namespaces,
  usings, global and implicit usings, aliases and project references. Every part of a partial type is one type. C# gets
  rules for every kind under today's check names. The rules version rises by one.
- **One shared link step.** The code that joins Java and Kotlin files by their declared types becomes a shared module.
  Java, Kotlin and C# each keep a reader of their own.
- **Read planning.** A Topic whose selection holds a `.cs` file and whose baseline read it as lines gets one full read
  with reason `baseline`. `INSPECTION_MAP_VERSION` stays at 2, so every other Topic keeps its baseline. A `global using`
  acts as a re-export: a change to it or to a type behind it brings in the files that use that type. The read baseline
  stores what it stores today.
- **Code Quality.** C# files get the structure checks. They get no reachability candidates, because attributes, the
  service container, reflection and markup load code that no file names. Generated files and Entity Framework migrations
  get no structure or duplication lead.
- **Tech Stack.** A `nuget` ecosystem joins npm, Go, PyPI, Cargo, Maven and Composer. Tech Stack reads `.csproj` files,
  `Directory.Packages.props`, `Directory.Build.props`, `packages.lock.json` and `packages.config`, looks up versions and
  deprecations on NuGet, and takes release evidence from the package's repository. It reports features to adopt,
  packages to replace and package changes to review, each as a Fix Prompt.
- **Call sites.** A use binds to a package only if a table made from the packages' own assemblies says that the package
  ships the type or the extension method.
- **Privacy.** For a private repository Tech Stack sends NuGet no package name without proof that the package is public.
  It never sends a credential or a private feed's address. A model reads the keys and passwords in the commands and the
  properties of a .NET build file masked.
- **Outages.** The NuGet client retries through `runWithRetries` and honors `Retry-After`. A registry that stays down
  lowers package coverage, and the Inspection still ends with a report.
- **Evals.** The inspection findings eval gains one ASP.NET Core fixture repository, `clinic-scheduling`, and a frozen
  .NET Tech Stack fixture. Both score apart from the release gate, which stays at 39 of 39 planted issues and 97 of 97
  graded labels. A limited paid evaluation starts with the C# suites.
- **Benchmark.** The scaled mode of `bun run benchmark:inspection-reader` reads C# at the current size limit of 345 MB
  in two worker slots. A missed limit is fixed in the reader. The size limit does not move.
- **Docs.** The Health Code Inspection page moves C# to full support and names its limits.

Nothing in this change is breaking. No stored map or finding is rewritten, and there is no migration.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-reader`: C# gets full support, symbol ranges, name and project resolution, partial types, calls, rules under
  existing check names, package uses and project file rows.
- `inspection-read-planning`: the list of syntax languages gains C#, a line-based C# baseline takes the missing-baseline
  path once, and incremental reads follow C# edges in both maps.
- `inspection-upgrades`: Tech Stack reads NuGet declarations, checks NuGet, protects private package names, joins call
  sites through the packages' own types and finishes its report through a registry outage.
- `repository-inspections`: the selection policy gains the .NET exclusions, the test project rule and the namespace
  folder rule, each subject finds the C# files that hold its operations, a C# file is frontend code only if it draws a
  page or a screen, Tech Stack accepts C# with a project file, and the credentials of a project file are masked.
- `quality-inspections`: C# files get the structure checks and no reachability candidates. Agent readiness reads the
  project files beside a guide.
- `security-inspections`: Secrets in code reads the settings files and the string forms of .NET repositories.
- `eval-harness`: a C# fixture repository and a .NET Tech Stack fixture score apart from the release gate, and a limited
  evaluation starts with them.
- `inspection-source-metrics`: the scaled benchmark proves the current headroom for C# reads.
- `docs-site`: the language table lists C# with full support and names its limits.

## Impact

- **Crate.** `crates/source-reader/` gains `tree-sitter-c-sharp` 0.25.0, a `csharp_syntax` module, a resolver for .NET
  projects, readers for project files, rule files, a table of package types and a new rules digest. `jvm_syntax` gives
  its shared link code to a `typed_languages` module.
- **Build.** CI's `source-reader` job builds and publishes the binary under a new tag. The Dockerfile is unchanged.
- **Database.** Unchanged.
- **Contracts.** `packages/contracts/sourceReader.ts` adds one syntax language, the .NET manifest kinds, one optional
  request field for a split read and the next rules version. `inspectionPackageChanges.ts` adds the `nuget` ecosystem,
  the exclusions and the namespace folder rule. `contracts/0.1.0.json`, the frozen contract of the mobile app that no
  store has yet, is written again for the new ecosystem.
- **Pipeline.** `packages/pipeline/inspections/` changes the file rules, the read evidence, the resolver manifest
  pattern, the model's view of package files, the dependency readers and the package change finder. It adds a NuGet
  registry client, a version order, a reader of the project rows and a loader.
- **Api and clients.** The shared package change component and the MCP tools name NuGet and the project file.
- **Network.** One new public host: `api.nuget.org`. Requests have no credential and follow no redirect.
- **Evals, scripts and docs.** `evals/inspection-findings/`, `scripts/inspectionReaderBenchmark.ts`,
  `apps/docs/src/content/docs/topics/health-code-inspections.md`, `apps/docs/telemetry-coverage.md` and the AGENTS.md
  files of the touched workspaces.
- **Not started here.** No real-repository Inspection starts in this change. Evan starts those after deploy.
