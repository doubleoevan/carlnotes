# Tasks

Stage one is groups 1 to 9: the source reader, read planning and Quality. Stage two is groups 10 to 13: Tech Stack,
the evals and the hand-off. Stage two starts only after group 9 passes. No task commits, pushes or starts an
Inspection of a real repository.

## 1. Measure the grammars

- [x] 1.1 Record the baseline before any change: time and peak memory of a clean `cargo test --locked` and
      `cargo build --release --locked`, the release binary's size and the reader's resident memory on the existing
      TypeScript benchmark. Verify all four numbers are kept for the comparison of task 1.3.
- [x] 1.2 Enable `tree-sitter-java` and `tree-sitter-kotlin` on `ast-grep-language`, add `Java` and `Kotlin` to
      `SyntaxLanguage` and parse `.java`, `.kt` and `.kts`. Verify `cargo test --locked` passes and a test parses one
      file of each language with no error node.
- [x] 1.3 Repeat the four measurements. Verify the build stays under 20 minutes, scaled by the CI job's recent
      durations, and under 5 GiB peak memory. If a bar is missed, lower the Kotlin grammar package's optimization level
      and measure again. Record before and after in `apps/docs/deployment.md`.
- [x] 1.4 Measure the share of real Kotlin and Java files that parse with an error node, on the React Native and
      Expo module sources in the main checkout's `node_modules`. Verify each language is at or below 2 files in 100
      and list every failing construct with whether a rule needs it.

## 2. Selection policy

- [x] 2.1 Add the source-root helper to `packages/contracts/inspectionPackageChanges.ts` and call it from
      `inspectionPathExclusion`, `isExcludedByFolder` and `supportGroup`. Verify tests cover
      `adapter/out/persistence`, `port/out`, `com/acme/build`, `com/acme/target`, `com/example/demo`,
      `com/acme/vendor`, a `generated` package, a layout with no source root and the api's stored-finding filter.
- [x] 2.2 Add `.gradle`, `generated-sources` and `generated-test-sources` to the excluded folders and `isJvmTest` to
      the test rules. Verify tests cover each test source set, the five test name endings, `KIT`, `Contest`, `Latest`
      and a `test` package below `src/main/java`, for all four kinds.
- [x] 2.3 Add `isJvmBuildFile`, the settings files as project manifests and the Gradle metadata files. Extend
      `findRootManifestPaths`, `selectPackageMetadata` and `stackSelection`. Verify tests show Tech Stack offered for a
      Maven module and a Gradle project, refused for source with no build file, and a picked module keeping the
      build files of the folders above it.
- [x] 2.4 Extend the credential mask in `redactInspectionModelFiles` to the Maven and Gradle build files. Verify a
      test masks an address with a credential in each file kind and keeps the line count. Task 15.3 masks a plain
      private address too.
- [x] 2.5 Raise `INSPECTABLE_FILE_RULES_VERSION` for all four kinds and update the policy key tests. Verify
      `inspectionPolicyKey` changes for every kind and `INSPECTION_MAP_VERSION` is still 2.
- [x] 2.6 Update `packages/pipeline/inspections/AGENTS.md` and `packages/contracts/AGENTS.md` for the new rules and
      helpers. Verify each named function exists under that name.
- [x] 2.7 Find passwords and keys in the forms that Java and Kotlin repositories use, pass the path to every search of a
      whole file and raise the `secrets` scanner version. Verify tests cover each form, the values that stay readable,
      an accepted report, the Performance config mask, a film's still and crafted runs of 200 KB.

## 3. Contracts

- [x] 3.1 In `packages/contracts/sourceReader.ts` add `java` and `kotlin` to the syntax languages, the four manifest
      kinds `mavenPom`, `gradleBuild`, `gradleSettings` and `gradleVersionCatalog`, the five build files to
      `RESOLVER_MANIFEST_PATTERN` and the next `SOURCE_READER_RULES_VERSION`. Verify the contract tests parse one
      sample of each manifest kind and reject an unknown kind.

## 4. Source reader: build files

