# Design

## Context

See proposal.md for why. This document settles how. The owner reviewed the first draft and settled its four open
calls. `review-notes.md` lists each review point and where this design settles it.

What the code does today, read at commit `0a2e869c`:

- `crates/source-reader/src/language.rs` names `.java` files `java` and `.kt` and `.kts` files `kotlin`. It reads
  both as lines. A file read as lines gets text-rule candidates and no symbols, imports or calls.
- The crate pins `ast-grep-language` 0.51.4 and tree-sitter 0.27.3. `ast-grep-language` ships optional
  `tree-sitter-java` and `tree-sitter-kotlin` features. `Cargo.lock` holds neither.
- Every read parses every selected file in one batch. `readAvailableSource.ts` splits a batch in halves only after
  the reader fails on it. A split read is rare and its batches see each other's paths and not each other's text.
- `inspectionPolicyKey(kind)` joins the scope version, the kind's file rules version, the reader's rules version and
  the scanner versions. A changed key admits newly eligible paths as edits and rejects an old confirmation. It forces
  no full read. `INSPECTION_MAP_VERSION` alone does that, for every Topic.
- The read evidence holds `hasPythonSyntax`. `needsPythonBaseline` counts a baseline without it as missing if the
  snapshot holds a `.py` path.
- `isCallThroughReexports` accepts any call whose named file lacks the called name while some file exports that
  name. `toStoredInspectionMap` stores those calls in the read baseline and the caller index walks them.
- `inspectionPathExclusion` in `packages/contracts/inspectionPackageChanges.ts` leaves out a path by folder name at
  any depth: `build`, `out`, `target`, `vendor`, `env`, `example`, `demo`, `sample`, `specs`, `fixtures` and more.
  The pipeline selects files with it and the api filters stored findings with it.
- Tech Stack reads npm, Go and PyPI. Each ecosystem has a dependency reader, a registry client behind
  `fetchRegistryResponse`, an evidence reader and a loader. The loader applies the private-repository gate and the
  outage rule. Registry responses are parsed in the pipeline. No workspace declares an XML parser.
- `createUpstreamEvidenceReader` counts a bare version tag for a package only if the upstream root manifest names
  that one package.
- The frozen api contract `contracts/0.1.0.json` holds the package change without its `ecosystem` field. A new
  optional field passes the freeze check the same way.

Constraints that shape every decision:

- CI's `source-reader` job builds and publishes the binary. The Dockerfile gains no build step.
- `INSPECTION_MAP_VERSION` stays at 2.
- An Inspection never fails fast. A gap lowers coverage and has a reason.
- A private repository's dependency names stay inside the system without independent proof that they are public.
- Paid evals share one spend record limited by `INSPECTION_EVAL_LIMIT_DOLLARS=60`.
- No real-repository Inspection starts in this change.
- The Rust change `add-rust-inspection-support` shipped first. Decision 20 lists what this change took from it at the
  rebase.

## Goals / Non-Goals

**Goals:**

- One `jvm_syntax` module serves both languages wherever they behave the same.
- Every JVM candidate comes from a type that the reader resolved, never from a name that looks right.
- A Topic with no Java or Kotlin file sees no change at its next read. A `.kts` build script counts as a Kotlin
  file, so a Topic whose only Kotlin file is `build.gradle.kts` still gets the one full read.
- A JVM Tech Stack finding cites the declaration that decides the version and says whether the build installs or only
  declares it.

**Non-Goals:**

- Type inference. Decision 6 names the steps the reader takes past declared types.
- Callers that reach a changed class only through an interface it implements. TypeScript has the same limit today.
- Quality's reachability checks for JVM files: `noStaticCallers`, `unusedExport`, import cycles and
  `declaredDependency`. Decision 9 gives the reason.
- Two Security checks: Java deserialization of untrusted data and XML external entities. Both need data flow that
  the reader does not follow. The docs name them as gaps.
- Registries other than Maven Central: Google's Maven repository, the Gradle Plugin Portal, JitPack and private
  hosts.
- Gradle plugins, except the Spring Boot mapping in Decision 11. Constants from `buildSrc` or an included build.
  Maven profiles. Gradle rich versions, resolution strategies and dynamic versions with no lockfile.
- An adoption finding for a package outside the reviewed table in Decision 15.
- Scala and Groovy source. Both stay read as lines.
- Editing a dependency or testing a patch. Tech Stack does neither for any ecosystem.

## Decisions

### 1. The selection policy gains the JVM folders, the test names and one source-root rule

`inspectionFileRules.ts` and the shared `inspectionPathExclusion` pattern change together.

| Rule | Today | Added |
| --- | --- | --- |
| Folders left out for every kind | `build`, `out`, `target` and six more | `.gradle`, `generated-sources`, `generated-test-sources` |
| Test folders | `test`, `tests`, `__tests__` | `androidTest`, `testFixtures`, any folder directly below `src` whose name ends in `Test` |
| Test file names | `.test.`, `.spec.`, the Python names | a `.java` or `.kt` base name that ends in `Test`, `Tests`, `TestCase`, `IT` or `ITCase` |
| Project manifests every kind selects | `pom.xml`, `build.gradle`, `build.gradle.kts` and others | `settings.gradle`, `settings.gradle.kts` |
| Tech Stack build files | the npm, Go and Python files | `gradle/libs.versions.toml`, `gradle.lockfile`, `gradle.properties` |

`IT` counts only after a lowercase letter or a digit, so `OrderIT` is a test and `KIT` is not. Quality and Security
read tests today and keep reading them. Performance and Tech Stack skip them. A new `isJvmTest` sits beside
`isPythonTest`.

**The source-root rule.** Below `src/<set>/java/` or `src/<set>/kotlin/` a folder is a package and not a category.
Folder rules read the path through the source root and stop there. `adapter/out/persistence`, `port/out`,
`com/acme/build`, `com/acme/target` and `com/example/demo` are all read. The folders that hold no written source still
count there: `generated`, `__generated__`, `generated-sources`, `generated-test-sources` and `.gradle`. File name rules
apply everywhere.

The `<set>` folder decides tests. `src/test/java`, `src/androidTest/kotlin`, `src/integrationTest/java` and
`src/testFixtures/java` are test source sets and follow the test rules. A package named `test` below `src/main/java`
is not a test folder.

The owner asked for the exception for `build`, `target`, `out` and `test`. This design applies it to every folder
rule but those five names. The same reasoning covers them all, and Spring Initializr's default package,
`com.example.demo`, matches the `examples` rule today.

One helper in `packages/contracts/inspectionPackageChanges.ts` shortens a path to its source root and file name
before the folder patterns run. `inspectionPathExclusion`, `isExcludedByFolder` and `supportGroup` all call it, so
the pipeline's selection, its reading order and the api's stored-finding filter agree. A layout with no source root,
such as `src/com/acme`, keeps today's folder rules.

A new `isJvmBuildFile` sits beside `isPythonPackageFile` in `packageManifestPaths.ts`. It admits the Tech Stack
build files, `gradle.lockfile` among them, which the lockfile rule leaves out for the other kinds. A picked module
keeps the build files of every folder above it, because a Maven parent and a Gradle root build govern it. Tech Stack
reads those files as it reads a root `package.json` and a lockfile today: `findRootManifestPaths` and
`selectPackageMetadata` add them to the pinned dependency metadata, outside the source snapshot and inside its size
limits. `stackSelection` offers Tech Stack for Java or Kotlin source below a readable `pom.xml`, `build.gradle` or
`build.gradle.kts`.

**Addresses and credentials in build files.** `redactInspectionModelFiles` masks the text that a model reads, for every
kind. It hides every address of a Maven or Gradle file outside the public hosts, with Rust's `maskDependencyAddresses`.

- **The files.** `pom.xml`, every Gradle script, `gradle.properties`, a version catalog of any name, the properties file
  that says where a wrapper downloads its build tool, and an XML file with a `<settings` element, which is a Maven
  settings file under any name.
- **The public hosts.** Maven Central, Google's Maven repository, the Gradle plugin portal, the two download hosts of
  the wrappers, and the hosts of Maven's schema addresses. Another public repository, such as Spring's or JitPack's, is
  masked too, because a list of every public repository would never be complete.
- **GitHub.** A `github.com` repository address stays for a public repository alone.
- **Forms.** An address with a user name, a query or a fragment is always masked. A properties file can escape a colon
  and continue a line, so `https\://deploy\:s3cret@nexus.acme.example` is masked too. A masked address keeps its lines.
- **Credentials.** The password and token elements of Maven settings, the credentials of `gradle.properties` and the
  secret-shaped values of a build script are masked for every kind, as Rust's change does for a `.cargo` folder. A
  reference such as `${env.NEXUS_PASSWORD}` stays readable.

An address in Java or Kotlin source stays as it is. A finding can be about that line.

**Passwords and keys in settings.** The secret search reads `name = "value"` in code and `NAME=value` on a line of its
own, and the Rust change added the declaration forms of each language. Repositories write their secrets in other forms
too. `namedSettings.ts` lists every form:

| File | Form |
| --- | --- |
| `.properties`, `.yml`, `.yaml` | a name of words joined by dots and dashes, as in `spring.datasource.password=…` and `client-secret: …` |
| `.xml` | `<db.password>…</db.password>`, and a property whose `name` or `key` says password |
| every file | the last argument of a call that sets the credential, as in `setPassword("…")`, `set_password("…")` and `apiKey("…")` |
| every file | the password of a call that logs a user in, as in `SetBasicAuth("app", "…")` and `DriverManager.getConnection(url, "app", "…")` |
| every file | the value after its quoted name, an arrow or a space, as in `put("password", "…")`, `"password" => "…"` and Groovy's `password '…'` |
| every file | a pair inside a longer text, as in `jdbc:postgresql://db/app?password=…`, and a placeholder's default, as in `${DB_PASSWORD:-…}` |

The first draft read calls in `.java`, `.kt` and `.kts` files alone, so `set_password("…")` in a Python file was missed.
The forms were checked on 80 shapes in the languages that Carl reads, and each one is found. On the public packages
below `node_modules` they report 12 more values and 3 fewer, and that search takes 7.2 seconds against 6.2.

