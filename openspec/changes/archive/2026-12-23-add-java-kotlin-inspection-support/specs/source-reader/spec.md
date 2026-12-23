# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java and Kotlin SHALL have full support. The map SHALL include named symbols
with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside shared checks. Other
inspectable languages SHALL retain read-only support with their existing declarations, imports and signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Ruby script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through
  the last body line
- **AND** nested functions retain their own names, containers and ranges

#### Scenario: A Java service beside a Kotlin worker

- **WHEN** a selection holds a Java service, a Kotlin worker, a Kotlin script and a Scala script
- **THEN** the Java files, the Kotlin files and the Kotlin script are parsed as syntax, with ranged symbols and
  resolved imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Java or Kotlin file with a syntax error

- **WHEN** a Java file has an unclosed brace and a Kotlin file has an unfinished expression
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

### Requirement: The source reader stops at its time and memory limits

The source reader SHALL stop itself at 90% of the reader child's limits of 90 seconds and 768 MiB of resident memory,
so that it stops before the reader child does. The reader that started it SHALL tell a time limit, a memory limit and a
crash apart. It SHALL read no more result text than the read's output budget: the larger of 16 MiB and twice the
selection's text, never more than 345,000,000 bytes. Every batch of one read shares the budget.

#### Scenario: The time limit

- **WHEN** a read passes its time limit
- **THEN** the source reader exits and the caller records a time limit

#### Scenario: The memory limit

- **WHEN** the source reader's resident memory passes its limit
- **THEN** the source reader exits and the caller records a memory limit

#### Scenario: A crash

- **WHEN** the source reader ends on a signal
- **THEN** the caller records a killed reader

#### Scenario: A result larger than its budget

- **WHEN** the source reader's output passes what remains of the read's output budget
- **THEN** the caller stops reading it and records a limit

#### Scenario: A batch split after it passed the budget

- **WHEN** a batch passes what remains of the output budget and is split
- **THEN** its halves start from what remained before it, because only a batch that reads in full counts against the
  budget

#### Scenario: Many short files

- **WHEN** a selection of 20,000,000 bytes holds short Java files whose result text is longer than their source
- **THEN** the read has a budget of 40,000,000 bytes
- **AND** a selection of 300,000,000 bytes has a budget of 345,000,000 bytes

## ADDED Requirements

### Requirement: Java and Kotlin symbols have kinds and ranges

For Java and Kotlin the map SHALL list classes, interfaces, enums, records, objects, functions and methods. Each
SHALL have its name, kind, containing symbol and lines, from its first leading comment or annotation line through its
closing line. A Kotlin object SHALL be listed as a class and a typealias as a type. A symbol SHALL be exported unless
it is `private`.

#### Scenario: A Java method below its annotations

- **WHEN** `OrderService.listOrders` spans lines 40 to 58 below a doc comment on lines 35 to 37 and annotations on
  lines 38 and 39
- **THEN** the map lists `listOrders` as a method of `OrderService` from line 35 to line 58

#### Scenario: A Kotlin object and a companion

- **WHEN** a Kotlin file declares `object Clock`, a class `Parcel` whose companion object declares `parse`, and a
  top-level function `route`
- **THEN** `Clock` and `Parcel` are classes and `route` is a function with no container
- **AND** `parse` is a method whose container is `Parcel`, the name its callers write

#### Scenario: A record and an enum

- **WHEN** a Java file declares a record `Money` with a compact constructor and an enum `Status`
- **THEN** `Money` is a class, its constructor is a method of `Money` and `Status` is an enum

#### Scenario: Names another file can use

- **WHEN** a Java class has no access modifier, a Kotlin class is `internal` and a Kotlin function is `private`
- **THEN** the Java class and the `internal` class are exported
- **AND** the `private` function is not, and neither is a member of a `private` type

### Requirement: Java and Kotlin names resolve in the compiler's order

A bare name in a Java or Kotlin file SHALL resolve in this order, stopping at the first match: a local or nested type
of the file, an explicit import, the file's own package, a wildcard import, then the language defaults. A name that
two wildcard imports of the file both supply SHALL stay unresolved.

#### Scenario: A framework type behind a wildcard

- **WHEN** a Java file imports `jakarta.persistence.*` and annotates a class with `@Entity`
- **THEN** the reader reads the annotation as `jakarta.persistence.Entity`

#### Scenario: A closer declaration

- **WHEN** the file's own package declares a class `Entity` and the file imports `jakarta.persistence.*`
- **THEN** `Entity` resolves to the class of the package and no rule reads it as a framework type

