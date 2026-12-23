# Review notes

Each point of the owner's review of the first draft, and where the planning files settle it. "D" is a decision in
design.md. "T" is a task in tasks.md. Spec names are the capability folders under `specs/`. The last column names the
code or the test that settles the point. A `.rs` test file is in `crates/source-reader/tests/jvm_files/`, a `.ts` file
with no folder is in `packages/pipeline/inspections/` and an eval file is in `evals/inspection-findings/`.

## A. Must fix

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| A1. 40 POMs per build root is too few | The limit was 150 POMs, then 250 in the second pass, and is 350 since the rebase. The read stops once every version is known. A recorded Spring Boot 3.5.0 test proves it. | D11, inspection-upgrades "Maven's own order decides a version", T10.4 | `mavenPomReader.ts`. `mavenPomVersions.test.ts`: "the Spring Boot parent decides versions that its BOM and its 44 imported BOMs manage", "the reads stop at the BOM that decides the last version". `mavenPomReader.test.ts`: "a build that needs more than 250 BOMs keeps the versions that it decided", "a later module keeps the versions of a BOM that its build read before the limit" |
| A2. Property overrides | Maven's order: inherit, interpolate, then import. A child's property wins over a parent's. An importer's properties do not reach an imported BOM. Own and inherited entries win over imports. Gradle's Spring plugin honors `ext` and `extra`. | D11, T10.4, T10.5 | `mavenPomModel.ts`. `mavenPomVersions.test.ts`: "a child's property changes the BOM that its parent imports", "an imported BOM ignores the importing project's properties", "a module's own entry wins over an import". `gradleVersions.test.ts`: "the Spring dependency management plugin manages versions with the build's own properties" |
| A3. "First that settles" against "two sources that disagree" | An override is not a disagreement. Precedence decides in Maven. A Gradle version with no lockfile is declared, never installed. A lockfile gives the runtime then the compile classpath entry. | D11, D16, inspection-upgrades "A Gradle version is installed only if a lockfile confirms it" | `gradleVersions.ts`, `gradleLockfile.ts`. `gradleVersions.test.ts`: "a lock confirms the installed version from the runtime and then the compile classpath". `mavenPackageChanges.test.ts`: "a Gradle version is declared unless the project's lock confirms it" |
| A4. The gate on the final coordinate | The gate runs after interpolation and immediately before each request, for a dependency, a parent, a BOM and a relocation. The `2.19.0-acme-1` case expects zero requests. | D14, T11.1 | `mavenCentralReader.ts`. `mavenPomVersions.test.ts`: "a private version inside a public BOM's coordinate never leaves" |
| A5. Rule 2, the unique group | Cut. The reviewed table alone binds a use. The Spring Framework and Spring Boot prefixes are in the table. A package outside it gets no adoption, and the design and the docs say so. | D15, D19, T11.2 | `javaPackageArtifacts.json`. `jvmCallSites.test.ts`: "a shared group, a starter and a package outside the table bind nothing" |
| A6. Wildcard imports | A bare name matches a listed framework type if its package is wildcard-imported and nothing closer declares it. Two wildcards that supply it leave it unresolved. The lookup order is stated. | D4, source-reader "Java and Kotlin names resolve in the compiler's order", T5.2 | `names.rs`: `reads_a_framework_type_behind_a_wildcard`, `prefers_a_declaration_of_the_package_to_a_wildcard`, `leaves_a_name_that_two_wildcards_supply`, `reads_a_name_of_the_language_defaults` |
| A7. The first file of the package folder | Cut. A missing type is recorded as unresolved with the reason "generated or missing type" and gets no edge. | D4, T5.3 | `imports.rs`: `records_a_generated_or_missing_type_as_unresolved` |
| A8. Calls that pass `isCallThroughReexports` | The map records a Java or Kotlin call only if the declaration was found directly, through a supertype or through a typealias. The benchmark measures the stored map's size. | D5, D18, source-reader "A Java or Kotlin call names a declaration that the reader found", T5.7, T7.5, T12.4 | `package_edges.rs`: `records_a_call_under_the_supertype_that_declares_it`, `records_no_call_that_no_selected_file_declares`. `jvmReadEdges.test.ts`: "a getter that no selected file declares links its caller to no file that exports the name". The size is in `apps/docs/telemetry-coverage.md` |
| A9. The common Kotlin shape | An untyped local takes the declared return type of a resolved method. The element type passes through the listed calls and stops at `map`. | D6, source-reader "A receiver takes its type from a declaration", T5.6 | `typing.rs`: `types_an_untyped_local_from_a_repository_method`, `keeps_the_element_type_through_the_listed_calls`, `ends_the_element_type_at_a_call_that_changes_it` |
| A10. Fixture name | `order-fulfillment`. | D17, T12.1 | `evals/inspection-findings/repositories/order-fulfillment/` |