The last word of the name decides, as it does today. The value needs a digit, because a properties file also holds
translated texts such as `login.password=Passwort`. An encrypted value such as `ENC(…)`, a `${…}` reference and a
placeholder stay readable, and so does the name of another property in a Gradle script, as in
`password = nexusPassword`. A call named after another action, such as `resetPassword("user-1234")`, takes another text.
A password with no digit in one of these forms is a known gap. So is an unquoted one that holds a comma, a semicolon, a
number sign or a parenthesis, as in a `.env` file today, and the second pair of a call with several, as in
`Map.of("user", "app", "password", "…")`.

One search serves the Security leads, the masks of Security and Performance, the check that a reported line holds a
credential and a film's still. Each caller that searches a whole file passes its path. The `secrets` scanner version
rises by one.

`INSPECTABLE_FILE_RULES_VERSION` becomes `{ performance: 8, security: 8, quality: 8, upgrades: 11 }`, one above the Rust
change's numbers for each kind.

### 2. Measure the grammars before writing a rule

The crate enables `tree-sitter-java` and `tree-sitter-kotlin` on `ast-grep-language`. Java's generated parser is a
2.6 MB C file. Kotlin's is 33.7 MB, 13 times larger, and no grammar in the crate today comes close.

The first task measures five numbers before any rule exists:

1. Time of `cargo test --locked` and `cargo build --release --locked`, before and after, from a clean build
   directory. CI's `source-reader` job has a 30-minute limit. The bar is 20 minutes.
2. Peak memory of the build. The bar is 5 GiB, which leaves 2 GiB on the smallest hosted runner.
3. Size of the release binary before and after.
4. Resident memory of the reader on the existing TypeScript benchmark, before and after.
5. The share of real Kotlin and Java files that parse with an error node. The corpus is the Kotlin and Java source
   that React Native and the Expo modules ship in the main checkout's `node_modules`. The bar is 2 files in 100 for
   each language.

CI cannot run before a push. The task measures locally, reads the job's recent durations from GitHub and scales
them by the local ratio. The hand-off says that the first push is the proof for numbers 1 and 2.

If the build misses bar 1 or 2, lower the optimization level of the Kotlin grammar package alone with a
`[profile.release.package]` entry. Then cache the crate's build directory in the job. The Dockerfile's fallback
compile runs only if the image pull fails. The task records its time and memory in the deployment guide.

If Kotlin misses bar 5, the task lists the constructs that fail. A construct the rules need blocks the rule work
until the grammar changes. The fallback is the `tree-sitter-kotlin-ng` grammar through tree-sitter alone. A construct
no rule reads is recorded as a limit. A file with an error node is still mapped and checked, so a gap costs the
declarations inside the failed region and nothing else.

### 3. One `jvm_syntax` module lists symbols for both languages

`SyntaxLanguage` gains `Java` and `Kotlin`. The contract's `syntaxLanguages` gains `java` and `kotlin`. A `.kts` file
is Kotlin.

| Declaration | Kind | Container |
| --- | --- | --- |
| Java class, record | `class` | enclosing type, if any |
| Java interface, annotation type | `interface` | enclosing type, if any |
| Java enum, Kotlin enum class | `enum` | enclosing type, if any |
| Java method, constructor, compact constructor | `method` | its type |
| Kotlin class, object, companion object | `class` | enclosing type, if any |
| Kotlin interface | `interface` | enclosing type, if any |
| Kotlin top-level function, extension functions included | `function` | none |
| Kotlin member function, secondary constructor | `method` | its type |
| Kotlin typealias | `type` | none |
| Kotlin top-level property | `variable` | none |

A range runs from the first leading comment or annotation line through the closing line, as
`repository_map/leading_lines.rs` does for decorators.

A Java or Kotlin symbol is exported unless it is `private`. Java's package-private types and Kotlin's `internal`
both count as exported, because another file of the package or the module can use them. The map reads the second
edge of callers only for a file with an exported symbol, so a package-private class counted as unexported would lose
those callers. A member of a private type is unexported. A member of a companion object names the enclosing class as
its container, because callers write `Parcel.parse()`.

Alternative considered: an `object` symbol kind. Rejected. Three pipeline files branch on a symbol's kind and none
knows `object`. As a `class`, an object gets what a class gets in each of them.

A file with a syntax error is still mapped and checked, as a TypeScript file is today. The walk uses `SyntaxWalk`
with no recursion, so a deeply nested file cannot exhaust the stack.

A Gradle build script, `*.gradle.kts`, is a manifest. Decision 10 reads its rows. It gets a map entry with no
symbols, imports or calls, as `package.json` does. One static check reads it, `secretShapedValue`, because Security
searches the text of every file for credentials. The Kotlin grammar never parses it, because the grammar's scanner stops
the whole process at 512 string templates that are open inside each other. A process that stops at a build script would
cost the repository all of its import resolution.

### 4. A name resolves in the compiler's order

The resolver settles a bare name in this order and stops at the first match.

1. **Local and nested types.** A declaration of the file itself.
2. **Explicit import.** A single-type import, a static import of one member, or a Kotlin import of one name.
3. **Same package.** A file of the file's own package that declares the name.
4. **Wildcard import.** A package or type imported with `*`. An import that a file repeats counts once.
5. **Language defaults.** `java.lang` for both languages and Kotlin's default imports.

An imported or qualified name of selected code resolves to a file in two steps.

- **Path.** The longest prefix of the name that maps to a selected file. `com.acme.orders.OrderService` matches a
  selected path that ends in `com/acme/orders/OrderService.java` or `.kt`. A nested or static import drops trailing
  segments until a file matches. `ImportResolver` holds every selected path, so this step works in any batch.
- **Declared package.** After every file of the batch is read, an index maps each declared package to its files and
  each file to its top-level names. It settles what a path cannot: a Kotlin top-level function or property, a class
  in a file of another name, and a Kotlin file whose folder omits the root package.

**Wildcards.** A wildcard adds no edge by itself. A bare name that steps 1 to 3 leave open resolves through a
wildcard in one of two ways. If the wildcard names a selected package, the name resolves to the file of that package
that declares it. If the wildcard names a package of a listed framework type, such as `jakarta.persistence.*` for
`Entity`, the name is that framework type. If two wildcards of the file both supply the name, the name stays
unresolved. Without this step `import jakarta.persistence.*` hides `@Entity` from every rule.

**A missing type.** Java imports a type and Go imports a package, so Go's edge to the first file of the folder does
not fit here. An import of a selected package whose type no selected file declares is recorded in `unresolved` as
the imported name followed by ` (generated or missing type)`. MapStruct, QueryDSL and protobuf classes are the usual
cause. The file gets no edge to an unrelated file. Decision 5 covers a split read, where the declaring file can sit
in another batch.

**An inherited member type.** A class can name a type that its superclass declares, as `Entry` for `Base.Entry`. That
name stays unresolved, because names resolve before supertypes do. The `extends` clause already references the file.

**Kotlin from Java.** Java reaches a Kotlin file's top-level functions through a class. `@file:JvmName` names it, or
else the compiler names it after the file: `OrderMappersKt` for `OrderMappers.kt` and `Platform_jvmKt` for
`Platform.jvm.kt`. The index holds that name for each Kotlin file with a top-level function or property. A use of
that class is a reference to the file. If several files of one package share a `@file:JvmName`, the use references
each of them.

**Outside the selection.** Any other imported name is a package use. It feeds Decision 15 and is never
`unresolved`. A name that starts with `java.`, `jdk.` or `kotlin.` is the platform and is no package use.

Two selected files can declare one package and name: two build modules, or the `main` and `test` source sets of one.
A workspace is the nearest ancestor folder that holds `pom.xml`, `build.gradle` or `build.gradle.kts`. The choice
among duplicates follows the build:

1. The file's own workspace. A `main` file never resolves into a test source set.
2. A workspace that the file's workspace depends on, directly or through others. Maven follows compile-scope
   dependencies from module to module. Gradle follows a direct `project(":path")` or `projects.path` dependency of
   any configuration, then `api` dependencies from there on.
3. If more than one candidate remains, the file references each candidate, up to eight, and records no call. Eight
   is the existing limit for files that export one name at one level of re-exports.

A Maven module's coordinate comes from its own `pom.xml` and the parents that `relativePath` reaches. The reader
resolves `${project.groupId}`, `${project.version}`, `${project.parent.groupId}`, `${project.parent.version}` and a
property such as `${revision}` before it compares a dependency with a module. A Gradle project path maps to its
folder unless the settings file assigns `projectDir` a literal.

`pom.xml`, `settings.gradle`, `settings.gradle.kts`, `build.gradle` and `build.gradle.kts` join
`is_resolver_manifest` in the crate and `RESOLVER_MANIFEST_PATTERN` in `sourceReader.ts`. Both lists must hold the
same names, and a test compares them.

**Limits.** A hostile repository can make one lookup search every file, so each lookup has a limit that no real
repository comes near:

| What | Limit |
| --- | --- |
| Distinct wildcard imports of a file | 64 |
| Parts of a full name | 64 |
| Declarations of one full name, members of one name | 256 each |
| Files of one folder or of one file name | 2,000 |
| Folders of one package | 256 |
| Workspaces that one workspace can see | 512 |
| Dependencies of all Maven modules and Gradle projects | 500,000 |
| One Maven coordinate text | 256 bytes and 64 resolved names |

A lookup past its limit leaves the name unresolved and never guesses.

Alternative considered: resolve by path alone. Rejected. Kotlin does not tie a file's folder or name to its package,
and Kotlin top-level functions have no file of their own name.

### 5. Same-package references, calls and re-exports

A use of a name that the file's own package declares in another file is a reference to that file, with no import.
Java resolves type names, static receivers and constructor calls this way. Kotlin also resolves an unqualified call
of a top-level function and a read of a top-level property. A name that the file declares, or that a local scope
shadows, never resolves outside the file.