#### Scenario: Two wildcards supply one name

- **WHEN** a file imports `jakarta.persistence.*` and `javax.persistence.*` and annotates a class with `@Entity`
- **THEN** the name stays unresolved and no candidate depends on it

#### Scenario: A wildcard of a selected package

- **WHEN** a file imports `com.acme.orders.*` and uses `OrderService` and no other name of that package
- **THEN** the file references the file that declares `OrderService` and no other file of the package

#### Scenario: A language default

- **WHEN** a file with no import calls `Thread.sleep`
- **THEN** the reader reads the receiver as `java.lang.Thread`

### Requirement: Java and Kotlin imports resolve from packages and builds

Java and Kotlin imports SHALL resolve from selected files alone: by the package-to-directory mapping of the selected
paths, then by the packages that the files of the batch declare. Maven modules and Gradle projects SHALL decide
between selected files that declare one package and name. An import of a selected package whose type no selected
file declares SHALL be recorded as unresolved with a reason. Any other import SHALL be a package use.

#### Scenario: A class import

- **WHEN** a file imports `com.acme.orders.OrderService` and a selected path ends in
  `com/acme/orders/OrderService.java`
- **THEN** the import resolves to that file
- **AND** it resolves the same way if the two files land in separate reader batches

#### Scenario: A Kotlin declaration in a file of another name

- **GIVEN** `Extensions.kt` declares the package `com.acme.orders` and a top-level function `total`
- **WHEN** another file imports `com.acme.orders.total`
- **THEN** the import resolves to `Extensions.kt`
- **AND** a Kotlin file whose folder omits the root package resolves by the package it declares

#### Scenario: A nested class and a static import

- **WHEN** a Java file imports `com.acme.orders.Order.Status` and `static com.acme.util.Money.parse`
- **THEN** the imports resolve to `Order.java` and `Money.java`

#### Scenario: Kotlin top-level functions from Java

- **GIVEN** `OrderMappers.kt` declares a top-level function `toDto`, and `Clock.kt` has `@file:JvmName("Clocks")`
- **WHEN** a Java file calls `OrderMappersKt.toDto(order)` and `Clocks.now()`
- **THEN** its entry references `OrderMappers.kt` and `Clock.kt`
- **AND** a use of `Platform_jvmKt` references `Platform.jvm.kt`, because the compiler writes `_` for the dot

#### Scenario: A generated or missing type

- **WHEN** a file imports `com.acme.orders.OrderMapperImpl`, selected files declare the package `com.acme.orders`
  and no selected file declares that type
- **THEN** the import is recorded as unresolved with the reason that the type is generated or missing
- **AND** the file gains no reference to another file of that package

#### Scenario: A Maven module with a class of the same name

- **GIVEN** a root `pom.xml` lists the modules `api`, `tools`, `core` and `web`, where `api` and `tools` both
  declare `com.acme.Config`, `web` depends on `core` and `core` depends on `api` with compile scope
- **WHEN** a file in `web` and a file in `tools` each import `com.acme.Config`
- **THEN** the import in `web` resolves to the file in `api`
- **AND** the import in `tools` resolves to the file in `tools`

#### Scenario: A module coordinate written with properties

- **WHEN** a module declares a dependency with the group `${project.groupId}` and a sibling module's artifact, and
  the sibling's version is `${revision}`
- **THEN** the dependency names the sibling module

#### Scenario: A Gradle project dependency

- **GIVEN** `settings.gradle.kts` includes `:api`, `:core`, `:worker` and `:tools`, `worker` declares
  `implementation(project(":core"))` and `core` declares `api(project(":api"))`
- **WHEN** a Kotlin file in `worker` imports a class that `api` and `tools` both declare
- **THEN** the import resolves to the file in `api`
- **AND** a `settings.gradle` and `build.gradle` in Groovy give the same result

#### Scenario: Main and test source sets

- **WHEN** `src/main/java` and `src/test/java` of one module both declare `com.acme.Fixtures`
- **THEN** a file under `src/main` resolves to the file under `src/main`
- **AND** a file under `src/test` resolves to the file under `src/test`

#### Scenario: An ambiguous name

- **WHEN** two selected files declare the imported name and the build prefers neither
- **THEN** the importing file references each candidate, up to eight, and records no call

#### Scenario: A package outside the selection

- **WHEN** a file imports `org.springframework.web.bind.annotation.GetMapping`
- **THEN** the map records a package use and no unresolved import