## B. The Rust change

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Read evidence names | `syntaxLanguages`, `needsSyntaxBaseline`, the legacy read of `hasPythonSyntax`. This change adds the `.java`, `.kt` and `.kts` rows. The spec requirement has Rust's name and wording. | D8, D20, inspection-read-planning, T7.1 | `inspectionReadEvidence.ts`. `jvmReadBaseline.test.ts`: "the first read after Java and Kotlin support is full with reason baseline at the preview and at the read" |
| Versions | The rules version is 4 and each selection version is one above Rust's, with a new digest. | D7, D1, D20, T15.1 | `packages/contracts/sourceReader.ts`, `crates/source-reader/src/rules.rs`, `inspectableFiles.ts` |
| Fixture | Renamed, no clash with `parcel-tracker`. | D17 | `evals/inspection-findings/repositories/` |
| Eval runner | No rename. One more ordered plan, `jvm-release`, with Rust's runner behavior and the same files: `releasePlans.ts`, `releaseLimit.ts` and `releaseScores.ts`. All three plans are in one list. | D17, D20, eval-harness, T12.3 | `releasePlans.ts`, `releaseLimit.ts`, `releaseScores.ts` and their tests |
| Lines that move | `benches`, Rust test names, `impl` and `cargo` stay beside this change's additions. | D20 | `inspectionFileRules.ts`, `packages/contracts/inspectionPackageChanges.ts` |

## C. Resolver gaps

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Package-private and `internal` | Both exported. Only `private` is not. | D3, T5.1, T7.4 | `jvmReadEdges.test.ts`: "a changed class with no access modifier brings in the caller of its caller" |
| Kotlin top-level functions from Java | `OrderMappersKt` and `@file:JvmName` both resolve. | D4, T5.3 | `imports.rs`: `resolves_kotlin_top_level_functions_from_java` |
| Extension calls | Resolved if the extensions of that name at the first level sit in one file. | D5, T5.5 | `package_edges.rs`: `resolves_a_kotlin_extension_call_to_its_one_file` |
| A top-level function in another batch | Fixed edges in a split read. A test reads one snapshot whole and split. | D5, source-reader "A split read keeps the edges of a Java or Kotlin package", T5.8 | `split_reads.rs`: `references_the_kotlin_files_of_its_folder_outside_the_batch`, `resolves_a_class_of_its_package_by_path_outside_the_batch` |
| Transitive module dependencies | Maven compile scope and Gradle `api` are followed from module to module. | D4, T5.4 | `builds.rs`: `prefers_the_maven_module_that_the_build_reaches`, `follows_a_gradle_project_dependency_in_both_notations` |
| `${project.groupId}`, `${project.version}`, `${revision}` | Resolved before a dependency is compared with a module. | D4, T5.4 | `builds.rs`: `reads_a_module_coordinate_written_with_properties` |
| `[plugins]`, `alias(libs.plugins...)`, `SpringBootPlugin.BOM_COORDINATES` | All three are read. | D10, D11, T4.2, T4.3, T10.5 | `gradle_version_catalog.rs`, `plugins_block.rs`, `gradle_dependencies.rs` and their tests. `gradleVersions.test.ts`: "the Spring dependency management plugin manages versions with the build's own properties", "Gradle's own platform reads the published BOM and no property of the build" |
| `java.`, `jdk.`, `kotlin.` | The platform, no package use. | D4, T5.3 | `package_uses.rs`: `leaves_the_names_of_the_platform` |