**Extension calls.** A Kotlin call `order.toDto()` whose receiver type declares no `toDto` resolves to an extension
function. The reader looks at explicit imports, then the file's own package, then wildcard-imported selected
packages, and stops at the first level that has an extension of that name. If those extensions all sit in one file,
the call resolves to that file. Otherwise the file references each candidate file, up to eight, and records no call.

**Calls.** The map records a call only if the reader found the declaration of the called name:

- **Directly.** The resolved file declares it: a method of the receiver's declared type (Decision 6), a constructor,
  a static member, a Kotlin top-level function or an extension function.
- **Through a supertype.** The receiver type's file does not declare the name and a supertype of that type, declared
  in a selected file of the batch, does. The call names the supertype's file, and the calling file gains a reference
  to that file. The walk follows at most eight supertypes.
- **Through a typealias.** See below.

Any other call is not recorded. A method inherited from a library class, a Lombok getter and a Kotlin property read
from Java as `getStatus()` have no declaration in the selection. Recorded under the receiver's file they would pass
`isCallThroughReexports`, enter the read baseline and link the caller to any imported file that exports a common
name such as `getId`. The import or same-package reference still connects the two files, so planning loses nothing.
The existing limit of 200 calls per file applies.

**Routes.** The map lists the line of each Spring, Jakarta REST and Micronaut route annotation and of each bare call
of a Ktor routing function. Both count through their import. In a file that imports Ktor's `delete`, a call such as
`orderStore.delete(id)` is no route. The map's line patterns have their own form for both languages, as they do for Go.
A route's path starts with a slash, so `headers.get("Accept")` is no route. `placeOrder.execute(order)` is no query.

**Re-exports.**

- **Java has none.**
- **A Kotlin typealias is a re-export.** Another file can import the alias. A use through it is recorded under the
  aliased declaration's name with the path of the file that declares the alias. A call through a TypeScript barrel
  is recorded the same way today, so the read baseline stores it and the caller index follows it.
- **A Kotlin import alias is settled inside its file.** The request counts it as a re-export. An import alias is
  visible only in the file that declares it, so no other file can call through it. The reader follows the alias to
  the declaration and records the reference and the call under the declaration's own name and file.

The read baseline stores what it stores today: each call whose named file does not declare the called name and
whose name some file exports, once per file, as a name and a path. With the rule above only typealias calls of JVM
files qualify. The benchmark task measures the stored map's size (Decision 18).

**A split read.** If the reader fails on the whole selection, the pipeline reads it in batches. A batch holds the
text of its own files and the paths of all the others. A type in a file of its own name still resolves by path. A
Kotlin name does not follow a path, so three fixed rules apply:

- A Java or Kotlin file references every selected Kotlin file of its own folder that its batch does not hold, at
  most 200 in path order. A changed top-level function therefore still brings in its same-package callers.
- An import of a selected package whose name the batch cannot find references the selected Kotlin files of that
  package's folder outside the batch, at most eight in path order. It is recorded as missing only if no such file
  exists.
- A receiver whose declared type sits in a file outside the batch has no supertypes. A rule that needs a supertype
  gives no candidate from that receiver, and no call is recorded through it. The file's other candidates do not
  change.

A split read can therefore give fewer candidates than a whole read of the same commit. The next whole read restores
them. It gives a different candidate in one case alone. A package declares its own type under a framework type's name,
in a file of another name outside the batch, and the file in the batch imports the framework's package with a
wildcard. The batch cannot see the declaration, so the name reads as the framework type. The candidate is a lead, and
the model still checks it against the code.

Alternative considered: keep a package's files in one batch. Rejected. The split exists to isolate one file that the
reader cannot read, so a folder that holds that file must split in the end.

### 6. A receiver resolves by its declared type

Rules and calls both ask what a receiver is. The reader settles it from declarations in the same file:

- a field or property with a type, a constructor or primary-constructor parameter, a function parameter, a local
  with a type, a Java enhanced-`for` variable and a `catch` or resource variable;
- a Java `var` or an untyped Kotlin `val` or `var` whose initializer is a constructor call;
- a Java `var` or an untyped Kotlin `val` or `var` whose initializer is a call of a resolved method. The local takes
  the method's declared return type. `val orders = orderRepository.findByStatus(status)` is a `List<Order>`, because
  `OrderRepository` declares it so;
- a loop variable or a lambda parameter, Kotlin's implicit `it` included, over a receiver with one type argument,
  such as `List<Order>`.

The type's simple name then resolves through Decision 4 to a framework type or to a selected file. A project type
takes the framework types that its declaration extends or implements, read from the batch's index. `OrderRepository`
is a repository because its declaration extends `JpaRepository`, and for no other reason.

A method that a listed framework type declares has a listed result. `findAll()` on a `JpaRepository<Order, Long>`
gives elements of the repository's first type argument. Without this step `orderRepository.findAll()` gives no type
to the loop that reads it.

The element type passes through the calls that keep it: `stream`, `filter`, `sorted`, `distinct` and `limit` in
Java, and `filter`, `sortedBy`, `take` and `asSequence` in Kotlin. It stops at `map` and at any call outside the
list.

Any other receiver has no type and yields no candidate and no call.

Alternative considered: match receiver names such as `*Repository`. Rejected. A name is not evidence, and the same
standard governs the Tech Stack join in Decision 15.

### 7. Rules are lists that both languages read

Java and Kotlin call the same libraries by the same qualified names. One list per kind under `rules/<kind>/jvm/`
names the types, methods and annotations. `rules/<kind>/kotlin/` adds the coroutine operations. Each language keeps
its own `functionStructure.yml`, because the node kinds differ. The classification is Rust in `jvm_syntax`, as
Python's is in `python_syntax`. Every file joins `RULE_FILES`. `RULES_VERSION` and `SOURCE_READER_RULES_VERSION`
rise to 4, one above the Rust change's number, and the pinned digest changes.

Performance:

| Check | A candidate | Stays clear |
| --- | --- | --- |
| `loopQuery` | Inside a loop or a per-element lambda: a call on a Spring Data repository, `EntityManager`, Hibernate `Session` or `JdbcTemplate`, or a read of a lazy relation of an `@Entity` type | the same call before the loop, a batch finder such as `findAllById`, an eager relation, a plain data class, a relation the query already fetched, a read of the related entity's id alone |
| `unboundedRead` (database) | On a repository: `findAll()`, `findAll(Sort)`, `findAll(Specification)`, or a derived `findBy…` that returns a `List`, with no `Pageable` or `Limit` argument and no `Top` or `First` in its name. On a query: `getResultList()` or `list()` with no `setMaxResults` | a `Pageable` or `Limit` argument, `Top` or `First`, `setMaxResults`, a single-result read, a `Flow`, `Flux` or `Stream` result that the code does not collect |
| `blockingRequest` | Inside a function that returns `Mono`, `Flux` or `kotlinx.coroutines.flow.Flow`, a `suspend` function or a coroutine builder: `block()`, `Thread.sleep`, `RestTemplate`, JDBC, a blocking repository, a file read, `runBlocking` | the call inside `withContext` with `Dispatchers.IO` or an injected dispatcher, `launch(Dispatchers.IO)`, `async(Dispatchers.IO)`, a flow with `flowOn`, `runInterruptible`, `Mono.fromCallable` subscribed on `boundedElastic`; `delay`, a reactive or coroutine repository, `WebClient` |
| `unboundedRead` (concurrency) | Per element of a collection that is not a literal: `CompletableFuture.supplyAsync` or `runAsync` with no executor or with a cached or virtual-thread executor; a task on `newCachedThreadPool`, `newVirtualThreadPerTaskExecutor` or `Thread.ofVirtual`; Kotlin `async` or `launch` | a `Semaphore` around the work, a fixed pool passed as the executor, chunks where each chunk finishes before the next starts, a literal collection |
| `modelCall` | Spring AI `ChatClient` chains that end in `call()` or `stream()`, `ChatModel.call`, `EmbeddingModel.embed`; LangChain4j `ChatLanguageModel`, `ChatModel`, their streaming forms, `EmbeddingModel` and `AiServices` bindings; the OpenAI Java SDK's `chat().completions().create`, `responses().create` and `embeddings().create`; the Anthropic Java SDK's `messages().create`; the Bedrock runtime client's `converse` and `invokeModel` with their streaming forms | a method of the same name on any other type |
| `workerQueue` | `@Scheduled`, `@KafkaListener`, `@RabbitListener`, `@SqsListener`, `@JmsListener`; Temporal `WorkerFactory.newWorker` and the worker's `register` calls. The observation holds a literal queue or topic. | an annotation of the same simple name from another package |

Notes on the table:

- **A lazy relation** is a member with `@OneToMany`, `@ManyToMany` or `@ElementCollection` and no
  `fetch = FetchType.EAGER`, or with `@ManyToOne` or `@OneToOne` and `fetch = FetchType.LAZY`. The annotation sits on
  a field, a getter or a Kotlin property, with or without a use-site such as `@field:` or `@get:`. Java reads the
  relation through a getter that matches the field by bean name, so `getItems()` reads `items` on a Lombok entity
  that declares no getter. Kotlin reads the property.
- **A relation the query already fetched.** The loop's elements come from a repository method with `@EntityGraph`
  or with a `@Query` whose text holds `JOIN FETCH`, or the relation has `@BatchSize`. The reader compares no names, so
  a query that fetches one relation clears every relation of its rows.
- **Collecting a stream.** A `findAll()` that returns `Flow`, `Flux` or `Stream` reads row by row. It is a candidate
  only if the same chain, or the local that holds it, ends in `collectList`, `collect`, `toList` or `toSet`.
- **`java.util.concurrent.Flow` is not a coroutine type.** The rule matches Kotlin's `Flow` by its full name.
- **No executor.** `supplyAsync` with no executor shares the common pool, which limits threads and not the queue.
  The observation says that the calls queue without limit. A cached or virtual-thread executor has no limit at all.
- **`limitedParallelism` is not a limit** for suspending work, because a suspended call frees its slot. It clears
  nothing.