### Requirement: Same-package references need no import

A Java or Kotlin file that uses a name its own package declares in another selected file SHALL reference that file
with no import. A Kotlin extension call SHALL resolve if the visible extensions of that name sit in one file. A name
that the file declares, or that a local scope shadows, SHALL NOT resolve outside the file.

#### Scenario: A class of the same package

- **WHEN** `OrderController.java` and `OrderService.java` share a package, and the controller calls `total` on a
  field declared as `OrderService` on line 31
- **THEN** the entry for `OrderController.java` references `OrderService.java` and lists that call with its line
- **AND** the entry for `OrderService.java` lists `OrderController.java` as a caller

#### Scenario: A Kotlin top-level function of the same package

- **WHEN** `Routes.kt` calls `planRoute`, which `Planner.kt` of the same package declares at top level
- **THEN** the entry for `Routes.kt` references `Planner.kt` and lists the call

#### Scenario: A Kotlin extension call

- **WHEN** `Api.kt` calls `order.toDto()`, `Order` declares no `toDto`, and `Mappers.kt` of the same package holds
  every extension named `toDto`
- **THEN** the entry for `Api.kt` references `Mappers.kt` and lists the call
- **AND** if two files of the package each declare an extension `toDto`, the entry references both and lists no call

#### Scenario: A shadowed name

- **WHEN** a function declares a local `planRoute` and calls it
- **THEN** that call references no other file

### Requirement: A split read keeps the edges of a Java or Kotlin package

If the files of a selection are read in separate batches, a Java or Kotlin file SHALL still reference the Kotlin files
of its own folder that its batch does not hold, at most 200 in path order. A receiver whose declared type sits
outside the batch SHALL yield no candidate that needs a supertype. A split read SHALL yield no candidate that a whole
read does not, unless a file outside the batch declares a type that hides a framework type of the same name.

#### Scenario: A top-level function in another batch

- **GIVEN** `Routes.kt` calls `planRoute`, which `Planner.kt` of the same folder declares, and the two files are
  read in separate batches
- **WHEN** only `Planner.kt` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `Routes.kt`

#### Scenario: A class in a file of its own name

- **WHEN** the files of one package are read in separate batches
- **THEN** a class in a file of its own name still resolves to that file by path

#### Scenario: A supertype in another batch

- **GIVEN** `OrderService.java` calls `findAll()` in a loop on a field declared as `OrderRepository`, whose file
  extends `JpaRepository`
- **WHEN** the two files are read in separate batches
- **THEN** the split read yields no `loopQuery` for that call and every other candidate of the file is unchanged
- **AND** a whole read of the same snapshot yields the `loopQuery`

### Requirement: A Java or Kotlin call names a declaration that the reader found

The map SHALL record a Java or Kotlin call only if the reader found the declaration of the called name: in the
resolved file itself, in a supertype that a selected file of the batch declares, or behind a Kotlin typealias. A call
found through a supertype SHALL name the supertype's file and the calling file SHALL reference that file.

#### Scenario: A method the receiver's type declares

- **WHEN** a file calls `total` on a receiver declared as `OrderService`, and `OrderService.java` declares `total`
- **THEN** the call names `total` and `OrderService.java`

#### Scenario: A method a supertype declares

- **WHEN** a file calls `logChange` on a receiver declared as `OrderService`, which extends `BaseService`, and only
  `BaseService.java` declares `logChange`
- **THEN** the call names `logChange` and `BaseService.java`
- **AND** the calling file references `BaseService.java`

#### Scenario: A method no selected file declares

- **WHEN** a Java file calls `getId()` on a Lombok entity, `save` on a repository that inherits it from a library
  interface, and `getStatus()` on a Kotlin class that declares the property `status`
- **THEN** the map records none of the three calls
- **AND** the file still references the files that declare the three receiver types

### Requirement: Kotlin aliases reach the declaration they name

A use through a Kotlin import alias SHALL be recorded under the aliased declaration's own name and file. A use through
a typealias that another file declares SHALL be recorded under the aliased declaration's name with the path of the
file that declares the alias, as a call through a re-export is. Java SHALL have no re-exports.

#### Scenario: An import alias

- **WHEN** a Kotlin file imports `com.acme.orders.OrderService as Orders` and calls `Orders.create()`
- **THEN** its entry references the file that declares `OrderService`
- **AND** the call is listed exactly as it is with no alias

#### Scenario: A typealias in another file

