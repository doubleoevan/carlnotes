# Proposal

## Why

Java and Kotlin are read as lines today. An Inspection of a Spring or Android repository gets no symbol ranges, no
imports or calls between files, no syntax rules and no Tech Stack check. The docs list both languages as read-only.
This change gives both languages the full support that TypeScript, JavaScript, Go and Python have. The work runs in
two stages: the source reader, read planning and Quality first, then Tech Stack.

## What Changes

- **Selection policy.** Every kind leaves out `.gradle/`, `generated-sources/` and `generated-test-sources/` folders
  beside the `build/`, `target/` and `out/` folders it already leaves out. The per-kind test rules add
  `src/androidTest`, `src/testFixtures`, the other `src/*Test` source sets and the `*Test`, `*Tests`, `*TestCase`,
  `*IT` and `*ITCase` file names. Below `src/<set>/java` or `src/<set>/kotlin` a folder is a package, so a package
  named `build`, `out`, `target`, `test` or `demo` is read. Tech Stack admits `gradle/libs.versions.toml`,
  `gradle.lockfile` and `gradle.properties` as build files. `INSPECTABLE_FILE_RULES_VERSION` rises for all four kinds.
- **Source reader.** The crate parses `.java`, `.kt` and `.kts` as syntax. The map lists classes, interfaces, enums,
  records, objects, functions and methods with their line ranges. Names resolve in the compiler's order: local types,
  explicit imports, the file's own package, wildcard imports, then the language defaults. Imports resolve through the
  package-to-directory mapping, Maven modules and Gradle projects. The map holds same-package references that need no
  import. Kotlin import aliases and typealiases resolve to the declaration they name. Both languages get rules for
  every kind under today's check names. The rules version rises by one.
- **Read planning.** The read evidence records the languages a completed read parsed as syntax in one list. That list
  replaces the `hasPythonSyntax` flag. A Topic whose selection holds a `.java`, `.kt` or `.kts` file and whose
  baseline read it as lines gets one full read with reason `baseline`. `INSPECTION_MAP_VERSION` stays at 2, so every
  other Topic keeps its baseline. The map records a Java or Kotlin call only if the reader found the called
  declaration, so the read baseline stores what it stores today: calls through re-exports, which for these languages
  are calls through a Kotlin typealias.
- **Code Quality.** Java and Kotlin files get the structure checks. They get no reachability candidates, because the
  map cannot see how a framework loads a class. A Gradle build script is a manifest and gets no candidates.
- **Tech Stack.** A `maven` ecosystem joins npm, Go, PyPI and Cargo. Tech Stack reads `pom.xml`, `build.gradle`,
  `build.gradle.kts`, `gradle/libs.versions.toml` and `gradle.lockfile`. Maven's own order decides a version, through
  parents, properties and imported bills of materials (BOMs). A Gradle version is installed only if a lockfile
  confirms it and declared otherwise. One build can read 350 parents and BOMs, enough for Spring Boot's parent with
  Google Cloud's `libraries-bom`. Tech Stack reads versions, publish times and relocations from Maven Central and
  release notes from the artifact's GitHub repository. It reports features to adopt, packages to replace and package
  changes to review, each as a Fix Prompt. It never edits a dependency or tests a patch.
- **Call sites.** A use of a Java package binds to a dependency only through a reviewed table of package prefixes
  and the artifacts that publish them. A package outside the table gets no adoption finding.
- **Privacy.** For a private repository Tech Stack sends Maven Central no coordinate without proof that the artifact
  and version are public. The check runs on the final coordinate, immediately before each request. Tech Stack never
  sends a credential or a repository address that the build declares. No model reads a private repository address or a
  credential of a Maven or Gradle file, in any kind.
- **Secrets in code.** The secret search finds a password in the settings files of Java and Kotlin repositories and, in
  every language, in a call, after its quoted name, in a connection string and as a placeholder's default.
- **Outages.** The Maven registry client retries through `runWithRetries` and honors `Retry-After`. A registry that
  stays down lowers package coverage and the Inspection still ends with a report.
- **Frontend grade.** A Go, Python, Rust, Java or Kotlin file is frontend code only if it uses a library that draws a
  page or a screen, or holds a whole HTML page as text, with a script or in a folder such as `web`. A backend in these
  languages with no frontend code gets no grade for Frontend rendering and bundle. An Android layout file counts by
  itself.
- **TOML files.** A crate's `Cargo.toml` with 1,826 features parses, so Tech Stack finds the crate's release notes. The
  check that stops a file made to be slow refused it.
- **Evals.** The inspection findings eval gains one fixture repository, `order-fulfillment`, with a Java module and a
  Kotlin module, and a frozen JVM Tech Stack fixture. Both score apart from the release gate, which stays at 39 of 39
  planted issues and 97 of 97 graded labels. A limited paid evaluation starts with the Java and Kotlin suites.
- **Benchmark.** The scaled mode of `bun run benchmark:inspection-reader` reads Java and Kotlin at the current size
  limit of 345 MB in two worker slots. A missed limit is fixed in the reader. The size limit does not move.
- **Docs.** The Health Code Inspection page moves Java and Kotlin to full support and names the limits. The
  docs-site spec still says Python is read-only, and this change corrects it in the same delta.

Nothing in this change is breaking. No stored map is rewritten and no migration runs.

## Capabilities