- **Chunks.** `chunked`, `windowed` or `Lists.partition` clears the candidate only if `awaitAll`, `joinAll` or
  `join` sits inside the per-chunk loop or lambda.

**The files each subject reads.** A rule only points at a place. A subject reads the files that hold its operations,
and it finds an operation with no rule by name. `jvmOperationPatternsBySubject` in `inspectionScopes.ts` adds the names
that only Java and Kotlin libraries use, such as `EntityManager`, `ChatClient`, `@Async`, `launch`, `@PreDestroy`,
`hostnameVerifier` and `@CrossOrigin`. It applies to `.java`, `.kt` and `.kts` files, so no other language reads more.
Configuration also reads `AndroidManifest.xml`.

**The files of Frontend rendering and bundle.** This subject works the other way round. Its path rule takes a folder
named `web`, `client` or `view`, and its operations include the words `document`, `window` and `lazy`. In Go, Python,
Java and Kotlin both usually match server code, such as a handler in `web/` or a SQLAlchemy model with
`relationship(lazy="select")`. A file of these languages therefore counts only if it uses a library that draws a page
or a screen:

| Language | Libraries |
| --- | --- |
| Java, Kotlin | Android's views, Compose, `kotlinx.html`, Kotlin's browser API, JavaFX, Swing, Vaadin |
| Go | `syscall/js`, `templ`, gomponents, go-app, Fyne, Gio |
| Python | Streamlit, Dash, Gradio, NiceGUI, Flet, Reflex, Shiny, FastHTML, `htpy`, `dominate`, PyScript, Qt, Tkinter, Kivy, wxPython |

An `.html` template counts by its own ending, so no template engine is in the table. A page can also be text inside the
code, such as a status page that a Go file gives to `html/template`. Such a file counts if its text holds
`<!doctype html` or `<html`, and the page has a script or the file lies in a folder such as `web`. An HTML email holds
the same markup and usually has neither. A file that writes only a fragment, such as one list, does not count.

Android layout files count by their folder. TypeScript and JavaScript files count as before. A backend with no frontend
code now skips the subject and gets no grade for it, as the living spec asks.

Go and Python joined this rule in the owner's second pass. Of the nine fixture repositories only `inventory-service`
changes: four of its Python files leave the subject. The rule needs no version of its own, because this change already
gives every kind a new policy key.

Two shared patterns no longer take ordinary collection code, which Java writes everywhere. `messages.stream()` with no
argument is no model call, and `HashMap`, `HashSet` and `hashCode` are no cryptography.

Two subjects read the files that limit a model call or run a worker, by path. A Java or Kotlin file such as
`RetryConfig.java` now matches those paths as a TypeScript, Python or Go file does, and a `.properties` file counts as
settings beside JSON, YAML and TOML. The crate and the pipeline each hold these patterns, and a test compares them. The
pipeline's check for a worker registration line reads the same annotations and calls as the `workerQueue` rule.

Security flags an operation only if an operand can change. A call whose operands are all literals stays clear. A
compile-time constant counts as a literal: a Java `static final` field or a Kotlin `const val` with a literal value.

| Check | A candidate |
| --- | --- |
| `shellCommand` | `Runtime.exec`, `ProcessBuilder` |
| `rawQuery` | SQL built by concatenation, a format call or a Kotlin string template and passed to `createQuery`, `createNativeQuery`, `JdbcTemplate`, `NamedParameterJdbcTemplate`, `JdbcClient.sql`, `Statement.execute`, `executeQuery`, `executeUpdate`, `Connection.prepareStatement`, `prepareCall`, or Android's `rawQuery` and `execSQL` |
| `rawHtml` | a servlet response writer or a kotlinx.html `unsafe` block |
| `fileSystemPath` | `File`, `Paths.get`, `Path.of`, `Files` calls, file streams |
| `requestUrl` | `URL`, `URI.create`, `RestTemplate`, `WebClient`, `HttpClient` and OkHttp request builders |
| `dynamicCode` | `ScriptEngine.eval`, `GroovyShell.evaluate`, `Class.forName`, a Spring expression parsed from a value |

Quality gets `functionStructure` for both grammars at the existing limits of 80 lines and 4 levels.

A parsed Java or Kotlin file keeps only its `release` text matches, as a parsed Python file does. Every other text
rule gives way to the syntax rule of the same check.

Alternative considered: one copy of each list per language. Rejected. Two copies of the same library names drift.

### 8. The read evidence lists its syntax languages

`InspectionReadEvidence.syntaxLanguages` replaces `hasPythonSyntax`. It is the one record of what a completed read
parsed as syntax. The names and rules are the ones the Rust change uses.

- **Write.** A pass that finishes under the current policy key records the contract's `syntaxLanguages`. A pass that
  started under an older key records the four languages every version 2 map has: `typescript`, `tsx`, `javascript`
  and `go`. That is today's rule in list form.
- **Decode.** Older evidence with `hasPythonSyntax: true` reads as those four plus `python`. Evidence with neither
  field reads as those four.
- **Decide.** `needsSyntaxBaseline(evidence, paths)` replaces `needsPythonBaseline`. One table lists the extensions
  of each language that gained syntax support after map version 2. This change adds three rows: `.java` for `java`
  and `.kt` and `.kts` for `kotlin`. The baseline counts as missing if a selected path has one of the table's
  extensions and the list lacks its language.

Every caller of `needsPythonBaseline` takes the new function, so preview and execution agree.

What follows needs no new code. The plan is full with reason `baseline`, beside any other reason that applies. A
partial refresh stores no evidence, so the earlier baseline stays and the next read is full again. A Topic whose
selection holds no `.java`, `.kt` or `.kts` path keeps its baseline. The resume rules are the existing ones: a pass
with a pinned selection finishes on it, records the baseline gap and stores no evidence.
A pass that never pinned a selection plans again as a full read with reason `baseline` and continues before its
first finding step is charged.

Alternative considered: raise `INSPECTION_MAP_VERSION`. Rejected by the request. It forces a full read on every
Topic, most of which hold no Java or Kotlin.

Alternative considered: leave `.kts` out of the table so that a lone build script triggers nothing. Rejected. A
`.kts` file can be a script with imports, and one extension rule is easier to explain than two.

### 9. Quality's structure checks read JVM files and its reachability checks do not

`toQualityStaticChecksInput` adds `.java`, `.kt` and `.kts` to the files it keeps and leaves out `*.gradle.kts`.
Without the addition the source reader's `functionStructure` candidates for those files are dropped, because the
same loop reports them.

| Check | JVM files |
| --- | --- |
| `functionStructure` | yes |
| `fileStructure` over 400 lines | yes |
| `fileStructure` at three public declarations | no. A Java file has one public top-level type, and a Kotlin file holds a sealed family by design. |
| `moduleBoundary` | yes. It reads resolved references and needs no language rule. |
| Duplication | yes, as today |
| Import cycles | no. Files of one package use each other freely, as Go's do. |
| `noStaticCallers`, `unusedExport` | no |
| `declaredDependency` | no |
| Any of these checks on a Gradle build script | no. A build script is a manifest. |

Reachability stays off because the map cannot see how a JVM class is loaded. Spring finds a bean by annotation scan,
Android by its manifest, the JDK by service files and reflection. A check that reports every bean as unreachable
would fill the candidate limit with false leads. An artifact's coordinates do not name its packages either, so an
unused dependency cannot be shown.

`addSourceFacts` must branch on JVM paths before its script branch. `UNKNOWN_LOADER_PATTERN` matches Kotlin's
`require(condition)`. Without the branch one Kotlin file would switch off reachability for every script in a mixed
repository.

Two reads take manifests by name. Agent readiness reads a guide beside the build files that its commands belong to, and
the architecture read of every kind gets the text of the manifests. Both now name `pom.xml`, `build.gradle`,
`settings.gradle` and the Kotlin forms. The `structure` scanner version rises by one for the table above.

The table decides what a Quality read asks for. No Quality check reads a Java or Kotlin package use or a build file's
rows, so the reader returns those to Tech Stack alone. The static check process gets no symbols of a Java or Kotlin file
of at most 400 lines and only the public declarations of a longer one, because `fileStructure` counts nothing else. At
the size limit those symbols alone would take the process past its memory bar.

### 10. The crate reads build files and the pipeline joins them

Build files are repository content. The crate parses them inside the reader's process, under its time and memory
limits, and returns rows with lines. The pipeline joins the rows across files.

| Manifest kind | File | Rows |
| --- | --- | --- |
| `mavenPom` | `pom.xml` | own coordinate, parent with `relativePath`, modules, properties, dependencies and managed dependencies with scope, type and raw version |
| `gradleBuild` | `build.gradle`, `build.gradle.kts` | dependencies with configuration and raw version, platforms, catalog accessors, project paths, constants, plugins, Spring BOM imports with their property overrides, the Java release |
| `gradleSettings` | `settings.gradle`, `settings.gradle.kts` | included project paths and their folders |
| `gradleVersionCatalog` | `gradle/libs.versions.toml` | versions, libraries, bundles, plugins |

`pom.xml` needs an XML reader. The crate adds `quick-xml`, pinned, with default features off. It opens no socket,
so `tests/no_network.rs` still holds. Alternative considered: a hand-written tokenizer. Rejected. Comments, CDATA,
entities and hostile nesting are where hand-written XML readers break.

The version catalog goes through the `toml` crate, which reads `pyproject.toml` today. The deepest file that its
parser accepts takes more than half of a thread's default stack of 2 MiB, and a stack overflow ends the whole reader.
The threads that read files get the main thread's 8 MiB.

`build.gradle` is Groovy, which no grammar in the crate reads, so one token reader takes the literal forms of both
DSLs. One reader gives a `build.gradle` and a `build.gradle.kts` the same rows for the same declarations by
construction. Alternative considered: the Kotlin grammar for `build.gradle.kts` beside a token reader for Groovy.
Rejected. Two readers have to be kept in agreement, and the grammar adds nothing a literal form needs. The reader
returns:

- string and map notation, `platform(...)`, `enforcedPlatform(...)` and `project(...)`;
- `libs.` accessors for libraries, bundles and plugins, `alias(libs.plugins.<name>)` among them;
- `plugins { id(...) version ... }`, and `apply plugin:` and `apply(plugin = ...)` at the top of a project;
- `platform(SpringBootPlugin.BOM_COORDINATES)`, which names Spring Boot's BOM at the plugin's version;
- `dependencyManagement { imports { mavenBom(...) } }` with `bomProperty` and `bomProperties`;
- the versions that a build file sets for dependencies that name none: `constraints` in a `dependencies` block, and
  `dependency` and `dependencySet` in `dependencyManagement { dependencies { ... } }`;
- `subprojects` and `allprojects` blocks, whose dependencies, plugins, BOMs and managed versions name the block;
- constants declared with `ext`, `extra`, `def` or `val`;
- the Java release from `java.toolchain.languageVersion`, `kotlin.jvmToolchain` and `sourceCompatibility`.

The catalog parses with the `toml` crate, which gives spans for lines.

The pipeline reads `gradle.lockfile` and `gradle.properties` itself. Both are line formats, and Python's lockfiles
are read there today. `mavenDependencies.ts` builds the rows of a Maven workspace and `gradleDependencies.ts` those
of a Gradle workspace. Both produce `PackageDependency` rows of the `maven` ecosystem.

Both read the packages that can ship: the direct dependencies of the compile and runtime classpaths. The Maven scopes
`test` and `system`, the Gradle test configurations and the annotation processors (`annotationProcessor`, `kapt`,
`ksp`) are left out and get no lookup. A dependency on a module of the repository is no package. Neither is a part of
Gradle itself, such as `gradleApi()`.

A dependency that the reader cannot read as a literal coordinate is a coverage gap with its file and line. The gap
contract has no line, so the reason starts with it: `Line 12: ...`. A report lists at most 2,000 gaps and then says how
many it leaves out, because one parent that cannot be read gives every package below it a gap.

### 11. The build's own order decides a version

A workspace is a Maven module or a Gradle project. An override is not a disagreement: each build tool has an order,
and the first source in that order decides. A dynamic version, a range or an unresolved property leaves the version
unknown. An unknown version is a coverage gap, and Tech Stack withholds only the claims that need the version.

**Maven** resolves a direct dependency to the version its model names, so the result is the installed version.
`mavenPomVersions.ts` builds the model in Maven's order:

1. **Inherit.** Merge the POM with its parents, nearest first. The child's properties and managed entries win over
   a parent's. A parent comes from `relativePath` inside the repository or from Maven Central. A POM of the
   repository is the parent or the BOM only at the version that the module asks for. A version that holds a property
   matches any.
2. **Interpolate.** Resolve `${...}` against the merged properties and the `project.` values. A project that sets
   `<jackson-bom.version>` below `spring-boot-starter-parent` therefore changes the Jackson BOM that the parent
   imports.
3. **Import.** Add each imported bill of materials (BOM) in declared order. Each BOM is built by the same three
   steps from its own POM, parents and properties. The importing project's properties do not apply to it. An own or
   inherited entry wins over an imported one, and an earlier import wins over a later one.

A dependency's own `<version>` decides first, then the managed entry of step 3's result. Of two declarations of one
package in one POM the last one wins, with its scope. A scope, a type or a classifier can be a single property too, as
in `<scope>${driver.scope}</scope>`.

Reading a parent or a BOM outside the repository means reading its POM from Maven Central. The limits:

- At most 350 POMs per build root, which is the highest folder with a `pom.xml` above a module, or a Gradle build's
  settings folder. The largest build that was measured fits: Spring Boot's parent 3.5.0 with Google Cloud's
  `libraries-bom` 26.97.0, the newest release on 2026-12-23, needs 299. Maven's order reads all of Google's BOM before
  the BOMs of the parent, so a lower limit would leave Jackson, Micrometer and Testcontainers unknown there. Alone
  `libraries-bom` needs 242, Micronaut's platform 5.2.11 needs 111 and Spring Boot's parent needs 57.
- **The time.** A first read takes about 0.09 seconds for each POM. The build of 299 POMs takes 26 seconds, and a build
  at the limit takes about 32. The worker then has the POMs in memory. The first limit of 150 took about 14 seconds and
  the second one, 250, about 23.
- **What still passes the limit.** `libraries-bom` gained 28 POMs in its last 37 releases, so the build of 299 fits for
  about 60 more. A build that imports several platforms of that size passes the limit today, and the versions still open
  stay unknown.
- Imports are read in order and the reader stops as soon as every dependency of the build root has a version. Most
  builds stop long before the limit.
- BOMs import each other at most 10 levels deep, and the parents of one POM count toward the same limit. A BOM that a
  parent imports counts from the module, so a deep company build still reaches Spring Boot's BOMs. The 350 POMs bound
  the whole read. One module walks no BOM twice.
- Past a limit the versions still open are unknown. A POM that the build already read still decides versions for its
  later modules.
- POMs are cached per worker process, at most 768 of them, because a published POM never changes. Each module of a
  build reads its BOMs again, and a worker runs two Inspections at once, so the cache holds two builds at the limit.
  With a cache too small for both, two such builds asked for every POM again in every module. Two builds at the limit
  whose POMs all have the largest accepted size keep 1.2 GB of the worker's 8 GB. Their read ends after 29 seconds, with
  a peak of 2.6 GB.
- An Inspection asks once for a parent or a BOM that cannot be read. Every module of every build that needs it takes the
  same reason, so a throttled registry gets no request that its `Retry-After` forbids.
- Every request passes the gate in Decision 14 first.

**Gradle** has two cases.

| Case | Order | The version is |
| --- | --- | --- |
| The project has a `gradle.lockfile` | the entry on `runtimeClasspath`, then on `compileClasspath`, then on a variant's runtime or compile classpath if the variants agree | installed |
| No lockfile | the dependency's own version: a literal, a constant of the same file, `gradle.properties` or the root build file, or a catalog entry. A second row or a `constraints` entry of the same package can raise it, and a constraint on a test configuration cannot. Then a managed version of the build file. Then a platform or BOM. | declared |

Without a lockfile a version is only what the build asks for. Conflict resolution or a platform can raise it.
Decision 16 shows such a version as declared and never as installed. Test classpaths in a lockfile are not read.

Platforms and BOMs in Gradle follow three different rules, each from the tool's own documentation:

- **The `io.spring.dependency-management` plugin.** Its `mavenBom` imports apply in order and the last BOM wins. A
  version property of a BOM takes the value of `bomProperty`, of `ext` or `extra` in the build file, or of
  `gradle.properties`. The BOM is then built by the Maven steps above with that property set. A version that the
  build file manages with `dependency` or `dependencySet` wins over every BOM.
- **The Spring Boot plugin with that plugin.** It imports `org.springframework.boot:spring-boot-dependencies` at the
  Spring Boot plugin's version. The version comes from `plugins { id(...) version ... }` or from the catalog's
  `[plugins]` table through `alias(libs.plugins.<name>)`.
- **Gradle's own `platform(...)`.** It reads the BOM as published. Property overrides do not apply. A platform counts
  for a dependency that names no version. A platform and a `constraints` block each ask for a version, so the highest
  version they name is the declared one. A platform that cannot be read may not name the package at all, so the version
  is unknown only if nothing else names one. Most Android builds name a BOM of Google's Maven repository, which would
  otherwise leave the packages of every other platform unknown. An `enforcedPlatform(...)` decides alone, over every
  constraint and every other platform. A dependency with a version of its own keeps it as the declared one, although a
  platform can change it. To rule that out, each build would read the platform's whole tree of BOMs and use up its limit
  of POMs.

Every other plugin is out of scope.

**A package that a module inherits.** A Maven module takes over the dependencies of its parents. A Gradle project takes
over the ones that a block of the root build file adds. The build file that declares such a package has a row for it. A
module or a project below gets its own row if it changes the result: its own version, property, managed entry,
constraint, second row, lockfile or Java release. A property that repeats the parent's value changes the line that
decides the version, so it counts too. Without that row a report names the wrong version or the wrong line for the
module. If the change leaves the version unknown, the module's build file gets a coverage gap and the version above
never counts for it.

**Limits against a hostile repository.** Every module reads its parents' rows again and every Gradle project reads the
root build file's. A small repository can multiply those rows without end, so the pipeline counts them.

- The Maven modules of a snapshot take over at most 10,000,000 rows from parents and BOMs, and its Gradle projects as
  many from root files and platforms. A module that reads all 44 of Spring Boot's BOMs takes over fewer than 2,800, so
  3,500 such modules stay under it.
- Each build tool adds at most 500,000 packages and gaps, and an inherited package counts once per project. One line can
  name a whole version catalog.
- A build file past either limit gets one coverage reason and the files before it stay.
- A group, an artifact or a version of more than 256 characters resolves to nothing, as written or with its properties
  resolved.
- The reader lets the worker's other jobs run before it builds each model, so a long read delays no heartbeat.

Of 31 hostile snapshots the slowest ends in under 6 seconds. Without the limits three of them took 24 to 27 GB. A
repository of 33,000 modules whose inherited names each hold 80 properties would take about 40 seconds before the row
limit ends it.

A parent or a BOM is itself a dependency of the workspace. It has no call sites, so Tech Stack claims no adoption for
it. A new major version of a parent or a BOM is a change to review at the declaration line, as the next major of a Go
module is, because it changes the versions of every package that the build leaves to it. A new major version of any
other package is no change by its number alone, as for npm and Python: `mysql-connector-j` 26.10.0 takes its number
from the month of its release.

Alternative considered: skip parents and BOMs. Rejected, and the owner confirmed it. A Spring Boot build leaves most
versions to its parent, so Tech Stack would report gaps and little else.

### 12. The Maven registry client

`mavenRegistry.ts` sits beside `npmRegistry.ts` and `pythonRegistry.ts`. It reads three paths below
`https://repo1.maven.org/maven2/` and nothing else:

| Path | Gives |
| --- | --- |
| `<group path>/<artifact>/maven-metadata.xml` | the version list |
| `.../<version>/<artifact>-<version>.pom` | parent, properties, managed entries, relocation, source repository; the response's `Last-Modified` header gives the publish time |
| `.../<version>/<artifact>-<version>.module` | the Java release a version needs, from `org.gradle.jvm.version` |

Every request goes through `fetchRegistryResponse`: 12 seconds a request, no redirects, a body of at most 1 MB and
retries through `runWithRetries`. A group, an artifact and a version each pass a pattern before any URL is built.
The pattern refuses a separator, `..`, whitespace and an unresolved `${...}`.

**XML.** The pipeline parses the two XML documents with `fast-xml-parser`, declared in `packages/pipeline` at the
version the lockfile already installs for another package. It keeps every value as text and expands no entity that
a document declares. The crate reads the repository's own `pom.xml` and the pipeline reads registry responses, as
it does for the other ecosystems. Both produce the contract's `mavenPom` rows, so `mavenPomVersions.ts` merges them
with one implementation. Alternative considered: send registry POMs through the reader child. Rejected. It starts a
process per level of parents for documents that are already bounded.

**Versions.** `mavenVersions.ts` orders versions by Maven's rules, because they are not semver. `.RELEASE`,
`.Final` and `.GA` are stable and equal to no qualifier. A version is unstable only if a qualifier says so: `alpha`,
`beta`, `milestone`, `rc`, `cr`, `snapshot`, `pre`, `dev`, `ea`, `preview` and their short forms. A qualifier
outside both lists, such as Guava's `-jre`, makes a version a candidate only if the installed version has the same
qualifier. A build's date is no qualifier, so Jetty's `9.4.57.v20241219` follows `9.4.44.v20210927`. A version that is a
date follows only another date. `commons-collections` 20040616 sorts above 3.2.2 and is eleven years older. One table in
`packageVersions.ts` gives each ecosystem its order and its stable rule. Every call site that branches on `pypi` today
reads the table.

**Evidence.** The evidence reader returns the `PackageReleaseEvidence` shape the other ecosystems return.

- It reads the publish time of at most 40 releases, 6 at a time, as the Go reader does.
- **Relocation** comes from the newest POM and not the installed one. `mysql-connector-java` 8.0.30 has none and
  8.0.33 names `com.mysql:mysql-connector-j`. A relocation is the author's own replacement notice, and its new
  coordinate is checked on Maven Central before it is named. No version of the old name counts as an upgrade.
- **The source repository** comes from the POM's `<scm>` or from the nearest parent POM of the same release that has
  one. Guava's own POM names its repository only in `guava-parent`, which has Guava's version. A parent at another
  version is another project's: `commons-parent` 98 is no release of `commons-io` 2.22.0, and its repository would give
  the wrong archive status and the wrong tags.
- **The Java release a version needs** comes from its module file. A release that needs a newer Java release than
  the workspace declares is no candidate. A release has an unknown requirement if it has no module file or if the read
  of that file fails. It stays a candidate and the Fix Prompt says that the requirement is unknown.
- **The workspace's Java release** comes from the first of these that the build sets. Maven:
  `maven.compiler.release`, `maven.compiler.target`, then Spring Boot's `java.version` property. Gradle:
  `java.toolchain.languageVersion`, `kotlin.jvmToolchain`, then `sourceCompatibility`. If the build sets none, the
  workspace's release is unknown and the Fix Prompt says so.

**Outcomes.**

- A 404 for the metadata is final: "Maven Central did not list this package." The client does not retry it.
- A 429 waits the seconds that `Retry-After` names and tries again, inside the 60 seconds that every registry read has
  for its retries. A package still limited after that gets "Maven Central limited requests for this package." and no
  outage is recorded. One limited package never marks the registry as down. Three limited packages in a row do, because
  every further package would wait as long for the same response.
- The first other failure that outlasts its retries sets one outage reason. Every later package takes that reason
  with no further wait, and the report publishes with everything else.
- All 82 recorded POMs have a `Last-Modified` header. A response with none leaves the publish time unknown. Tech Stack
  withholds the claims that need it.

### 13. Release notes belong to an artifact only with artifact evidence

Release notes come from the GitHub repository that the POM names, through `createUpstreamEvidenceReader`. Most JVM
repositories publish many artifacts under one tag. The living rule withholds a release claim if a shared project
publishes a bare version tag and no package-specific evidence. A new `toMavenReleaseNaming` applies that rule. A tag
of the repository counts for an artifact's version only if one of these holds:

1. The tag equals the `<scm><tag>` of that version's own POM or its parents, and the value is not `HEAD`. Maven's
   release plugin writes it, so the registry itself names the tag.
2. The tag names the artifact: `<artifact>-<version>`, `<artifact>-v<version>`, `<artifact>/v<version>` or
   `<artifact>@<version>`.
3. The tag is a bare `v<version>` or `<version>` and the root build file at that tag names this one artifact: a root
   `pom.xml` with this `artifactId` and no modules, or a root settings file with this `rootProject.name` and no
   included project.

A tag can omit a qualifier that is not a pre-release marker, such as Guava's `-jre`, if only one listed version has
those numbers.

Rule 1 reads the POM of each release with notes only if the newest POM names a tag. Rule 3 reads the root build file at
the newest bare tag first. If that file names another artifact or several, no older bare tag is read. At most 12 bare
tags are read, 4 at a time, and the artifacts of one repository share the reads. The root changelog counts under rule
3 alone, because it describes every artifact of the repository.

Otherwise the release has no notes for this artifact, the report gives the existing reason for missing release notes
and Tech Stack claims no adoption from it. Spring Boot is the plain example: its shared `v3.5.0` tag names no
artifact, so its starters get no adoption.

Alternative considered: count a bare tag if its date is close to the publish time on Maven Central. Rejected. A
date is not package-specific evidence, and the living rule asks for that.

### 14. A private repository sends nothing without proof

For a private repository the loader sends a request only for a coordinate that Maven Central already returned in
this worker process during a public repository's read. The record holds each group and artifact with the versions
that Maven Central listed for it. It is bounded, as PyPI's is. The owner confirmed this default: the same-process
proof alone.

**The gate runs on the final coordinate.** It runs after interpolation and immediately before each request, for a
dependency, a parent, a BOM and a relocation alike. A private project that sets
`<jackson-bom.version>2.19.0-acme-1</jackson-bom.version>` below a public parent would otherwise send its private
version inside the public BOM's coordinate. The record holds no such version, so no request leaves. A test covers
that exact case and expects zero requests.

Any coordinate without proof gets the reason "Carl skipped the Maven Central lookup because he couldn’t confirm
this package version was public." and no request.

No request has a credential. The reader never sends a `<repositories>` address, a `settings.xml` value or a
`gradle.properties` value. A coordinate that a published POM names, such as a relocation, passes the same gate: the
POM of a public package proves its own coordinate and no other one.

**Google's Maven repository is not read.** A group that starts with `androidx.` or `com.google.android.` gets no
request, for a public repository too. Its reason is "Carl skipped this package because it’s published on Google’s
Maven repository, which Tech Stack doesn’t read." The owner chose this over a second host.

Alternative considered: a reviewed list of public groups, as Go trusts `golang.org/x/`. Rejected by the owner. A
group does not prove an artifact: a company can publish some artifacts of a group and keep others private.

Alternative considered: search Maven Central by checksum. Rejected. The repository holds no artifact checksums that
the build did not also download.

### 15. Call sites join through the reviewed table alone

The reader returns each use of a class from a package outside the selection: file, line, bound name, the imported
name and the API. It also returns the calls of an imported Kotlin function. A call on a value names an imported
extension function, as in `"application/json".toMediaType()`, if the file calls that name once. With more calls, one
can be a member or a function of Kotlin's own, as `orders.map` is beside an import of `kotlinx.coroutines.flow.map`.
None of them counts then.

Only an import that names the class or the function counts. A generated class of the file's own package is closer than a
wildcard and no file shows it, so a name behind `import okhttp3.*` is no use.

`jvmCallSites.ts` binds a use to a dependency of the file's own workspace through one rule. A workspace also has the
dependencies that it inherits: from a parent POM of the repository, or from the `allprojects` and `subprojects` blocks
of the root build file. The nearest row of a package wins, so a module that changes an inherited package binds to its
own row. A module that leaves the version unknown has no row, and its uses bind to nothing. A package that the root
project declares outside those blocks is its own alone, and no use of a project below binds to it.

`javaPackageArtifacts.json` maps a Java package to the Maven artifacts whose published jar holds it, and
`javaPackageArtifacts.ts` reads it. An entry stands for one package alone, or for a package and everything below it
where every recorded package below has the same owners. The longest entry wins, at a segment boundary. Each library
names the public sources that show the ownership: its source tree at a release tag, or its published package list. The
use binds if the workspace declares exactly one of the entry's artifacts. A declared artifact counts even if its
version is unknown. An annotation processor never counts.

Two rules keep an entry complete:

- An entry lists every published artifact that holds the package. `com.openai.client.okhttp` sits in the OpenAI SDK's
  `openai-java-client-okhttp`, `openai-java-bedrock` and `openai-java-vertex`, so a workspace that declares two of
  them binds no use of that package.
- An entry also lists the artifact that a library tells its users to declare, if the published metadata of that
  artifact names the jar at the same version. `com.openai:openai-java` holds no class and depends on the client and the
  core, and `kotlinx-coroutines-core` points to `kotlinx-coroutines-core-jvm`. A Spring Boot starter is no such
  artifact: it joins jars of many projects.

The table starts with the libraries this change names and the common cases where the package and the group differ:
the Spring Framework modules, the Spring Boot jars, Spring Data, Spring Kafka, Spring AI, Guava, Jackson, Gson, OkHttp,
Retrofit, kotlinx, Reactor, Hibernate, Jakarta Persistence, the Kafka clients, Temporal, Caffeine, Micrometer, SLF4J,
jsoup, the Apache Commons libraries, LangChain4j and the OpenAI, Anthropic and Bedrock SDKs.