- **GIVEN** `Aliases.kt` declares `typealias Orders = OrderService`
- **WHEN** `Api.kt` imports `Orders` and calls its constructor
- **THEN** the entry for `Api.kt` references `Aliases.kt`
- **AND** the call names `OrderService` with the path of `Aliases.kt`

#### Scenario: A Java call

- **WHEN** a Java file calls a method of an imported class
- **THEN** the call names the file that declares the method and no call passes through a re-export

### Requirement: A receiver takes its type from a declaration

The reader SHALL type a Java or Kotlin receiver from a declaration alone: a typed field, parameter or local, a
constructor call, or the declared return type of a resolved method. A loop variable or lambda parameter SHALL take the
element type of its source. The element type SHALL pass through `stream`, `filter`, `sorted`, `distinct`, `limit`,
`sortedBy`, `take` and `asSequence`, and SHALL stop at `map` and at any other call.

#### Scenario: An untyped local from a repository method

- **GIVEN** `OrderRepository` extends `JpaRepository<Order, Long>` and declares `List<Order> findByStatus(Status s)`
- **WHEN** Kotlin code reads `val orders = orderRepository.findByStatus(status)` and then
  `for (order in orders) { order.items.size }`, where `items` is a lazy relation of `Order`
- **THEN** `order` has the type `Order` and the read of `items` yields `loopQuery`
- **AND** `val orders = orderRepository.findAll()` gives the same result

#### Scenario: A chain that keeps the element type

- **WHEN** Java code calls `orders.stream().filter(o -> o.isOpen()).sorted().forEach(o -> o.getItems().size())`
- **THEN** the lambda parameter of `forEach` has the type `Order` and the read of `getItems` yields `loopQuery`

#### Scenario: A chain that changes the element type

- **WHEN** Kotlin code calls `orders.map { it.customer }.forEach { it.orders.size }`
- **THEN** the reader gives the second `it` no type and supplies no candidate for it

#### Scenario: A receiver with no declared type

- **WHEN** a variable named `orderRepository` has no declaration that gives it a type
- **THEN** the reader supplies no candidate and records no call for its uses

### Requirement: Java and Kotlin checks use existing names

The reader SHALL supply Java and Kotlin candidates with their existing check names, subjects, paths and lines. A
candidate SHALL come from a receiver whose type the reader resolved from a declaration, never from a name alone. The
reader SHALL distinguish executable syntax from strings and comments. A candidate alone SHALL NOT establish a finding.
A Gradle build script SHALL get no candidate but a credential's. The map SHALL list the lines that register a route or
run a query.

#### Scenario: A line that looks like a route or a query

- **WHEN** a Java or Kotlin file calls `headers.get("User-Agent")`, `Paths.get("/etc/hosts")`,
  `placeOrder.execute(order)`, `app.get("/orders", list)` and `jdbcTemplate.queryForList(text)`
- **THEN** its map entry lists the `app.get` line as a route and the `queryForList` line as a query
- **AND** it lists no other line as either

#### Scenario: Model and worker bindings

- **WHEN** Spring AI, LangChain4j `ChatLanguageModel` and `ChatModel`, OpenAI, Anthropic and Bedrock runtime clients
  are called, and `@Scheduled`, `@KafkaListener` and Temporal workers are registered
- **THEN** the reader supplies `modelCall` and `workerQueue` at the respective uses
- **AND** a method or an annotation of the same name from another package supplies neither candidate

#### Scenario: Quality structure

- **WHEN** a Java method and a Kotlin function cross the existing structure thresholds
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a Java or Kotlin file is parsed
- **THEN** its text rule candidates are the `release` matches alone

#### Scenario: A build script

- **WHEN** a selection holds `build.gradle.kts` and `settings.gradle.kts` with long blocks and 600 string templates that
  open inside each other
- **THEN** both files get a map entry with no symbols, imports or calls
- **AND** neither gets a static check candidate or stops the source reader

### Requirement: Java and Kotlin database checks read relations and bounds

The reader SHALL supply `loopQuery` for a repository call or a lazy relation read inside a loop or a per-element
lambda, and `unboundedRead` for a repository or query read with no bound. A lazy relation SHALL be recognized on a
field, a getter or a Kotlin property. A relation that the query already fetched, and a read of a related entity's id
alone, SHALL stay clear.

#### Scenario: A lazy relation on a Lombok entity

- **WHEN** an `@Entity` class with Lombok's `@Getter` declares `@OneToMany private List<Item> items` and a loop calls
  `order.getItems()`