- [x] 4.1 Add `quick-xml`, pinned with default features off, and the `mavenPom` reader: coordinate, parent with
      `relativePath`, modules, properties, dependencies and managed dependencies with scope, type, raw version and
      line. Verify goldens cover comments, CDATA, an entity, hostile nesting and an import-scope entry, and
      `tests/no_network.rs` still passes.
- [x] 4.2 Add the `gradleBuild` reader for both DSLs with every literal form of design Decision 10. Verify a Groovy
      file and a Kotlin file with the same declarations give the same rows, and a computed coordinate is returned as
      unreadable with its line.
- [x] 4.3 Add the `gradleSettings` and `gradleVersionCatalog` readers. Verify goldens cover `include`, a literal
      `projectDir`, `[versions]`, `[libraries]` with `version.ref`, `[bundles]` and `[plugins]`.
- [x] 4.4 Return build rows and package uses for Tech Stack reads alone. Verify a Performance, a Security and a Quality
      read hold neither.

## 5. Source reader: symbols, names and references

- [x] 5.1 Add the `jvm_syntax` module with the symbol table of design Decision 3 and the export rule. Verify goldens
      for both languages cover each row of the table, ranges with leading comments and annotations, a companion
      member, a record, an enum, a package-private class, an `internal` class and a `private` function.
- [x] 5.2 Resolve bare names in the compiler's order, with the listed framework types behind a wildcard. Verify
      tests cover `jakarta.persistence.*` for `@Entity`, a closer declaration, two wildcards that supply one name, a
      wildcard of a selected package and a language default.
- [x] 5.3 Resolve imports by path and by declared package: nested and static imports, Kotlin declarations in a file
      of another name, `OrderMappersKt` and `@file:JvmName`, and a missing type recorded as unresolved with its
      reason. Verify a test for each, and that a platform name is no package use.
- [x] 5.4 Choose among duplicates by the build: Maven modules through compile scope, Gradle projects through direct
      and `api` dependencies, `main` against test source sets, and module coordinates written with
      `${project.groupId}`, `${project.version}` and `${revision}`. Verify the Maven and Gradle scenarios of the
      spec, and a test that `is_resolver_manifest` and `RESOLVER_MANIFEST_PATTERN` hold the same names.
- [x] 5.5 Add same-package references, Kotlin extension calls, import aliases and typealiases. Verify tests cover a
      class and a top-level function of the same package, a shadowed name, one and two files with an extension of
      one name, an alias and a typealias recorded under the alias file's path.
- [x] 5.6 Type receivers from declarations as design Decision 6 lists, with the element type kept through the
      listed calls. Verify the `findByStatus` and `findAll()` Kotlin cases, a Java stream chain, a chain that stops
      at `map` and a receiver with no declared type.
- [x] 5.7 Record a call only if the declaration was found directly, through a supertype or through a typealias.
      Verify a Lombok getter, a library method and a Kotlin property read from Java record no call, and a supertype
      call names the supertype's file with a reference to it.
- [x] 5.8 Add the fixed rules of a split read. Verify a test reads one snapshot whole and in two batches and shows a
      same-package Kotlin caller still referenced, a supertype in another batch giving no candidate, and no
      candidate in the split read that the whole read lacks.
- [x] 5.9 Give a Gradle build script a map entry with no symbols, imports or calls, and no candidate from a syntax rule.
  Verify a golden.

## 6. Source reader: rules

- [x] 6.1 Add the Performance rules for `loopQuery` and the database `unboundedRead`, with the lazy relation, bean
      name, use-site, fetched-relation, id-only and collected-stream notes. Verify goldens hold each candidate and
      each clear case of the spec in Java and in Kotlin.
- [x] 6.2 Add `blockingRequest` and the concurrency `unboundedRead`. Verify goldens cover every clear construct of
      the spec, `kotlinx.coroutines.flow.Flow` against `java.util.concurrent.Flow`, `limitedParallelism` clearing
      nothing, the common-pool observation and both chunk shapes.
- [x] 6.3 Add `modelCall` and `workerQueue`. Verify goldens cover each listed client and annotation and a look-alike
      of the same simple name from another package.