**A package outside the table gets no adoption finding.** Its dependency is marked
`isPackageCallCoverageIncomplete`, and a replacement or a review cites the declaration line. A shared group prefix
is not verified metadata: `org.apache.commons.io` belongs to `commons-io` and not to `commons-lang3`, whatever the
workspace declares.

**A Spring Boot starter owns no package.** `org.springframework.boot` maps to the `spring-boot` jar. A workspace
that declares only `spring-boot-starter-web` binds no use to the starter.

Alternative considered: bind a use to the only dependency of the workspace whose group is a prefix of the package.
Rejected in review. It binds `org.springframework.boot.*` to a starter that holds no class.

Alternative considered: list each jar's entries on Maven Central to prove which packages it holds. Rejected for
now. It costs a ranged download per artifact and version. The table was checked at the recorded releases alone, so a
library that moves a package to another artifact later needs a new entry.

### 16. A Fix Prompt cites the declaration that decides the version

`maven` joins `packageEcosystems`. A package name is `group:artifact`. Its page is
`https://central.sonatype.com/artifact/<group>/<artifact>`, so `toPackagePageUrl` splits the name for this
ecosystem.

**Declared and installed.** The package change gains one optional field, `isDeclaredPackageVersion`. It is set if
the version comes from a Gradle build with no lockfile. `toCurrentPackageVersionLabel` then writes "Declared 2.19.0"
where a row says "Installed 2.19.0" today. The shared `InspectionPackageChangeInfo` shows that label on the web and in
the mobile app, and each item of the MCP tool holds it as `currentPackageVersionLabel`. Carl's chat context marks the
version as declared. A mobile build released before this change ignores the field and shows "Installed".

**The declaration.** The declaration is the entry that decides the version: the dependency, the property, the catalog
entry, or the parent or BOM. The row gains a second optional field, `declarationLine`, with the first line of that
entry, so the package's name opens it if the package has no GitHub repository. A POM dependency is cited at its
`<dependency>` line, and its `<version>` can sit a few lines below. A version that joins several properties, such as
`${major}.${minor}.0`, is cited at the line that joins them, because no single property decides it. Finding verification
accepts the line although it does not always name the package.

`mavenUpgradeSteps.ts` writes the steps of a Fix Prompt, and `verifyPackageChanges.ts` calls it beside the Go and Python
wording. `assembleFixPrompt.ts` needs no Maven wording, because its two Tech Stack shapes name no package manager. A Fix
Prompt names the package, the release and its notes, the verified call sites and the declaration. If a parent or BOM
decides the version, it says so and names both ways forward: raise the parent or BOM, or set the version. A long release
note is cut before the steps are.

A Fix Prompt also states three limits if they apply:

- The version is declared and no `gradle.lockfile` confirms what Gradle resolves. The Fix Prompt gives the command
  that shows it: `./gradlew dependencyInsight --dependency <artifact>`. The command has a default configuration only in
  a project with the Java plugin, so the Fix Prompt also names the one that an Android module needs.
- The Java requirement of the release is unknown.
- The build sets no Java release.

The check command is the build's own and runs in its root folder. A build with a wrapper uses `./mvnw -q verify` or
`./gradlew build`. Without one it uses `mvn -q verify` or `gradle build`. A command about one Gradle project runs in
that project's folder and names the wrapper by its relative path, so no folder name enters a command. The Fix Prompt
asks for a refreshed `gradle.lockfile` only if the repository has one.

### 17. Evals: fixtures score apart and the JVM suites go first

A new fixture repository, `order-fulfillment`, is a Gradle build with two projects: `api` in Java and `worker` in
Kotlin, where `worker` depends on `project(":api")`. The Rust change added a fixture named `parcel-tracker`, which is
why this one has another name. Each kind has planted issues and clean look-alikes in both languages. Its `api`
project holds an `adapter/out/persistence` package, so the fixture exercises Decision 1. `jvmCandidates.ts` checks
every planted static candidate and every clean control before a model call, as `pythonCandidates.ts` does. A paired
revision changes one class and plants a second problem in its unchanged caller.

`tech-stack-jvm.json` is a frozen Tech Stack fixture with a `pom.xml`, a Gradle project and a version catalog. It
plants one adoption, one replacement and one review, with clean, ambiguous and incompatible controls. Its digest
joins `TECH_STACK_FIXTURES`.

Both fixtures score apart from the release gate, as the Go and Python fixtures do. The gate stays at 39 of 39
planted issues and 97 of 97 graded labels.

The ordered paid evaluation stays one runner, `pythonRelease.ts`. This change adds one more ordered plan, `jvm-release`,
beside `python-release` and `rust-release`. The plan runs the Java and Kotlin suites first and then every suite of the
Python plan in the order it has today, which covers the release-gate suites. The Rust suites stay in Rust's plan. The
runner has the behavior and the files of the Rust change: `releasePlans.ts` holds the plans and prices their suites,
`releaseLimit.ts` decides where a run stops and `releaseScores.ts` scores the results.

- It takes a suite's recorded cost from the price history's own checkpoint if that run finished the suite, and from
  the committed results if it did not. It prices each call at the mean of the latest 200 settled charges in
  `INSPECTION_EVAL_PRICE_LEDGER`.
- It starts only at `INSPECTION_EVAL_LIMIT_DOLLARS=60` and keeps one spend record. The owner alone resumes a stopped
  evaluation under a higher limit.
- Before each suite it adds the total with its pending holds, the suite's estimate and room for one more hold: the
  largest that the spend record has admitted, and at least $5. If the sum would reach the limit, it stops there, so
  that no reservation is refused.
- A stopped evaluation keeps every completed result and is never a pass. It prints each suite that did not run, its
  estimate and the limit that would finish.

**Measured on 2026-12-23.** `jvm-release` finished all 24 suites and passed. It made 766 model calls for $49.85 of the
$60 limit. No reservation was refused and no suite was left out. The full reads and the incremental reads each found 39
of 39 planted issues and got 97 of 97 graded labels right. The first evaluation of all 24 suites cost $39.96, against an
estimate of $35.23. The Java and Kotlin suites ran again on the final code, and so did both `inventory-service` suites
once a Python backend had no frontend files. The other 19 suites give a model the same input on the first evaluation's
code and on the final code.

The rebase needed no paid run. The merged code has 27 suites in `jvm-release` and `rust-release`. A stubbed model
recorded all of their 3,474 requests, and each one is the same as in the code of a paid run that passed: this change's
run for 24 suites and the Rust change's for its own three.

| Java and Kotlin suite | Labels | Cost |
| --- | ---: | ---: |
| `order-fulfillment`, full read | 16 of 16 | $3.29, and $3.56 in the first evaluation |
| `tech-stack-jvm` | 8 of 8 | $0.07, and $0.13 for its two earlier passes |
| `order-fulfillment`, incremental read | 16 of 16 | $4.21 with the read before it, and $4.25 in the first evaluation |

The Go and Python fixtures passed their own bars in the same evaluation. No suite flagged a clean file.

### 18. The scaled benchmark reads Java and Kotlin at 345 MB

`scripts/inspectionReaderBenchmark.ts` scales the `order-fulfillment` sources the way it scales Python's. Each copy
sits below `copy-N/` with its own build files, so every copy is a workspace and its names resolve inside it. Type
bodies repeat inside a file, up to 16 times, to stay below the archive's limit of 200,000 entries.

The bars are the ones the Python story set, unchanged: two worker slots each read at least 345,000,000 prepared
bytes, every measured read and check ends inside 45 seconds, each limited process stays below 384 MiB, and the
container stays below half its configured memory with the idle worker counted. A miss is fixed in the reader.
`INSPECTION_SIZE_LIMIT_BYTES` does not move.

The same task measures the stored read baseline for the scaled snapshot, in bytes and in stored calls, and records
both beside the other numbers. Same-package references add edges that an import-only language does not have. If the
stored map passes a size that the read history accepts today, the fix is in what the reader emits.

**Measured on 2026-12-23**, with the reader that ships. Two slots read 345 MB in the worker image three times for each
kind, once from the `order-fulfillment` sources alone and once from the fixture repositories of every language with full
support together. Every run met every bar. `apps/docs/telemetry-coverage.md` has the command and every number.

| Sources | Kind | Time | Reader tree | Static check child | Container | Highest share of a limit |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Java and Kotlin | Performance | 42.5 s | 343.6 MB | in the worker | 3,282 MB | 0.473 |
| Java and Kotlin | Security | 33.2 s | 345.4 MB | 175.7 MB | 2,808 MB | 0.429 |
| Java and Kotlin | Quality | 38.1 s | 340.5 MB | 253.7 MB | 2,925 MB | 0.424 |
| Java and Kotlin | Tech Stack | 35.0 s | 360.3 MB | none | 3,185 MB | 0.448 |
| Every language | Performance | 41.0 s | 371.1 MB | in the worker | 3,457 MB | 0.461 |
| Every language | Security | 33.4 s | 368.3 MB | 187.3 MB | 2,903 MB | 0.457 |
| Every language | Quality | 35.2 s | 372.4 MB | 350.3 MB | 3,797 MB | 0.463 |
| Every language | Tech Stack | 33.1 s | 385.0 MB | none | 3,749 MB | 0.478 |

Seven earlier runs missed a bar, and each fix is in the reader, in its child processes or in what they exchange:

- **Map entries take fewer bytes.** A shared text takes 8 bytes in an entry and a start line 4.
- **Quality's static check child gets fewer symbols.** Its request leaves out the symbols of a Java or Kotlin file of
  at most 400 lines and sends only the public declarations of a longer one. No Quality check reads the others.
- **That child's request arrives in parts.** Its long lists follow in messages of 256 items, so the child never holds
  one large message beside its values. The Rust change made this fix.
- **The dependency check skips a file that imports no package.** It looked for the workspace of every Java and Kotlin
  file in every folder above it and used none of them.