- **THEN** the database subject receives `loopQuery` at the call
- **AND** an `@ElementCollection` member and a Kotlin property with `@field:OneToMany` or `@get:OneToMany` give the
  same result

#### Scenario: A relation the query already fetched

- **WHEN** the loop's elements come from a repository method with `@EntityGraph`, or with a `@Query` whose text holds
  `JOIN FETCH`, or the relation has `@BatchSize`
- **THEN** the read of the relation yields no `loopQuery`
- **AND** such a repository method clears every relation of its rows, because the reader compares no names
- **AND** `order.getCustomer().getId()` on a lazy `@ManyToOne` yields none either

#### Scenario: Reads with no bound

- **WHEN** code calls `findAll()`, `findAll(Sort)`, `findAll(Specification)` or a derived `findByStatus` that returns
  a `List`, on a repository, with no `Pageable` or `Limit` argument
- **THEN** each call yields `unboundedRead`
- **AND** `findTop10ByStatus`, `findFirstByStatus`, a `Pageable` argument, a single-result read and a batch finder
  before a loop yield none

#### Scenario: A streamed read

- **WHEN** a reactive repository's `findAll()` returns a `Flux`
- **THEN** the call yields `unboundedRead` only if the same chain or the local that holds it ends in `collectList`,
  `collect`, `toList` or `toSet`

### Requirement: Java and Kotlin concurrency checks read real limits

The reader SHALL supply `blockingRequest` for a blocking call inside a reactive or coroutine function, and
`unboundedRead` under Concurrency and jobs for work started per element with no limit. Only a construct that limits
the work in flight SHALL clear a candidate.

#### Scenario: A blocking call in a reactive or coroutine function

- **WHEN** a function that returns `Mono` and a `suspend` function call `block()`, `Thread.sleep`, `RestTemplate` or
  JDBC
- **THEN** each yields `blockingRequest`
- **AND** a function that returns `kotlinx.coroutines.flow.Flow` counts, while one that returns
  `java.util.concurrent.Flow` does not

#### Scenario: A blocking call moved off the caller's thread

- **WHEN** the blocking call sits inside `withContext(Dispatchers.IO)`, `withContext` with an injected dispatcher,
  `launch(Dispatchers.IO)`, `async(Dispatchers.IO)`, a flow with `flowOn`, `runInterruptible`, or `Mono.fromCallable`
  subscribed on `boundedElastic`
- **THEN** the call yields no `blockingRequest`

#### Scenario: Fan-out with no limit

- **WHEN** code starts `supplyAsync` with no executor, a task on `newCachedThreadPool` or
  `newVirtualThreadPerTaskExecutor`, or a coroutine with `async` or `launch`, for each element of a collection that
  is not a literal
- **THEN** each yields `unboundedRead`, and the observation for `supplyAsync` with no executor says that the calls
  queue without limit on the shared pool
- **AND** a dispatcher from `limitedParallelism` clears nothing

#### Scenario: Fan-out with a real limit

- **WHEN** the per-element work holds a `Semaphore`, runs on a fixed pool passed as the executor, or runs in chunks
  whose `awaitAll` sits inside the per-chunk loop
- **THEN** the fan-out yields no candidate
- **AND** chunks that are all started before any is awaited still yield one

### Requirement: Java and Kotlin Security checks treat constants as literals

The reader SHALL supply the existing Security checks for Java and Kotlin operations whose operand can change. A
literal and a compile-time constant, a Java `static final` field or a Kotlin `const val` with a literal value, SHALL
stay clear. Secret evidence SHALL stay redacted.

#### Scenario: A query built from a value

- **WHEN** SQL built by concatenation, a format call or a Kotlin string template reaches `Statement.executeQuery`,
  `executeUpdate`, `Connection.prepareCall`, `NamedParameterJdbcTemplate`, `JdbcClient.sql`, `createNativeQuery`, or
  Android's `rawQuery` or `execSQL`
- **THEN** each yields `rawQuery`

#### Scenario: A query built from constants

- **WHEN** the SQL is a literal joined with a `static final` field or a `const val` that holds a literal
- **THEN** the call yields no `rawQuery`

#### Scenario: Other operations

- **WHEN** a request value reaches `ProcessBuilder`, `Paths.get`, a `WebClient` URL and `ScriptEngine.eval`
- **THEN** Security identifies each with the applicable existing check
- **AND** the same calls with literal operands stay clear