## D. Static checks

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Lazy relations | `@ElementCollection`, the bean-name getter and Kotlin use-site targets. | D7, T6.1 | `database_checks.rs`: `finds_a_lazy_relation_on_a_lombok_entity`, `finds_a_lazy_relation_on_a_kotlin_property` |
| `loopQuery` clears | `JOIN FETCH`, `@EntityGraph`, `@BatchSize` and an id-only read. | D7, T6.1 | `database_checks.rs`: `clears_a_relation_that_the_query_already_fetched` |
| Database `unboundedRead` | `findAll(Sort)`, `findAll(Specification)` and a derived `findBy…` that returns a `List`. A `Flow`, `Flux` or `Stream` only if collected. | D7, T6.1 | `database_checks.rs`: `finds_a_read_with_no_bound`, `finds_a_streamed_read_only_if_the_code_collects_it` |
| `blockingRequest` clears | The six constructs. Kotlin's `Flow` by its full name. | D7, T6.2 | `concurrency_checks.rs`: `clears_a_blocking_call_moved_off_the_thread`, `finds_a_blocking_call_in_a_coroutine_function` |
| Concurrency `unboundedRead` | `limitedParallelism` clears nothing. `supplyAsync` with no executor is described as an unlimited queue. Cached and virtual-thread executors are candidates. Chunks clear only if each finishes first. | D7, T6.2 | `concurrency_checks.rs`: `finds_work_started_for_each_element_with_no_limit`, `clears_work_with_a_real_limit` |
| `rawQuery` | The seven additions. Constants count as literals. | D7, T6.4 | `security_checks.rs`: `finds_a_query_built_from_a_value`, `clears_a_query_built_from_constants`, `reads_a_constant_of_another_file` |
| `modelCall` | Anthropic, Bedrock runtime and both LangChain4j names. | D7, T6.3 | `bindings.rs`: `finds_a_call_of_each_model_client` |
| `fileStructure` at three declarations | No, for Java and Kotlin. | D9, quality-inspections, T8.1 | `jvmStructure.test.ts`: "a Java or Kotlin file over 400 lines is a Structure lead, and its number of declarations is not" |
| Build scripts | A manifest. The search for credentials is the one static check that reads its text. | D3, D9, T5.9 | `structure.rs`: `gives_a_gradle_build_script_an_entry_with_nothing_in_it`. `jvmStructure.test.ts`: "a Gradle build script gets no Structure or Cleanup lead" |
| Security gaps | Java deserialization and XML external entities are named as not covered, in the design and the docs. | Non-Goals, D19, T11.6 | `apps/docs/src/content/docs/topics/health-code-inspections.md` |

## E. Maven Central

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Relocation | From the newest POM. | D12, T11.3 | `mavenPackageEvidence.test.ts`: "the newest POM names the artifact that took over and not the installed one" |
| Source repository | From the POM or the nearest parent with one. | D12, T11.3 | `mavenSourceRepository.ts`. `mavenPackageEvidence.test.ts`: "a parent of the same release names the source repository and a parent of another release does not" |
| `.RELEASE`, `.Final`, `.GA` | Stable and equal to no qualifier. | D12, T10.2 | `mavenVersions.test.ts`: "pre-releases come before their release and numbers have their own order", "a version is unstable only if a qualifier says so" |
| The workspace's Java release | The six sources, in order. | D12, T11.3 | `project_properties.rs`: `reads_the_java_release_from_each_setting`. `mavenDependencies.ts` reads the three Maven properties |
| No module file | The Java requirement is unknown and the Fix Prompt says so. | D12, D16, T11.5 | `mavenPackageEvidence.test.ts`: "a response with no time and a release with no module file leave both facts unknown". `mavenUpgradeSteps.test.ts`: "the steps say which side of the Java requirement is unknown and nothing if both are known" |
| `Retry-After` | Honored if the wait fits in the 60 seconds that every registry read has. One limited package marks no outage, and three in a row do. | D12, T10.3 | `mavenRegistry.test.ts`: "the retry waits as long as Retry-After says". `mavenCentralReader.test.ts`: "a missing package and one limited package leave the registry open for the next package" |

## F. Risks

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Kotlin grammar gaps | The parse error rate on real files is measured before any rule. | D2, T1.4 | The table at the end of this file |
| Supertypes in another batch | Fewer candidates, with a test. The design names the one case that gives a different candidate. | D5, Risks, T5.8 | `split_reads.rs`: `yields_fewer_candidates_and_never_other_candidates` |
| A lone `build.gradle.kts` | It triggers the one full read. The goal, the spec and the docs state the exception. | Goals, D8, inspection-read-planning, T7.2 | `jvmReadBaseline.test.ts`: "a lone Gradle Kotlin build script takes the one full read" |