- **Package lookups are searches.** The folders of a package follow each other in a sorted list, so a lookup reads
  that run alone. The reader also stopped walking Java and Kotlin files for job submissions, which that trace can
  never read there.
- **Package uses are grouped.** The result names a repeated use once with the lines of its repeats. A result may be
  twice as long as its source, up to 345,000,000 bytes.
- **Many small files take less.** The fixture repositories of every language together are about 83,000 files at the
  limit, more than twice as many as one language's. Performance's reader tree held 419.4 MB on them. One TypeScript
  check's pattern took 27.6 MB once compiled, so it now counts its 80 characters in a second pattern. The candidates
  share their texts, only a Rust file holds room for Rust's links, and Go's names are dropped once their edges are
  written.
- **Quality's static check child shares one empty list.** It held 461.0 MB on the same tree. Each file with nothing in
  a list had an empty list of its own. The child also collects the garbage of a step that visits every path before the
  next step starts.

The stored read baseline of the scaled Java and Kotlin tree is 36 MB and stores no call. With every language together it
is as large and stores at most 2,632 calls. Real Android source takes 0.12 bytes for each byte of source, which is 42 MB
at the limit against 28 MB for TypeScript. The read history sets no limit on that size, and the runs above loaded a
baseline of that size inside every bar. Symbols take most of it, and incremental planning compares each one, so the
reader emits no less.

### 19. Docs and telemetry

The language table on the Health Code Inspection page moves Java and Kotlin to the full row and names Maven Central
for Tech Stack. The page also says, in plain words:

- A Topic with Java or Kotlin files, a Gradle Kotlin build script included, gets one full read.
- Below a Java or Kotlin source root a folder is a package, so `build`, `out` and `demo` packages are read.
- A package outside the reviewed table gets no adoption finding.
- A class behind a star import gets no adoption finding.
- An extension function of a library counts only in a file that calls it once.
- A Gradle project with no lockfile shows declared versions.
- Libraries on Google's Maven repository are skipped.
- Java deserialization and XML external entities are not checked.

`apps/docs/telemetry-coverage.md` gains the Java and Kotlin paragraph. No coordinate, source line, registry URL or
response body enters PostHog, a span, Sentry or a log. The AGENTS.md files of the crate, the pipeline's inspections
folder, the evals and the root module map name the new files.

### 20. Match the Rust change and take its numbers at the rebase

The Rust change shipped first, as commit `7353445a` on `main`. This change matched it on the shared parts from the
start and was rebased onto it on 2026-12-23. Where both changes edited a line, Rust's names won.

| Shared part | Before the rebase | Since the rebase |
| --- | --- | --- |
| Read evidence | `syntaxLanguages`, `needsSyntaxBaseline`, the legacy read of `hasPythonSyntax`, a table with a `python` row | Rust's code with the `.java`, `.kt` and `.kts` rows |
| `RULES_VERSION`, `SOURCE_READER_RULES_VERSION` | 3 | 4, with the digest pinned again |
| `INSPECTABLE_FILE_RULES_VERSION` | each kind one above main | 8, 8, 8 and 11, each kind one above Rust's |
| `INSPECTION_SCANNER_VERSIONS` | `structure` and `secrets` one above main | `structure` 8 and `secrets` 9, each one above Rust's, and Rust's `cleanup` 9 |
| Eval fixture | `order-fulfillment` | beside `parcel-tracker` |
| Eval runner | Rust's runner files as its worktree had them, with the plan `jvm-release` | Rust's files with the `jvm-release` plan beside `rust-release` |
| The static check child's request in parts | Rust's `childProcessRequest.ts`, `staticChecksReaderProcess.ts` and its test, copied unchanged | Rust's files |
| `TEST_FOLDER_NAMES`, the test names, symbol kinds, `packageEcosystems` | `isJvmTest`, no new symbol kind, `maven` | Rust's `benches`, its test names, `impl` and `cargo` beside them |
| Registry requests | a Maven client with its own error, cache and retry | Rust's `packageRegistryFetch.ts`, which every registry client uses. The Maven client keeps its rule for `Retry-After` |
| The secret search in `secretValues.ts` | today's patterns and one table of patterns by extension | `namedSettings.ts` lists the settings of a text in Rust's forms and this change's. `secretValues.ts` decides which are secrets |
| The names of a subject's operations, the control paths | `jvmOperationPatternsBySubject`, `java` and `kts?` in the paths | both tables in `inspectionSubjectPatterns.ts`, `rs` beside them |
| The frontend rule | a rule for Go, Python, Java and Kotlin, and Rust's own | one early return in `isSubjectEvidence` for the five languages |
| The crate's operation rule files | one parser of the files for each language | Rust's `parse_rule_file` |
| Addresses in build files that reach a model | the existing credential mask, extended to the JVM build files | Rust's `maskDependencyAddresses` with Maven's public hosts |
| Spec deltas that both changes touch | each block restated from the living spec without Rust | each block restated from the living spec with Rust's text. The read evidence requirement is MODIFIED instead of ADDED, and Rust's frontend requirement is renamed for the five languages |

**One frontend rule.** Both changes rewrote the same rule. The merged one asks for each Rust, Go, Python, Java or Kotlin
file if its text names a library that draws a page or a screen, or holds a whole HTML page with a script or in a folder
such as `web`. Every test case of both changes stays. Two things are wider than in either change: a Rust file can hold a
page as text too, and an Android layout file in `res/layout` counts by itself, because it draws a screen with no other
code.

**A manifest with many keys.** `parseRepositoryToml` refuses a file whose keys take the parser too long, because it
compares each key with the earlier keys of its table. It allowed 50 comparisons for each character. The `Cargo.toml` of
`stm32-metapac` has 1,826 features in 34 KB, needs 59 and parses in about 10 ms. Tech Stack reads such a manifest at a
release tag to learn which tags name the crate, so a project that uses the crate got no release notes for it. A file now
also passes if it needs at most 5,000,000 comparisons, which take about 10 ms. The larger limit for a long file stays.

That rule alone would let 12,000 short crafted files in one repository hold the worker for about a minute, because the
readers parse them one after the other without a pause. So the files of one repository share 500,000,000 extra
comparisons, those beyond the 50 for each character. The same 12,000 files now take 1.4 seconds, and a real repository
needs almost no extra comparison. A file past that limit counts as one that does not parse. A manifest at a release tag
is outside it, because a request to GitHub comes before each one.

## Risks / Trade-offs

- [The Kotlin grammar breaks the CI job's time or memory] → Decision 2 measures it first and names two fallbacks.
  The first push is the proof.
- [The Kotlin grammar fails on current Kotlin syntax] → Decision 2 measures the parse error rate on real files
  before any rule is written and names the fallback grammar.
- [A `.kt` file stops the Kotlin grammar] → a file with 512 strings open inside each other ends the process, and
  broken code nested about 1,000 blocks deep passes the memory limit. The split leaves that file alone unread, with a
  reason, and reads the rest. No check runs before the parse. One of 2,576 real files holds 47 string templates, the
  most of any, but a long file can hold 512 that never nest, and a count alone would refuse it.
- [A read is split and a supertype sits in another batch] → the same file gives fewer candidates in that read than
  in a whole read. A test compares a split read with a whole read of one snapshot. Decision 5 names the one case that
  gives a different candidate.
- [A Kotlin top-level function declared in another batch] → Decision 5's fixed edges bring in its same-package
  callers. A test covers it.
- [A lone `build.gradle.kts` triggers the one full read] → accepted. The docs say that a Gradle Kotlin build script
  counts as a Kotlin file.
- [A main-source class named like a test, such as `ABTest`, is left out of Performance and Tech Stack] → Quality and
  Security still read it. The same class is a test to Maven's own test plugin.
- [A pass in flight at deploy finishes under an older policy key and records four languages] → its Topic gets one
  extra full read if it holds Python, Rust, Java or Kotlin. Today's rule has the same cost for Python and Rust.
- [Every Topic with Java or Kotlin source pays for one full read] → the preview shows the reason before the read
  starts, and the request accepts this cost to avoid a full read on every Topic.
- [A caller through an interface is not selected by an incremental read] → the interface file is read as a callee,
  and the next full read covers the caller. Recorded as a limit, as it is for TypeScript.
- [A private Java repository gets a coverage reason for most packages] → the report says why for each. The owner
  kept the same-process proof.
- [A package outside the table gets no adoption] → the docs say so. Real-repository Inspections after deploy show
  which uses bind nothing, and each new entry needs a cited check.
- [Most large JVM projects tag one release for many artifacts] → Decision 13 withholds their notes unless the
  registry or the tag names the artifact. Tech Stack reports reviews and replacements for them and few adoptions.
- [A Gradle build with no lockfile resolves a higher version than it declares] → the report says declared, and the
  Fix Prompt gives the command that shows the resolved version.
- [Android libraries are skipped] → the reason names Google's Maven repository.
- [A public repository outside the short list of hosts is masked, such as JitPack's] → Carl reads that the build has
  another repository and not which one. Its packages have a coverage reason either way.
- [The paid evaluation stops at the limit] → completed results stay, the hand-off lists the suites that did not run
  with their estimates, and the gate is reported as not met.

## Migration Plan

1. CI builds the source reader and publishes its image under a new tag. The tag is the sha256 of the crate's files,
   so the worker image pulls the new binary and nothing else changes in the Dockerfile.
2. The release deploys the images. No migration runs and no stored map is rewritten.
3. At its next Inspection a Topic whose selection holds a `.java`, `.kt` or `.kts` file plans one full read with
   reason `baseline`. Every other Topic plans as before.
4. Evan starts the real-repository Inspections after deploy.

Rollback is a revert. The older reader reads Java and Kotlin as lines again. Evidence written in between holds
`syntaxLanguages` and no `hasPythonSyntax`, so the older code plans one full read for a Python Topic that was read
in that window. Nothing fails.

## Open Questions

- Which entries does the reviewed table need beyond the libraries in Decision 15? Real-repository Inspections after
  deploy will show the uses that bind nothing.