- [x] 6.4 Add the Security rules with compile-time constants read as literals. Verify goldens cover each operation
      of the spec with a changing operand, a literal operand and a constant operand, and that secret evidence stays
      redacted.
- [x] 6.5 Add `functionStructure` for both grammars and keep only the `release` text matches on a parsed file.
      Verify goldens for a long method, a deep function and the text rules.
- [x] 6.6 Join every rule file to `RULE_FILES`, raise `RULES_VERSION` and pin the new digest. Verify the digest test
      and a test that a Kotlin file nested thousands of levels deep ends with every other file mapped.
- [x] 6.7 Update `crates/source-reader/AGENTS.md` for the new modules, rule folders and build file readers. Verify
      each named path exists.
- [x] 6.8 Give each subject the Java and Kotlin files that hold its operations, and count both languages and
      `.properties` files among the files that limit a model call or run a worker. Verify tests cover an operation with
      no rule for each subject, the same text in TypeScript staying out, and equal patterns in the crate and the
      pipeline.
- [x] 6.9 Count a Java or Kotlin file as frontend code only if it names a library that draws a screen, and stop taking
      ordinary collection calls for model calls or cryptography. Verify tests cover a Spring service with a `web`
      package that gets no frontend grade, an Android app's screens and layouts, `messages.stream()` and `HashMap`.

## 7. Read planning

- [x] 7.1 Replace `hasPythonSyntax` with `syntaxLanguages` and `needsPythonBaseline` with `needsSyntaxBaseline`, with
      the legacy decode and the table rows for `.py`, `.java`, `.kt` and `.kts`. Verify every caller uses the new
      function and tests cover evidence with the list, with the Python marker alone and with neither.
- [x] 7.2 Test the first read after Java and Kotlin support with an older baseline: full with reason `baseline` at
      preview and execution, a partial refresh that keeps the earlier baseline, a Topic with no selected Java or
      Kotlin that keeps its baseline, a lone `build.gradle.kts` and a Kotlin file added after a complete read.
      Verify all five pass.
- [x] 7.3 Test the resume rules: an unpinned pass re-plans a full read with reason `baseline` and continues, and a
      pinned pass finishes, records the baseline gap and publishes. Verify both pass with no charge taken twice.
- [x] 7.4 Test incremental reads over Java and Kotlin edges: a changed class brings in its same-package and
      importing callers, a package-private class brings in the caller of its caller, a changed supertype, a
      typealias, an import alias, a deleted class and a test caller left out of Performance. Verify each scenario of
      the spec.
- [x] 7.5 Test the stored read baseline: direct and same-package calls are not stored, a typealias call is stored
      once, and a `getId()` call on a Lombok entity links to no file. Verify the three cases.

## 8. Quality

- [x] 8.1 Keep `.java`, `.kt` and `.kts` files in `toQualityStaticChecksInput` and leave out Gradle build scripts.
      Switch the three-declarations rule off for them and branch `addSourceFacts` on JVM paths before the script
      branch. Verify tests cover each row of the table in design Decision 9 and a Kotlin `require(...)` beside
      TypeScript exports.
- [x] 8.2 Give Agent readiness and the architecture read the Maven and Gradle build files. Verify tests read a guide
      beside each build layout and find a Gradle build's text in the architecture prompt.

## 9. Stage one gate

- [x] 9.1 Run the crate's `cargo fmt --check`, clippy, tests and release build, the comment group check on every
      changed `.ts` and `.rs` file, `tsc -b` and `bun test` for the contracts, pipeline and api tests this stage
      touched. Verify every command passes before group 10 starts.

## 10. Tech Stack: versions and the registry

- [x] 10.1 Add `maven` to `packageEcosystems` with its manifest names, page link and registry names, and the
      optional `isDeclaredPackageVersion` field. Verify the contract tests and `bun scripts/check-contract-freeze.ts`
      pass.
- [x] 10.2 Add `mavenVersions.ts` and the per-ecosystem order table in `packageVersions.ts`. Verify tests order
      `.RELEASE`, `.Final`, `.GA`, milestones, release candidates, snapshots and a flavor qualifier, and that every
      call site that branched on `pypi` reads the table.