### Requirement: Java and Kotlin package uses and build rows come from the source reader

For Tech Stack the source reader SHALL return each use of a class and the calls of an imported Kotlin function from a
package outside the selection, with file, line, bound name, imported name and API. It SHALL return the rows of the Maven
and Gradle files with their lines. A platform name and a name behind a wildcard import SHALL NOT be a package use. A
declaration whose coordinate the file computes SHALL be returned as unreadable with its line, never guessed.

#### Scenario: A class from a library

- **WHEN** a Java file imports `com.fasterxml.jackson.databind.ObjectMapper` and calls `readValue` on a field of that
  type
- **THEN** the result holds one use with the imported name `com.fasterxml.jackson.databind.ObjectMapper`, the bound
  name `ObjectMapper` and the api `readValue` at that line

#### Scenario: A Kotlin import alias

- **WHEN** a Kotlin file imports `okhttp3.OkHttpClient as Http` and constructs `Http` twice
- **THEN** the result holds exactly those two uses under the name `Http`

#### Scenario: An imported extension function

- **WHEN** a Kotlin file imports `okhttp3.MediaType.Companion.toMediaType` and its one call of that name is
  `"application/json".toMediaType()`
- **THEN** the result holds one use of that function with the api `toMediaType` at that line

#### Scenario: An imported function name that several calls share

- **WHEN** a Kotlin file imports `kotlinx.coroutines.flow.map` and calls `map` on a `Flow` and on a list
- **THEN** the call on the `Flow` is a use of that class and the call on the list is no package use

#### Scenario: A name behind a wildcard import

- **WHEN** a file imports `org.springframework.jdbc.core.*` and calls a method of `JdbcTemplate`
- **THEN** the result holds no package use for the call

#### Scenario: A project class of the same simple name

- **WHEN** a selected file declares its own `ObjectMapper` and another file of that package uses it
- **THEN** that use is no use of a library package

#### Scenario: A platform name

- **WHEN** a file imports `java.util.List`, `jdk.jfr.Event` and `kotlin.collections.ArrayDeque`
- **THEN** the result holds no package use for the three imports

#### Scenario: A Maven POM

- **WHEN** a `pom.xml` declares a parent with a `relativePath`, two modules, a property, a dependency whose version is
  `${jackson.version}`, a managed dependency and a managed entry with the scope `import`
- **THEN** the result holds each row with its line, its scope, its type and its version as written

#### Scenario: A Gradle build in either DSL

- **WHEN** a `build.gradle` and a `build.gradle.kts` declare the same dependencies in string notation, in map
  notation, through `platform(...)`, through `project(...)` and through a `libs.` accessor
- **THEN** both files give the same rows, each with its configuration and line

#### Scenario: Plugins, Spring BOMs and the Java release

- **WHEN** a build file applies `alias(libs.plugins.spring.boot)`, declares
  `platform(SpringBootPlugin.BOM_COORDINATES)`, imports a `mavenBom` with a `bomProperty`, sets
  `ext["jackson-bom.version"]` and sets `java.toolchain.languageVersion`
- **THEN** the result holds the plugin accessor, the Spring Boot BOM row, the import with its property, the constant
  and the Java release, each with its line

#### Scenario: Versions that a build file sets for other dependencies

- **WHEN** a `subprojects` block applies a plugin with `apply plugin:` and manages versions with `constraints`,
  `dependency` and `dependencySet`
- **THEN** the result holds the plugin and each managed version with its line and the block it applies to
- **AND** no managed version is a dependency

#### Scenario: A version catalog

- **WHEN** `gradle/libs.versions.toml` declares versions, libraries that name a `version.ref`, a bundle and a
  `[plugins]` entry
- **THEN** the result holds each alias with its coordinate or plugin id, its version reference and its line

#### Scenario: A declaration built at build time

- **WHEN** a Gradle file declares a dependency through a value that the file computes
- **THEN** the row is unreadable with its file and line and holds no guessed coordinate

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds Java and Kotlin files and their build files
- **THEN** the result holds neither package uses nor dependency rows

### Requirement: The Java and Kotlin grammars stay inside the build and read limits

The source reader with both grammars SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile Java or
Kotlin file SHALL NOT end the read of the files beside it.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with both grammars
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A deeply nested file

- **WHEN** a Kotlin file nests blocks thousands of levels deep, or a version catalog nests its tables as deep as the
  TOML parser accepts
- **THEN** the reader ends with no stack overflow
- **AND** every other file of the batch is mapped