## G. The four decisions

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| G1. Excluded folders | The exception ships now, with the two tests the owner named. | D1, repository-inspections "Below a Java or Kotlin source root a folder is a package", T2.1 | `jvmSelection.test.ts`: "reads a package below a Java or Kotlin source root and keeps the other folder rules" |
| G2. Private repositories | The same-process proof alone. | D14 | `mavenCentralReader.test.ts`: "a private repository sends nothing for a coordinate with no proof", "a private repository's read proves nothing for the next one" |
| G3. Parents and BOMs | Kept, with A1 to A4. | D11 | `mavenDependencies.test.ts`: "a property decides a version, and the parent and a BOM are packages of the file that names them". `mavenPackageChanges.test.ts`: "a new major version of a parent is a review at its declaration and never an adoption" |
| G4. Google's Maven repository | Left out. The two groups get no request and a reason. | D14, inspection-upgrades "Libraries on Google's Maven repository are skipped with a reason", T11.1 | `mavenCentralReader.test.ts`: "Google's Maven libraries send nothing", "another Google group is looked up" |

## H. Naming and order

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Names carry their context | `mavenRegistry.ts`, `mavenVersions.ts`, `mavenPomVersions.ts`, `mavenDependencies.ts`, `gradleDependencies.ts`, `mavenPackageChanges.ts`, `javaPackageArtifacts.ts`, `jvmCandidates.ts`, `isJvmTest`, `isJvmBuildFile`, `needsSyntaxBaseline`. | design, tasks | The files themselves |
| Two stages | Groups 1 to 9, then groups 10 to 13. Group 9 is the unpaid gate between them. | tasks | `tasks.md` |

## The owner's second pass

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Crash recovery suite | The stub gave every call one model, and only a Fable model may decide a finding outside Security. It now gives each call its model. All 6 tests pass. | T14.1 | `apps/worker/workflows/inspectionChaosTestFixtures.ts`, `inspectionChaos.integration.test.ts` |
| A frontend grade for Go and Python backends | A file of these languages counts only if it uses a library that draws a page or a screen, or holds a whole HTML page as text. | D7, D20, repository-inspections "A Rust, Go, Python, Java or Kotlin file is frontend code only if it draws a page or a screen", T14.2, T15.2 | `inspectionScopes.test.ts`: "a Go or Python file joins the frontend files by the library that draws its page", "a server file that holds a whole page as text is a frontend file". `inspectionApplicableSubjects.test.ts`: "a backend with a folder named web or client gets no frontend grade" |
| The limit of 150 POMs | 250 in that pass and 350 since the rebase. A build asks for each POM once, and an Inspection asks once for one that cannot be read. | D11, inspection-upgrades "Maven's own order decides a version", T14.3, T15.5 | `mavenPomReader.test.ts`: "a build as large as Spring Boot with Google Cloud's libraries-bom decides the version of its last BOM", "two Inspections that read a build of the largest size at once ask for each POM once". `mavenDependencies.test.ts`: "every module of every build shares one request for a parent that is missing" |
| Names of one word | Each name that this change declares says what it holds when it is read alone. The lines that the Rust change shares keep its spelling, so that the rebase stays small. | T14.4 | `crates/source-reader/tests/golden/order-fulfillment.txt`, which the renames left as it was |

## The owner's points for the rebase

| Point | Settled | Where | Code or test |
| --- | --- | --- | --- |
| 1. The POM limit is 350 | The cache holds 768 releases, so two builds at the limit fit. The largest build that was measured needs 299. | D11, inspection-upgrades "Maven's own order decides a version", T15.5 | `mavenPomReader.test.ts`: "a build as large as Spring Boot with Google Cloud's libraries-bom decides the version of its last BOM", "a build that needs more than 350 BOMs keeps the versions that it decided", "two Inspections that read a build of the largest size at once ask for each POM once" |
| 2. The rebase | Rust's names won on every shared line. The Maven client uses Rust's registry client. | D20, T15.1 | The table in D20 |
| 3. One frontend rule | One early return covers Rust, Go, Python, Java and Kotlin. An Android layout file counts by itself. | D20, repository-inspections, T15.2 | `inspectionScopes.test.ts`: "an Android layout file is a frontend file with no other code that draws a screen". `rustInspectionScopes.test.ts`, unchanged |
| 4. Private addresses | Every address of a Maven or Gradle file outside the public hosts is masked for every kind, and so are the credentials of these files. | D1, repository-inspections "Maven and Gradle files reach a model with their private addresses masked", T15.3 | `redactInspectionModelFiles.test.ts`: "Maven and Gradle files reach a model with their private addresses masked" |
| 5. Passwords | A call, a quoted name with its value, an arrow, a pair and a placeholder's default count in every language. | D1, security-inspections "Secrets in code reads a password in a call, an argument or a pair", T15.4 | `namedSettings.test.ts` |
| 6. A real manifest | A file passes if it needs at most 5,000,000 comparisons in all. The files of one repository share a limit for what they need beyond their length, so many short files cannot hold the worker either. | D20, inspection-upgrades "A TOML file cannot hold the worker", T15.6 | `parseRepositoryToml.test.ts`: "a crate with thousands of features parses, although its table has many keys for its length" |
| 7. The reader's limits | Two slots read 345 MB of every fully supported language together inside every bar. The highest share of a limit is 0.478, for Tech Stack's memory. Two kinds missed a bar at first, and both fixes are in the reader and its check child | D18, inspection-source-metrics, T15.7 | `apps/docs/telemetry-coverage.md` |
| 8. The paid evals | No suite had to run again. All 27 suites of both plans send the same 3,474 model requests as the code of a paid run that passed. The total stays at $49.85 | D17, T15.8 | `evals/inspection-findings/` |