- [x] 10.3 Declare `fast-xml-parser` in `packages/pipeline` at the lockfile's version and add `mavenRegistry.ts`:
      the three paths, the coordinate patterns, no redirects, the body limit, retries through `runWithRetries`, the
      `Retry-After` wait, the 404 outcome and the missing `Last-Modified` outcome. Verify tests against recorded
      Maven Central responses and a test that a coordinate with a separator or `${` builds no URL.
- [x] 10.4 Add `mavenPomVersions.ts`: inherit, interpolate, then import, with the limits of design Decision 11.
      Verify the spec's scenarios, a recorded `spring-boot-dependencies` 3.5.0 chain that settles its versions
      inside the limit and stops early, and a chain that reaches a limit.
- [x] 10.5 Add `mavenDependencies.ts` and `gradleDependencies.ts`, with the lockfile, `gradle.properties`, the
      catalog, the Spring dependency management rules and Gradle's own platform. Verify tests cover every scenario
      of the two version requirements, installed against declared, and each coverage gap with its file and line.

## 11. Tech Stack: evidence, privacy and the report

- [x] 11.1 Add the private-repository gate on the final coordinate and the skip for Google's Maven repository.
      Verify a private repository sends zero requests for a coordinate with no proof, zero for
      `2.19.0-acme-1` inside the Jackson BOM's coordinate, none for `androidx.` and `com.google.android.` groups,
      and that no request has a credential or a declared repository address.
- [x] 11.2 Add `javaPackageArtifacts.ts` and bind call sites through it alone. Verify tests for a bound use, a
      shared group prefix, a starter, a package outside the table and two declared artifacts of one entry.
- [x] 11.3 Add the Maven evidence reader and `toMavenReleaseNaming`: publish times, the relocation from the newest
      POM, the source repository through parents, the Java requirement from the module file and the workspace's
      Java release. Verify recorded tests for `mysql-connector-java`, Guava's parent, a POM tag, an artifact tag, a
      shared bare tag and a release with no module file.
- [x] 11.4 Add `mavenPackageChanges.ts`, dispatch it from `findPackageChangeFindings` and extend the ungraded rule.
      Verify a test where Maven Central stays down still ends with a report of the npm change, one outage reason and
      no request after the first exhausted one, and a Maven-only outage that publishes with no numeric score.
- [ ] 11.5 Add the Maven and Gradle wording to `verifyPackageChanges.ts`, show that `assembleFixPrompt.ts` keeps it,
      and show a declared version as declared in `InspectionPackageChangeInfo` and in the MCP tool's text. Verify tests
      for the declaration line in each of its four forms, the three stated limits and the wrapper commands, and compare
      the web and mobile renderings of a declared version. Everything but the check on a device is done. That check
      waits for access to a simulator.
- [x] 11.6 Move Java and Kotlin to full support on the Health Code Inspection docs page, correct the Python row and
      add the limits. Update `apps/docs/telemetry-coverage.md` and the pipeline's AGENTS.md. Verify
      `bun run build:docs` passes and the page states each of the nine limits.

## 12. Evals and the benchmark

- [x] 12.1 Add the `order-fulfillment` fixture repository with its paired revision and `jvmCandidates.ts`. Verify
      the unpaid static check finds every planted candidate and no control, for Performance, Security and Quality,
      the `adapter/out/persistence` file included.
- [x] 12.2 Add `tech-stack-jvm.json` with its digest in `TECH_STACK_FIXTURES`. Verify the fixture loads with no
      network and a changed file is refused.
- [x] 12.3 Add the `jvm-release` plan to `releasePlans.ts` with the runner behavior of design Decision 17. Verify
      unit tests for the order, the recent-price estimate, the stop before a suite that does not fit and the
      never-passing stopped run, and that `--suite jvm-release --plan` prints each suite with its estimate.
- [x] 12.4 Add Java and Kotlin to the scaled mode of `scripts/inspectionReaderBenchmark.ts`. Verify two slots each
      read at least 345,000,000 prepared bytes inside the time and memory bars, and the stored read baseline's size
      and stored calls are recorded. Fix the reader if a bar is missed.