### New Capabilities

None. Every requirement fits a capability the Go and Python stories already extended.

### Modified Capabilities

- `source-reader`: Java and Kotlin get full support, symbol ranges, name and import resolution, same-package
  references, calls, rules under existing check names, package uses and Maven and Gradle build rows. A read's result
  text may be twice its source, because short Java files return more text than they hold.
- `inspection-read-planning`: the read evidence lists its syntax languages, a line-based Java or Kotlin baseline takes
  the missing-baseline path once, and Kotlin typealiases count as re-exports.
- `inspection-upgrades`: Tech Stack reads Maven and Gradle declarations, checks Maven Central, protects private
  dependency names, joins call sites through a reviewed table and finishes its report through a registry outage.
- `repository-inspections`: the selection policy gains the JVM exclusions, the test rules and the source-root rule,
  each subject finds the Java and Kotlin files that hold its operations, a Go, Python, Rust, Java or Kotlin file is
  frontend code only if it draws a page or a screen, the private addresses and the credentials of Maven and Gradle files
  are masked, and the kind picker offers Tech Stack for a Java or Kotlin selection with a build file.
- `quality-inspections`: Java and Kotlin files get the structure checks and no reachability candidates. Agent readiness
  reads the Maven and Gradle build files beside a guide.
- `security-inspections`: the secret check finds a password or a key in the settings files of Java and Kotlin
  repositories, and in a call, an argument or a pair of any language.
- `eval-harness`: a Java and Kotlin fixture repository and a JVM Tech Stack fixture score apart from the release gate,
  and a limited evaluation starts with them.
- `inspection-source-metrics`: the scaled benchmark proves the current headroom for Java and Kotlin reads.
- `docs-site`: the language table lists Java and Kotlin, and Python, with full support.

## Impact

- **Crate.** `crates/source-reader/` gains two grammar features of `ast-grep-language` 0.51.4 (`tree-sitter-java`,
  `tree-sitter-kotlin`), the `quick-xml` crate for `pom.xml`, a `jvm_syntax` module, a resolver for Maven and Gradle
  builds, four manifest readers, rule files, goldens and a new rules digest. The Kotlin grammar's generated parser is
  a 33.7 MB C file, against 2.6 MB for Java's. The first task measures the build's time and memory, the binary's size
  and the grammars' parse error rate on real files before any rule is written.
- **Build.** CI's `source-reader` job builds and publishes the binary under a new tag. The Dockerfile is unchanged.
- **Contracts.** `packages/contracts/sourceReader.ts` adds two syntax languages, four manifest kinds and the next
  rules version. `packages/contracts/inspectionPackageChanges.ts` adds the `maven` ecosystem, the new exclusions, the
  source-root rule and two optional fields: one marks a declared version and one gives the line of the declaration that
  decides it.
- **Pipeline.** `packages/pipeline/inspections/` changes the file rules, the read evidence, the resolver manifest
  pattern, the Quality checks' file filter, the dependency readers and the package change finder. It adds a Maven
  registry client, a version order, two dependency readers, a table of Java packages and a loader.
  `packages/pipeline` declares `fast-xml-parser`, which the lockfile already installs for another package. The film
  renderer hashes that manifest, so `renderVideoScene.ts` lists the new hash as one that leaves the frames the same.
- **Child process requests.** `packages/server/childProcessRequest.ts` can send a request in parts, and the static
  check child of Security and Quality reads its long lists that way.
- **Api and clients.** The pipeline writes a Fix Prompt's Maven and Gradle steps, so
  `apps/api/inspection/assembleFixPrompt.ts` stays as it is. The shared package change component shows a declared
  version as declared, on the web and in the mobile app. The MCP tools name the build files and the version's label.
- **Network.** One new public host: `repo1.maven.org`. Requests have no credential and follow no redirect.
- **Evals, scripts and docs.** `evals/inspection-findings/`, `scripts/inspectionReaderBenchmark.ts`,
  `apps/docs/src/content/docs/topics/health-code-inspections.md`, `apps/docs/telemetry-coverage.md` and the AGENTS.md
  files of the touched workspaces.
- **The Rust change.** `add-rust-inspection-support` shipped first. This change is rebased onto it. It has the next
  version numbers and its own rules digest, and it keeps Rust's file and plan names, its registry client and its mask.
- **Not started here.** No real-repository Inspection starts in this change. Evan starts those after deploy.

## Decisions the owner settled

The owner reviewed the first draft. `review-notes.md` lists every review point and how the design settles it. The
four calls that were open:

1. **A package folder named like an excluded folder.** The exception ships now. Below a Java or Kotlin source root a
   folder is a package and the folder rules do not apply to it. Test source sets stay under the test rules.
2. **Private repositories.** The default stays: the only proof is a coordinate and version that Maven Central
   already returned in this worker process for a public repository. A private Java repository gets a coverage reason
   for most packages.
3. **Versions that a parent or a BOM sets.** The step stays, in Maven's own order, with a limit on the POMs of one
   build root and a stop as soon as every version is known. The limit was 150. The owner raised it to 250 in the second
   pass and to 350 at the rebase, so that Spring Boot's parent with Google Cloud's `libraries-bom` fits.
4. **Android libraries.** Google's Maven repository stays out. An `androidx.*` or `com.google.android.*` package
   gets no request and a reason that names Google's Maven repository.