## Found beyond the review

| Gap | Settled | Where | Code or test |
| --- | --- | --- | --- |
| Release notes for many artifacts under one tag | The living rule withholds a claim from a shared bare tag. `toMavenReleaseNaming` counts a tag only with artifact evidence. | D13 | `mavenReleaseTags.ts`. `mavenPackageEvidence.test.ts`: "a tag shared by many artifacts gives no notes and costs one build file read" |
| No XML parser in any workspace | The crate reads the repository's `pom.xml` with `quick-xml`. The pipeline reads registry responses with `fast-xml-parser`, which the lockfile already installs. | D10, D12 | `maven_pom.rs`, `mavenRegistry.ts` |
| A Maven-only outage | The ungraded rule that covers a Python-only outage now covers a Maven-only one. | inspection-upgrades "Maven Central outages leave a report", T11.4 | `mavenPackageChanges.test.ts`: "an outage in a repository of Maven modules alone publishes no numeric score" |
| Credentials in build files | Rust's mask covers the Maven and Gradle files, their credentials included. | D1, repository-inspections, T2.4, T15.3 | `redactInspectionModelFiles.test.ts`: "masks the credentials of Maven settings and Gradle files, however short, and keeps a reference" |

## Defaults taken, for the hand-off

- **The source-root rule covers every folder rule but the generated names.** The owner named `build`, `target`,
  `out` and `test`. The same reasoning covers `demo`, `example`, `vendor` and `env`, and Spring Initializr's default
  package is `com.example.demo`.
- **A chain of parents and imports is at most 10 levels deep.** The review set the count of POMs and not the depth.
- **`gradle.properties` is an override source for the Spring plugin.** The plugin's documentation says so.
- **The Spring plugin's last imported BOM wins.** The plugin's documentation says so. Maven's first import wins.
- **Release naming is strict.** Spring Boot's starters get reviews and no adoptions.
- **The parse error bar is 2 files in 100.** The review asked for the measurement and set no bar.
- **The list of public hosts is short.** It holds the hosts of Maven's and Gradle's own tools. Another public
  repository, such as Spring's or JitPack's, is masked too.
- **The credentials of Maven settings, `gradle.properties` and build scripts are masked for every kind.** The owner
  asked for the addresses. Rust's change masks the credentials of a `.cargo` folder for every kind, and this follows it.
- **Test names are endings only.** `Test*` as a prefix is not a test name, because the request named `*Test`.

## Measured before the rules were written

Task 1.4 parsed every `.java`, `.kt` and `.kts` file below the main checkout's `node_modules`, build output left out,
on 2026-12-22. The corpus is the Android source of React Native, Expo and their community modules.

| Language | Files | Files with an error node | In 100 |
| --- | ---: | ---: | ---: |
| Java | 705 | 0 | 0.00 |
| Kotlin | 4,578 | 45 | 0.98 |

Both languages are inside the bar of 2 files in 100. The Kotlin grammar fails on five constructs. No rule reads any
of them, and a file with an error node is still mapped and checked from the rest of its tree.

| Kotlin construct | Files | Does a rule need it |
| --- | ---: | --- |
| An annotated function type, such as `content: @Composable () -> Unit`, as a parameter, property or typealias | 26 | No. Jetpack Compose code holds no operation that a rule lists. |
| An assignment to a property of a cast in parentheses, such as `(view as Target).behavior = value` | 7 | No. The statement is skipped. |
| A `when` branch whose condition starts with an expression in parentheses | 8 | No. A listed call inside that branch can be missed. |
| A class header with `private constructor` on the line below the class name | 2 | No. The class keeps its symbol through its body. |
| A class reference such as `Direction::class.java` in a default argument of a `@Composable` function | 2 | No. |