- [x] 12.5 Update `evals/README.md`, the root `README.md` and the root `AGENTS.md` for the fixture, the candidates
      check and the plan. Verify each named file and command exists.
- [x] 12.6 Run the paid evaluation under `INSPECTION_EVAL_LIMIT_DOLLARS=60`: the Java and Kotlin suites first, then
      the remaining suites of the plan. Verify the result files hold every completed suite. If the limit stops the
      run, record each unrun suite with its estimate and report the gate as not met.

## 13. Hand-off

- [x] 13.1 Run `bun run check`. Verify it passes.
- [x] 13.2 Fetch and rebase on `main`. If the Rust change has landed, apply the rebase column of design Decision 20:
      the next version numbers, the digest pinned again, the table rows, Rust's runner names, its address mask with
      Maven's public hosts and the spec delta blocks restated from the living spec. Verify `bun run check` passes
      again and `openspec validate add-java-kotlin-inspection-support` passes.
- [x] 13.3 Check every point of `review-notes.md` against the code and the tests. Verify each line names the file or
      the test that settles it.

## 14. The owner's second pass

- [x] 14.1 Give each call of the crash recovery suite's stub the model that may decide it, in test code alone. Verify
      all 6 tests of `inspectionChaos.integration.test.ts` pass.
- [x] 14.2 Count a Go or Python file as frontend code only if it uses a library that draws a page or a screen. Count a
      Go, Python, Java or Kotlin file too if its text holds a whole HTML page with a script, or one in a folder such as
      `web`. Verify a test for each language, a test that a backend and an HTML email get no frontend grade, that
      `inventory-service` has no frontend file and `freight-gateway` keeps its two templates, and that TypeScript and
      JavaScript files count as before.
- [x] 14.3 Raise the limit of one build to 250 POMs, hold two such builds in the cache and ask once in an Inspection
      for a POM that cannot be read. Verify a build of 242 POMs decides its last version, two builds at the limit send
      one request for each POM, two builds share the one request for a missing parent, and the design states the extra
      time.
- [x] 14.4 Give each name of one word that this change declares its context. Verify the old and the new source reader
      return the same results and every test passes.
- [x] 14.5 Run the two `inventory-service` suites again under the same spend record and show that every other suite
      gives a model the same input. Verify both suites pass and the total stays under $60.

## 15. After the Rust change shipped

- [x] 15.1 Rebase as design Decision 20 plans, and follow the notes that the Rust change left for this one. Verify
      `bun run check`, the database suites and the crash recovery suite pass again.
- [x] 15.2 Merge both frontend rules into one early return and count an Android layout file by itself. Verify every test
      case of both changes and one app with layout files alone.
- [x] 15.3 Mask private Maven and Gradle repository addresses with Rust's `maskDependencyAddresses`, with Maven's public
      hosts. Verify a test with a plain private address in each file for every kind.
- [x] 15.4 Check password calls in other languages, such as `set_password("...")`, against Rust's credential finder.
      Verify a test for each form that is found, and fix what is still missed.
- [x] 15.5 Raise the limit of one build to 350 POMs and the cache to 768. Verify a build as large as Spring Boot with
      Google Cloud's `libraries-bom` decides its last version, two builds at the limit send one request for each POM,
      and the design states the time and the memory.
- [x] 15.6 Let `parseRepositoryToml` parse a file that needs at most 5,000,000 comparisons, and give the files of one
      repository one limit for what they need beyond their length. Verify a manifest with 1,826 features parses, a
      lockfile that is made to be slow does not, and 200 short slow files are not all parsed.
- [x] 15.7 Measure two slots with every fully supported language together at 345 MB. Verify every bar of design Decision
      18 for each kind, and fix a miss in the reader.
- [x] 15.8 Compare what each paid suite gives a model with the code that passed it, and run again only a suite whose
      input changed. Verify the total stays under $60.

## Workflow follow-up

- Follow `.agents/skills/ship/SKILL.md`. The owner approved steps 13 and 14, the archive and one commit on this branch,
  on 2026-12-23 if every check is green.
- Structure audit fixes are approved in advance, except deleting files. List those for the owner.
- Never push.
- Evan starts the real-repository Inspections after deploy.
