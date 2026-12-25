# Design

## Context

See `proposal.md` for why. This document settles how.

What the code did before this change:

- `crates/source-reader/src/language.rs` names `.cs` files `csharp` and reads them as lines.
- `jvm_syntax` holds a reader for Java, a reader for Kotlin and about 370 KB of code that joins files by the declared
  types of their values. No type of that code depends on the Java virtual machine except by name.
- `redactInspectionModelFiles.ts` is the one function that every model's view of the files goes through. It gives
  private package servers a placeholder and masks the passwords of a `nuget.config`. It looks for no key in a command.
- A split read is rare. It happens only after the reader failed on a whole batch, and its batches see each other's paths
  and not each other's text.

What was measured for this design, on 19 public C# repositories with 56,343 files and 454 MB:

| Fact | Value | Effect |
| --- | --- | --- |
| Files with a parse error, `tree-sitter-c-sharp` 0.24.0 | 1.40 in 100 | Inside Java's bar of 2 in 100 |
| The same for 0.25.0 | 0.90 in 100 | It reads C# 14 and its parser file is 10 MB smaller |
| Parse speed in the container | 8.4 to 9.1 MB/s, Java 17.3 | C# is the slowest language, so the walk must be cheap |
| Files whose name names none of their types | 3,716 of 56,343 | A type needs a table of declarations, not a path |
| Files with more than one namespace | 252 | One lookup list for each file is enough |
| Partial types with only one part in the repository | 7,783 of 10,200 | A member that no part declares is unknown, not absent |
| Projects that reference a test SDK and sit in no folder with a test name | 5 of 139 | A few project files must be read before the selection |
| Files that a folder name leaves out by mistake | 135 of 56,343, all below a project | `Design`, `Specs`, `Evals` and `Build` are namespaces |

Constraints that shape every decision:

- CI's `source-reader` job builds and publishes the binary. The Dockerfile gains no build step.
- `INSPECTION_MAP_VERSION` stays at 2.
- An Inspection never fails fast. A gap lowers coverage and has a reason.
- A private repository's package names stay inside the system without independent proof that they are public.
- Paid evals share one spend record limited by `INSPECTION_EVAL_LIMIT_DOLLARS=60`.
- No real-repository Inspection starts in this change.

## Goals / Non-Goals

**Goals:**

- No model reads a password or a key that a .NET build file holds in a command or a property.
- A C# candidate comes from a type that the reader resolved. Decisions 10 and 11 name the few calls that count by their
  name alone.
- A Topic with no `.cs` file keeps its read baseline.
- One link step serves Java, Kotlin and C#. A later language adds a reader and its name rules.

**Non-Goals:**

- Type inference. Decision 9 lists the steps past declared types.
- Callers that reach a changed class only through an interface it implements. Java and TypeScript have the same limit,
  and .NET projects meet it more often, because the service container hands out interfaces.
- F# and Visual Basic source. XAML and Razor files are read as text.
- Reachability checks for C#, XML external entities and security advisories of packages. No language has the last two.

## Decisions

### 1. A private server in a .NET file gets the shared placeholder

`add-php-inspection-support` brought the placeholders for private package servers. One function replaces a private
address, one table names the package files, and a finding keeps the real names in an encrypted column. That function
reads `nuget.config` in any letter case, project, `.props` and `.targets` files, `packages.config`, `packages.lock.json`
and `global.json` already. So C# adds no rule for addresses, and the package rows of a private repository go through the
same function.

### 2. A .NET build file can hold a credential in a command

A project file runs commands, and some of them hold a key. For every kind a model reads these values masked:

| Where the value stands | Example |
| --- | --- |
| After an option of a NuGet command | `dotnet nuget push app.nupkg -k KEY`, `nuget setapikey KEY`, `dotnet nuget add source URL -u ci -p PASSWORD` |
| After an option of another command that signs, sends or seeds | `signtool sign /p PASSWORD`, `curl -u ci:PASSWORD`, `sqlcmd -P PASSWORD` |
| In a property, an attribute or a variable whose name says so | `<NuGetApiKey>KEY</NuGetApiKey>`, `ApiKey="KEY"`, `EnvironmentVariables="FEED_TOKEN=KEY"` |

A reference such as `$(NuGetApiKey)`, `%NUGET_TOKEN%` or `$env:NUGET_KEY` stays, and so does a placeholder such as
`your-password-here`. A text with a digit of its own counts as a credential even if it holds a word such as `example`,
because a real password can hold that word too.

Performance also masks the secrets of settings in the stored snapshot, before an excerpt or a film shows a line. That
rule covers `.config`, `.props`, `.targets` and project files.

### 3. `tree-sitter-c-sharp` 0.25.0 is a direct dependency

`ast-grep-language` can ship the C# grammar only at 0.24, and two versions of one grammar can't be linked together. The
crate therefore names 0.25.0 itself.

| | 0.24.0 | 0.25.0 |
| --- | --- | --- |
| Files with a parse error | 790 of 56,343 | 505 |
| Generated parser | 38.3 MB | 28.1 MB |
| Peak memory of a probe build | 583 MB | 453 MB |
| Probe binary | 8.0 MB | 6.1 MB |
| `extension` blocks of C# 14 | No | Yes |

`SyntaxLanguage` gains `to_parser_language`, the name that PHP uses for the same need. `to_ast_grep_language` returns
nothing for C#, so an ast-grep rule for C# can't be written by accident and matched against another language. No
ast-grep rule reads a language of the link step.

493 of the 505 files use `async` as the name of a value. The reader parses such a file a second time with that name
replaced, and 12 files keep an error.

A file with a syntax error is still mapped. The bars are Java's: a clean build with tests inside the CI job's limit of
30 minutes, build memory below 5 GiB, and at most 2 files in 100 with an error. The first push proves the CI time.

### 4. The reader aims at 45 seconds and stays inside 402.7 MB

This is the largest technical risk. A scaled Java and Kotlin read takes 42.5 of the 45 seconds, and half of it is
parsing. C# parses at half of Java's speed. The finished reader needs less time than planned for each part:

| Part of a C# read | Planned seconds | Measured seconds |
| --- | ---: | ---: |
| Parser, with mimalloc | 29 | 20.1 |
| Walk and symbols, where Java's take 13 | 6 | 4.3 |
| Stream, file hash and release check | 4 | 0.4 |
| Link step and rules, with the result's text | 6 | 4.8 |
| The reader alone | 45 | 29.6 |
| Two slots in one worker | not planned | 11.2 |
| A Performance read in the benchmark, the median of three runs | 45 | 40.8 |

The reader alone took 29.6 seconds for 345 MB in the benchmark's container. Its seconds are split over the four parts by
the shares of a profile of the same read on macOS, because the container has no profiler. The last part is the time in
which both slots share one worker's main thread: one slot's reader waits while the other slot prepares its input, reads
its result or runs its checks. The finished reader took 39.1 seconds in the same benchmark.

1. **One cursor.** The C# walk moves through the tree once. It matches a node by its number and not by its name, keeps
   the children it needs on a stack, and lists symbols, map lines and facts in the same walk. Java's walk spends most of
   its time on a new cursor for each child and on comparing names.
2. **What PHP brought.** The parser takes its memory from mimalloc, which saves about 10% of Java's whole read. The
   release check leaves a file early if it holds no deployment word.

The size, the two slots and the memory limit do not move. Java's and Kotlin's own walks stay as they are, because they
are live and fit.

*Rejected:* a memory pool that gives the parser one block of 1 MB for each file. It saved 24% of a Java read on the Mac,
10% in the container and 2 to 4% of the benchmark of every language. mimalloc gives as much, and nobody has to prove how
long a block lives. *Rejected:* clang in place of gcc, which gained nothing, and a build tuned with a recorded profile,
which gained 2%.

### 5. Java, Kotlin and C# share one link step

```text
file ──parse──▶ tree ──one walk──▶ symbols and map lines
                                └▶ packed facts ──▶ link step ──▶ references, calls, candidates, package uses
```

| Module | Holds |
| --- | --- |
| `name_table.rs`, `packed_numbers.rs`, `type_ref.rs`, `linked_checks.rs` | The shared names, the number packing, the reference to a type and the operation lists of the rules, at the crate root, where PHP uses them too |
| `repository_map/linked_results.rs` | What a link found, written into each file's reading. PHP shares it too |
| `typed_languages/` | The facts, the table of declared names and types, value types, file links, and the checks and package uses of Java and Kotlin |
| `jvm_syntax/` | The readers of Java and Kotlin, their name rules and their rule files |
| `csharp_syntax/` | The reader of C#, its name rules, its declaration scanner, its Performance and Security checks and its package uses |
| `import_resolver/dotnet_projects.rs` | The projects of a repository |

The reader links the C# files in one run and the Java and Kotlin files in another, so names of two platforms never meet.

*Rejected:* a second copy of the link step, because every later fix would need two edits. *Rejected:* C# inside
`jvm_syntax`, because the name would be wrong for it and for Swift.

### 6. Symbols name what a finding cites

| Declaration | Kind |
| --- | --- |
| Class, record | `class` |
| Struct, record struct | `struct` |
| Interface | `interface` |
| Enum | `enum` |
| Delegate | `type` |
| Method, constructor, operator, and a property, indexer or event with a body | `method` |
| Local function, and `Program` for the top-level statements of a file | `function` |

The container is the name of the type around the member, as in Java and Kotlin. A range starts at the first leading
comment or attribute and ends with the last line. A type at the top of a file is exported unless it is `file` local. A
nested type or a member is exported unless it is `private` or has no modifier, and an interface's members always are.
Each part of a partial type is a symbol of its own file.

### 7. A project is the nearest project file, and its usings are one list

- **Ownership.** A folder with a `.csproj` owns the files below it, up to the next project. A file that no project owns
  belongs to the first project that compiles it through a `Compile` item or a shared project. Any other file, as in
  Unity, has no project.
- **References.** `ProjectReference` items are the edges, and they reach through each other. A path can use
  `$(MSBuildThisFileDirectory)`, `$(MSBuildProjectDirectory)`, `$(SolutionDir)` from the `.sln` or `.slnx` file, and a
  simple property of the project or of the nearest `Directory.Build.props`.
- **The project's usings.** `global using` directives, `<Using>` items, and the implicit usings of the SDK if
  `ImplicitUsings` is on in the project or in `Directory.Build.props`. The reader holds the fixed list of each SDK. It
  does not read `obj/`. A package can add usings through its own build files. The reader holds those of .NET MAUI, the
  Aspire app host, NServiceBus, ReactiveUI, Sentry and Umbraco, which the build files of the packages of decision 17
  name.
- **Two declarations of one name.** The file's own project wins, then the projects it references. Otherwise the name
  gives references to each of at most eight files and no call. A name that one selected file alone declares resolves
  wherever that file sits.

To resolve names, the reader evaluates no condition of a project file. An item with a condition counts, because it holds
in some build. A path that a function computes leads nowhere, `GetPathOfFileAbove` excepted. A `ProjectReference` with a
wildcard leads to each project that it matches. `$(RepoRoot)` with no plain value is the root of the repository. A
property that names itself adds to its earlier value. An `<Import>` with an `Sdk` adds that SDK's usings.

### 8. A type resolves through one table of declared names

**The table.** `DeclaredNames` maps a namespace and a name to the files that declare it. While the files are read, each
one adds its types and extension methods. Java and Kotlin fill the same table, so a whole read pays nothing new, and
Swift can fill it later. A generic type is stored with its number of type parameters, so `Result` and `Result<T>` stay
two types.

**The order.** The compiler's own:

1. Type parameters, then the types nested in the current type and in its base types.
2. Each enclosing namespace, from the inner to the outer, and the types with no namespace last. At each level the
   aliases and usings written inside that namespace come right after it.
3. The file's aliases and usings together with the project's usings, `using static` included.

Two usings that both supply a name leave it unresolved. A dotted name is tried from each enclosing namespace, then as a
full name. A using inside a namespace can name another one by its end, such as `using Billing` inside `Acme.Visits`, and
a `using static` there a type. `global::` starts at the full name. A name behind an `extern alias` stays unresolved. In
the 252 files with several namespaces, a name is looked up in all of them side by side. If the project and its
references declare no such name, the same search takes every file.

**Types from outside.** A C# file does not say which using supplies a name. The reader therefore knows the types that
its rules and the package table of decision 17 name. An outside name resolves to a known type only if the type's
namespace is visible in the file and no other known type fits. A type that only an older release of a package has comes
after the others. The types of a package that only an older release of another package brings in come last. Every other
written type is kept under its written name, so the reader still knows that a value comes from outside the repository.

**A split read.** Its batches need the types of files that they don't hold. The pipeline sends the other selected `.cs`
files too and lists them in an optional request field, `declarationPaths`. A scanner finds their namespaces, types,
extension methods and global usings without parsing. It skips strings and comments and reads each character once, so a
file that broke the parser can't break the scan. In all 56,331 public files that parse with no error it finds the same
names as the parser. The field names no language, so Swift can use it. A healthy read never sends it.

A name outside the batch gives a reference and no call. The reader knows no member of such a type. A value that comes
from one is therefore unknown, and no check says anything about it. A query one method down counts if at least half of
the methods that can run have one. Each type outside the batch counts as one more method with no query, because it can
implement the called method.

**The second whole read.** A split finds the files that fail. `readAvailableSource.ts` then reads all other files
together once more, for every language, and keeps the batches only if this read fails. The reader scans the failing C#
file for its types, so a name in it never leads to another type of the same name. The 19 public repositories show what
each read keeps. No read gave a lead that the whole read does not give.

| Kept of a whole read | 2 batches | 16 batches | Second whole read, one file unread |
| --- | --- | --- | --- |
| References | 97% | 95% | Nearly 100% |
| Performance leads | 50% | 27% | 98% |
| Security leads | 94% | 89% | Nearly 100% |

**The time of a split.** A file that always runs out of time costs one read of 90 seconds for each half that holds it,
about 25 minutes in the largest selection. A split ends once its failed reads have taken an hour in all, so crafted
files can't hold a worker's slot. Each batch that still waits is read once and named as unread if it fails. The rule
holds for every language.

| Cost of the scan | Value |
| --- | --- |
| Whole read | None |
| Batch of a split read | At most 1.2 seconds and 117 MB for the other files of a selection of 345 MB, on a Mac |

**Partial types.** Parts with one full name in one project are one type, at most 64 files. Each part references the
others. A type of 64 parts or more is generated code, so its files reference only the first eight parts. A call lands on
the part that declares the member. A member that no part declares is unknown, because a source generator, XAML, Razor or
Windows Forms can hold a part that the repository doesn't.

**Limits.** A small crafted repository could make one name ask every type of the read. Each search therefore has one
limit for all of its steps together. 182 kinds of crafted files showed which searches need one. A read of 1 MB of them
takes at most about five seconds on a Mac. Two kinds take longer, because the grammar itself needs ten seconds for them.
The reader ends such a parse and lists the file as unread. One of the two, thousands of open `a < b <`, also takes the
grammar to the reader's memory limit with 50 KB. That read is split, and the file is unread too.

| Search | Limit | Most in one public repository |
| --- | --- | --- |
| Parts of one dotted name | 32 | 8 |
| Namespaces around one place of the code | 32 | 12 |
| `using static` lines that a file sees | 32 | 6 |
| Usings of namespaces that a file sees | 256 | 271 in one file, 188 in the next |
| Types around the code that a name is looked up in | 128 | Not counted |
| Parts of all base types together | 64 | Not counted |
| Base types of a type that no file declares | 64 | Not counted |
| Extension methods compared for one call | 256 | 62 |
| Types asked for the called methods of the whole read | 1,000,000 | 11,374 |

### 9. Values take their types from declarations

A receiver's type comes from a parameter, a field, a property, a local with a written type, `new`, a cast, a pattern or
the return type of a found method. `var` takes the type of its value. The steps past that:

- **Tasks.** `Task<T>` and `ValueTask<T>` count as `T` with a mark, and `await` removes the mark. A call to an outside
  method whose name ends in `Async` counts as a task.
- **Collections.** An element of a list, an array, a `DbSet<T>` or an `IQueryable<T>` has the type `T`, in `foreach`, in
  a LINQ lambda and in a query expression.
- **Type arguments.** `GetRequiredService<T>()`, `Set<T>()` and the calls that a rule file lists return `T` or a
  collection of `T`. `CreateDbContext()` on an `IDbContextFactory<T>` returns `T`.
- **Type parameters.** What a member of a generic type declares as `T` has the type that the value holds. Inside the
  type, a value of the type `T` has the type of its first constraint, as in `where T : DbContext`.
- **Names called `async`.** The grammar takes the word for a modifier and loses the type around it. A file with a parse
  error is parsed once more with such a value renamed.
- **Extension methods.** The nearest namespace with a method that fits decides. A method fits if it takes the number of
  arguments and extends the value's type. If methods in two files fit, the call gives references to at most eight files
  and no call. A common name, such as `Where` or `Add`, needs a value of a known type. `extension` blocks count too, and
  a property of such a block gives the read value its type. A call on the name of a type, as in
  `string.IsNullOrEmpty(name)`, gets no extension method.

Compared with Microsoft's compiler on 18 public repositories, 1,216 of about 203,000 calls lead to a wrong file. Four
forms stay without a link, because a call with no link is better than a wrong one: the lambdas of fluent builders,
`new()` with no type name, a property that holds a delegate, and overloads that only an argument's type tells apart.

At most 200 calls are kept for each file. Reading a property is no call. A call through an interface is recorded on the
interface's file. If `VisitService` changes, an incremental read brings in `IVisitService` and the registration in
`Program.cs`, and not the controller that calls the interface. A test pins this, and the docs name it.

### 10. Performance rules read queries, tasks and clients

Every operation is a full type name in `rules/performance/csharp/operations.yml`. The check names are the ones of the
other languages. Each type in the C# rule files exists in .NET or in a released package. The database lists hold the
plain form of a name, and the reader adds its `Async` twin. The other lists name both forms.

| Check | A lead | Clear |
| --- | --- | --- |
| `loopQuery` | A query that runs once for each row: an EF Core or EF6 operator that runs it, `SaveChanges`, a load of an `Entry`'s collection, Dapper, ADO.NET or a package below inside a loop, a LINQ lambda or a parallel body. A call of a method that runs one. A lazy navigation read, if the project turns lazy loading on | A loop over a list of a fixed size, `Include`, a split query, a projection inside one query, one query with `Contains`, a loop with no rows, a migration |
| `unboundedRead` of rows | `ToList`, `ToArray`, `ToDictionary` and their async forms on an `IQueryable` whose chain has no limit. A Dapper read of constant SQL with no limit | `Take` before the read, `First`, `Single`, `Find`, a count, `await foreach` over the query |
| `unboundedRead` of work | `Task.WhenAll` or `Parallel.ForEach` over a list that can grow, `Task.Run` in a loop | A list of a fixed size, `SemaphoreSlim`, `Chunk`, `MaxDegreeOfParallelism`, `Parallel.ForEachAsync` |
| `blockingRequest` | `.Result`, `.Wait()`, `GetAwaiter().GetResult()` and `Task.WaitAll` on a task, `Thread.Sleep` in a request, a new `HttpClient` for each call | A task that was awaited before, startup code, `Main`, a static client, `IHttpClientFactory` |
| `modelCall` | A call on a client of Semantic Kernel, OpenAI, Azure OpenAI, Microsoft.Extensions.AI, Microsoft Agent Framework, Anthropic, Bedrock or Google | Creating the client |
| `workerQueue` | Registering a hosted service, Hangfire, MassTransit, Temporal, Quartz or an Azure Functions trigger | Enqueuing a job |

- **Lazy loading** counts only if a file of the read calls `UseLazyLoadingProxies`, if the type has an `ILazyLoader`, or
  if the property is `virtual` in a project that uses EF6. If the reader can follow the row's query, the includes of
  that query decide. A row from a parameter, a property or a return value counts as loaded with every navigation that
  its own file loads anywhere, in `Include`, `ThenInclude`, `Reference`, `Collection` or the text of an include. A row
  that a method of the repository returns also counts as loaded with what the queries of that method include.
- **A limit** has to belong to the query that runs. `ToList` on a list in memory is no query, and a `Take` after
  `ToList` is no limit. `AsEnumerable().ToList()` still loads the table. A `Take` inside an `Include` or a projection
  limits no outer row. The rule follows a query through local variables, up to 32 calls, and `query = query.Take(20)`
  limits a variable that already had a value.
- **Packages whose own classes run queries** count by name: ASP.NET Core Identity, the MongoDB driver, ABP's
  repositories, Ardalis.Specification, Dapper with Dapper.Contrib, Dapper.SimpleCRUD, DapperExtensions, Dommel and
  Dapper.FastCrud, NHibernate, LINQ to DB, LINQ to SQL, PetaPoco, NPoco, RepoDb, FreeSql, SqlKata, OrmLite, SqlSugar,
  YesSql, LiteDB, sqlite-net, Marten, RavenDB, Cosmos DB, DynamoDB, Azure Tables, Cassandra, Couchbase, Firestore,
  Neo4j, Elasticsearch and the packages for bulk copies. A type of the repository that extends one of their types counts
  as that type. ABP's `InsertAsync`, `UpdateAsync` and `DeleteAsync` of an entity count only with `autoSave: true`,
  because the unit of work saves the others at once.
- **Helpers of the app** hide the queries of many older apps. A method of the repository counts if its name is that of a
  database command, such as `ExecuteNonQuery`, if it calls such a helper, or if a call gives it the text of a query.
  Eight helpers in a row are followed.
- **A class that no rule lists** counts by the name of a database command, by the text of a query in the first argument,
  or by a verb such as `Get` on a connection or on a generic `…Repository`. That finds the queries of private packages.
- **A library that the repository keeps as source** keeps its rules, because its names count by namespace too. Its calls
  of itself give no lead of a model call, a worker or a Security check.
- **Designer files** of LINQ to SQL and the older Entity Framework declare a relation with an attribute or read it with
  `GetRelatedCollection` or `GetRelatedReference`. Such a relation loads on its first read.
- **The map's `queries`** hold the line of every query that these rules find if the read is for Performance. The map of
  another kind holds the calls that `repositoryMap.yml` names.
- **A loop with no rows** runs its query once for a round and not for a row, so it stays clear: `while (true)`, a loop
  until cancellation or a time, a timer, the messages of a queue, a loop that tries again, a loop over batches or
  chunks, and a `while` or a `do` whose condition asks `Any`, `Exists`, `Count` or their async forms to find a free
  name.
- **A subquery** is no query of its own. A synchronous query inside a lambda counts only if a declaration shows that the
  lambda runs over a list in memory.
- **A migration** gets no `loopQuery` and no `unboundedRead` of rows, because a migration that has run can't be changed.
  A type that extends a listed migration type counts. So does a file named `Migration.cs` or `Migrations.cs`, and each
  file below a folder with one of these words in its name, such as `ManualMigrations`.
- **A short list** limits a fan-out: a list that the code writes out, the registered services of an interface, and a
  number of parts that the code or its settings choose, such as the processor count.
- **A task that is done** blocks nothing: one that was awaited, also in a list, and one that the code asked for
  `IsCompleted` or `Status` before the wait.
- **A new controller** serves each request, so a client that its constructor creates counts. A client that a field keeps
  counts nowhere else.
- **The release check** skips its two path conditions for `.cs`, `.cshtml`, `.csproj` and `.razor` files, because
  `Deployment/` is a namespace there.
- **A client for each call** uses `blockingRequest` with the subject `hotPathIo`, because no language has a check of its
  own for it.

**A query one method down.** Most C# apps keep their queries in repositories and services. `loopQuery` also marks a call
in a loop if the called method of the repository runs a query itself. Measured with Roslyn on public apps, without tests
and migrations:

| App | Query in the loop itself | One method down |
| --- | --- | --- |
| bitwarden-server | 12 | 54 |
| TrashMob | 9 | 63 |
| Kavita | 45 | 58 |
| NuGetGallery | 14 | 41 |
| BTCPay Server | 6 | 23 |
| Jellyfin | 27 | 12 |
| SimplCommerce | 7 | 11 |

About 9 in 10 of 140 such lines are real. Two methods down would add about as many again with more noise, so the rule
stops at one.

1. The loop is a `foreach`, a `for`, a LINQ lambda over a list in memory or a `Parallel` body. A `while` or a `do`
   doesn't count, because job loops and paging look the same. A loop over a list of a fixed size stays clear.
2. The called method runs a listed query in its own body. A query inside a closure doesn't count, because the method can
   return the closure or give it to a cache. A closure counts if a list call takes it, or a call with the word
   `Connection`, `Execute`, `Retry`, `Run` or `Transaction` in its name, because those run it at once.
3. A method that uses an `IMemoryCache`, an `IDistributedCache`, a `HybridCache` or a member with `cache` in its name
   doesn't count. One that only changes the cache, with a call such as `Remove` or `SetAsync`, does.
4. An interface's, an abstract or a virtual method counts if at least half of the methods that can run for the value's
   type run a query. That keeps a repository with two databases and drops a dispatcher such as `step.RunAsync()`.
5. The lead has the line of the called name in the loop, and names the file and the line of the query.

The part that resolves the calls after the last file is shared with PHP and names no language.

**Leads read by hand.** The rules ran on the 19 public repositories of the context, without their tests. A random sample
of each check was read beside its code. The rules then changed until they cleared the wrong leads of the sample. "Wrong"
counts the ones that stay. 1,037 of the `workerQueue` leads are jobs in Quartz's own source.

| Check | Leads | Read | Wrong | Arguable |
| --- | --- | --- | --- | --- |
| `loopQuery` in the loop itself | 117 | 95 | 0 | 6 |
| `loopQuery` one method down | 175 | 118 | 0 | a few, not counted |
| `unboundedRead` | 882 | 40 | 1 | 6 |
| `blockingRequest` | 51 | 32 | 0 | 0 |
| `modelCall` | 97 | 32 | 0 | 0 |
| `workerQueue` | 1,179 | 45 | 0 | 0 |

These causes stay, because the code that would clear them costs more than the leads do:

- Rows that a list of ids limits, as in `Where(visit => ids.Contains(visit.Id)).ToListAsync()`. This is most of the
  arguable `unboundedRead` leads. The model sees the list and decides.
- `Enumerable.Range(0, concurrencyLimit)`, if the number is a parameter.
- A loop that goes on as long as its last batch was full, one over the levels of a tree, and one that makes its chunks
  inside a `SelectMany`.

These queries get no lead: `Entry(...).Collection(...).Query()`, an inner `foreach` over a table property, a query in a
callback that a call in the loop takes, a query on a typed lambda parameter, as in `Execute(db => db.Orders…)`, and one
that a helper runs whose names say nothing. Redis, NHibernate's `Future` and the bulk calls of Elasticsearch are left
out, because they add noise.

### 11. Security rules need a value that can change

| Check | Operations |
| --- | --- |
| `rawQuery` | The raw SQL calls of both Entity Frameworks, the commands and adapters of ADO.NET, Dapper, and the raw queries of the packages in decision 10. Also a helper of the app that gets the text of a query, if its name holds a word such as `Query` or `Execute` |
| `shellCommand` | `Process` and `ProcessStartInfo`, PowerShell, SSH.NET, CliWrap and SimpleExec |
| `dynamicCode` | `CSharpScript`, `Assembly.Load` and its variants, CodeDom, RazorEngine, script engines such as Jint and ClearScript, a type that a request names, and serializers that build any type, such as `BinaryFormatter` |
| `rawHtml` | `HtmlString`, `MarkupString`, `Html.Raw`, `AppendHtml`, `Response.Write`, the controls of a WebForms page, and a result whose type is `text/html`. A text rule reads the pages |
| `fileSystemPath` | `File`, `Directory`, a stream or a file result on a path, uploads, archives, `System.IO.Abstractions`, ImageSharp, SkiaSharp and the readers and writers of XML |
| `requestUrl` | `HttpClient`, `HttpRequestMessage`, `WebClient`, `WebRequest`, RestSharp and Flurl, and a socket whose address a request names |

A value can change if a part of it can. The walk keeps each part of a joined or a formatted text, each value that a
branch can give a name, and what a lambda or a function of the file returns. These rules decide about a part:

- **Fixed:** a literal, a constant, `nameof`, a number, a date, a `Guid`, an enum, a count, the key of a row, a setting,
  a value picked from a fixed list, and a function of the file that returns only fixed values. A method that a subclass
  can override has no fixed result.
- **A setting** is a value of the configuration, or of a type whose name says config, options or settings if the app
  keeps it: a static member, `IOptions<T>` or a parameter of a constructor. A method's parameter and a loaded row of
  such a type can change.
- **Filled later:** a list, an array, a text or a member holds everything that the code puts into it, wherever that code
  stands: `Add`, `list[i] = text`, `text += part` and `StringBuilder.Append`, also on a list inside another list. A call
  that gets a new list, builder, buffer, stream or object can fill it with its other arguments, as in
  `AddFilters(filters, name)` and `file.CopyToAsync(memory)`.
- **Set in a branch:** `if (sort == null) sort = "name"` keeps the value from before the branch, because a default makes
  nothing safe.
- **Loaded:** a row of a database can hold anything, and so can an object of the repository that a call returns, such as
  `store.Find(id).Note`. A call that only names a service, such as `services.Get<IClock>()`, and one that makes its
  object from literals load nothing.
- **Written into a name:** a name after `out` holds what the call writes, and one after `ref` its own value too.
  `Uri.TryCreate(text, kind, out var url)` keeps the host of `text`.
- **Parameters:** `FromSql`, `FromSqlInterpolated`, `ExecuteSql` and EF Core's `SqlQuery` make a parameter of each value
  and are clear. The older Entity Framework puts the values of `SqlQuery` into the text, so it counts. The
  `ExecuteSqlCommand($"…")` of Entity Framework Core 2 makes parameters too, but gives a lead, because the older version
  has a method of that name that does not.
- **Tables:** a name such as `tableName` or `_tablePrefix` holds a name that the app chose. A local name that is `table`
  alone can hold anything.
- **Paths:** a fixed file name in a folder that can change is clear. `Path.GetFileName` clears a value, unless a visitor
  named the file. So does a call whose name says that it cleans, such as `SanitizeFileName`, and one that takes the
  invalid characters of a file name out. The names in an archive always count.
- **Addresses:** only a host that can change counts, also one that code writes into a `UriBuilder`. A call that adds a
  path or a header keeps the host of the address that it is on, as Flurl's calls do. A setting with more text after it
  stays fixed. An `IPAddress` that a visitor names is such a host too, and it is clear in every other check.
- **Commands:** a list of arguments keeps each value apart, so it counts only behind the name of a shell, as in
  `Process.Start("/bin/bash", ["-c", command])`. The name can be in capital letters, as in `CMD.EXE`.
- **Results:** `Content(text, type)`, `ContentResult`, `StringContent` and `Results.Text` write any kind of text, so
  they count only if the code names `text/html`, as a text or as a constant. `LiteralControl` and the `Content(text)` of
  MVC 5 write HTML by default.
- **Services:** a text from a service that the class keeps or gets in its constructor is the app's own for a path, an
  address and a command. For SQL, markup and code it isn't.
- **Markup:** encoded and sanitized values are clear, and so are translations, tag helpers and the JSON of
  `System.Text.Json`.

A lead says so if its value comes straight from a visitor: the request, an upload, a bound property, an input of a
WebForms page, or an argument of a controller, a hub, a page handler, a route, a gRPC service, a message consumer or an
Azure Function. `Request`, `User`, `HttpContext` and similar names count also in a class whose base no file and no rule
names. Those leads come first in the prompt.

A text rule finds what a page writes with no encoding: `@Html.Raw(...)`, `new HtmlString(...)` and `(MarkupString)` in
Razor files, `<%= %>` and `<%# %>` in `.aspx`, `.ascx` and `.master` files. Comments, encoded values, resource texts and
control ids are clear. Each raw output of a line counts on its own, in the templates of PHP too. An output that joins an
encoded value with a raw one counts, and so does a value inside an attribute that is escaped for a script. A call after
an escape can take the escape back, so an encoded value stays clear only if each later call writes whole tags other than
a script's, or no markup.

**Measured.** Five public apps hold 39 known holes that these checks can see. The rules find 38. The last one uses a
path a few lines below its lead. The 19 public repositories of the context, without their tests, give 1,696
`fileSystemPath`, 310 `rawHtml`, 266 `rawQuery`, 166 `requestUrl`, 110 `shellCommand` and 47 `dynamicCode` leads. The
prompt takes at most 100 of a subject. A Security read of 345 MB takes 34.7 seconds, less than a Performance read.

**Limits.** A member between two pairs of inner braces is not read. An `out var count` of a method of the app counts as
a text, also if the method writes a number. A route handler in another file than its route is not known as one. The
place of an encoded value in the markup is not read, so one in an `href` or a script is clear. XML external entities,
LDAP filters and XPath have no check in any language, and the docs say so.

### 12. The other places that read C# text

The operation patterns of each subject, the control paths of model calls and workers, the declaration lines that a
finding can't cite, the syntax words of a cited name and the forms of a named setting each gain C#'s forms: verbatim,
raw and interpolated strings, XML settings, and `appsettings.json`. One ordinary file for each subject goes through
`inspectionSubjectPaths` in a test.

- **Subjects.** Four things in C# only look like an operation: the namespace `System`, the underscore before a field's
  name, `foreach`, and the `Html` helpers that escape a value. They don't count. On 45,685 public files Injection reads
  21% of them.
- **Secrets.** Names made of words, a public key and its token, build variables such as `$(Token)`, and code stay
  readable in every language. On 67,052 public .NET files, tests included, 1,578 values count as a secret.
- **Paths.** A C# file named after a provider sets no limit of a model call, because .NET calls any helper that supplies
  a value a provider. A folder named `Workflows` is a part of a namespace, so it makes no C# file a deployment file.

### 13. Pages and windows are text and count as screens

`.cshtml`, `.razor`, `.xaml`, `.axaml` and the WebForms endings `.aspx`, `.ascx` and `.master` join the selection as
text. They get text checks, no symbols and no calls. They have edges: a Razor file references the file of a type that it
names in `@model`, `@inject` or `@inherits`, a XAML file the class in `x:Class`, a WebForms page the class in
`Inherits`, and each of them the code behind it, such as `Index.cshtml.cs`. A change to a page's class therefore brings
the page into an incremental read, and `Html.Raw(Model.Bio)` is read beside the code that fills it.

The reader finds these places with three patterns and reads each named type with the C# parser, at most 64 types of a
page. The public pages name nine at most. A name leads to the file beside the page or to the only file that declares it,
because the reader does not follow the usings of a page. In 4,233 public pages that rule settles 92% of the names that
some file declares. The rest are bare names of several files, and about 40 names with a part of their namespace or of a
type inside another type.

C# code inside a page, a component's tag such as `<VisitList />` and the controls of a WebForms page stay text. The
generated designer file of a WebForms page declares those controls, so decision 15 keeps it for the links.

In the one frontend rule of `inspectionScopes.ts` these files count by themselves, as an Android layout does. Mail
templates and error pages are in many APIs and prove no screen, so they count only beside other frontend code, as
settings do. One path rule names them for C# and PHP: a file in a folder such as `Emails/`, `Mail/` or `Errors/`, and a
page named `Error`. A `.cs` file counts if it is the code behind such a file or uses a library that draws a screen:
Blazor, WPF, Windows Forms, MAUI, WinUI, Avalonia or Unity's UI. An API with none of them gets no frontend grade.

### 14. Quality checks structure and claims nothing about unused C#

C# gets `functionStructure` at 80 lines and 4 levels, `fileStructure` at 400 lines, `moduleBoundary` and duplication, as
Java does. It gets no `noStaticCallers`, `unusedExport`, import cycle or `declaredDependency` candidate. Attributes, the
service container, reflection, `InternalsVisibleTo`, EF configurations and markup all use code that no file names. A
project file is a manifest and gets no candidates.

A tool writes some C# code, and a person can't act on a Quality lead for it. A file with `<auto-generated` in a comment
before its first code, such as a service client's `Reference.cs`, gets no Quality lead. Neither does a migration of
Entity Framework, and by decision 10 it gets no `loopQuery` and no `unboundedRead`. Its Security checks stay. The rule
asks for Entity Framework's using and base class and not for a folder name, because a person writes the migrations of
other libraries: nopCommerce and OrchardCore have 130 such files. The pipeline decides this while it reads each text
once, and the crate reports such files like any other.

The duplicate search leaves out usings, because the files of one project name the same namespaces, and the comments
before the first code, because an open source repository repeats its license in each file. In ShareX the license made 11
of the 12 duplicates. This second rule applies to every language.

### 15. The selection knows .NET output, tests and namespaces

| Rule | Reads |
| --- | --- |
| Left out by path | `.Designer.cs`, `.g.cs`, `.g.i.cs` and `.Generated.cs` in any letter case, a `.cs` file below `bin/` or `obj/`, and a migration's `*ModelSnapshot.cs`, known by `Context` or `Db` in its name or by its `Migrations` folder |
| Left out by a neighbor | Everything below a `bin/` or `obj/` beside a project file. `bin/deploy.sh` elsewhere stays |
| Read for the links alone | The designer file beside a `.dbml`, `.edmx`, `.xsd`, `.aspx`, `.ascx` or `.master` file of the same base name |
| Read again | In the path of a .NET file a folder that starts with a capital letter is a namespace. `Coverage`, `Vendor`, `Design`, `Specs`, `Build` and `Evaluation` are read. The last part of the name still counts for generated code, fixtures, mocks, snapshots, samples, examples and demos, and a benchmark word in any part. `.props`, `.targets` and `.projitems` files below `build/` are read too |
| Tests by name | A folder named `Test` or `Tests`, or one that ends in `Test`, `Tests`, `Spec` or `Specs` after a separator, a digit or a lower-case letter. A plural counts after a capital letter too, so `UITests` is a test and `Contest` is none |
| Tests by content | A project file with a test SDK, or with `IsTestProject` |
| New endings | `csproj`, `props`, `targets`, `sln`, `slnx`, `projitems`, `config`, `cshtml`, `razor`, `aspx`, `ascx`, `master`, `xaml`, `axaml` |

The test rule covers only .NET endings. Quality and Security still read tests, as for every language. One function holds
the namespace rule for C# and PHP, with a short list for each language of the folders that stay out. The lists differ,
because PHP reads `src/Example/Kernel.php`.

In the 19 repositories and five more public apps the rules add 5,796 files to a Performance selection of 49,700 and take
1,765 away. The added files are 5,686 pages, windows and project files, and 110 C# files in namespaces such as `Design`
and `Specs`. The others are 839 designer files, 695 files of test projects, 147 samples and demos, 69 locks and 15 model
snapshots.

Before the selection `readInspectionTree` reads the `.gitattributes` files and the project files that no name settles.
It reads only a project file above a `.cs` file named like a test class, at most 64 files and 512 KB in one repository.
A project past the limit counts as production code. So does one with a `Program.cs`, `Startup.cs` or `Global.asax.cs` of
its own, because it is the app: one public app references a test SDK from its web project. In the 24 repositories 16
project files are read, and two test projects are found that no name shows.

Older .NET apps keep their database classes in a designer file, and a WebForms page its controls. Without it the reader
knows neither the context nor the tables, and such an app gets no database finding. The snapshot stores these files, and
`splitDesignerFiles` takes them out before anything else reads it. Only the source reader gets them, and its result says
nothing about them. The map has no reference to one either, so a change of a designer file alone brings no file into an
incremental read. One file can have 1 MB, about 85 tables, and all of them 20 MB, which count against the size limit and
not in the price. A designer file whose Git attributes the tree doesn't give is left out like any other file. The
rechecks and the guidance read the source without them. A split read leaves them out until its last read of all files
together, because one of them can be what ended the reader.

### 16. Incremental reads use the edges of both maps

- `csharp` joins `SYNTAX_LANGUAGES`, and `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` gets `/\.cs$/i`. A baseline that read C#
  as lines causes one full read with reason `baseline`. The map version stays.
- A file references each file that declares a type it uses, whichever using supplied the name, and every part of a
  partial type. A using that supplies nothing gives no reference.
- A `global using` acts as a re-export. A file that reaches a type through it references both the type's file and the
  file that holds the directive, so a change to either brings the file in. The directive's own file gets no reference to
  the namespace. Otherwise one changed type would pull in every file of the project.
- A call through a global alias is recorded under the alias's file, as a call through a re-export is, and the baseline
  stores it. An alias inside one file resolves to the type itself. Every other call names the file that declares the
  method.
- A pass that resumes before its selection was pinned plans again as a full read with reason `baseline`. A pass with a
  pinned selection finishes, records the gap and publishes. Java's code does both, and C# gets the tests.

### 17. A use binds to a package through the types that the package ships

Many packages share a namespace such as `Microsoft.Extensions.DependencyInjection`, so a using proves nothing. The types
do: of 39,316 public types in 173 common packages, only 8 full names are in two packages.

The crate holds one table of common packages with their public types and extension methods. A script reads them from the
metadata of the packages' own assemblies and runs no code of a package. It lists every public type of every major
version for 4,808 packages, with what its members yield: the packages that public repositories use, the 1,000 with the
most downloads and the ones that these bring in. The newest release counts first, then the prereleases of a later major
version, then the older releases. That is 123 MB of text. Each package is packed by itself in one file of 19 MB. Only a
Tech Stack read opens the file: the packages that the build files declare, the ones that these bring in, and .NET's own.
A type that .NET ships too is left out, unless its package is a part of .NET, such as `System.Text.Json`. The table
knows about 79% of the packages that a public repository declares.

What a member yields gives the next value its type. In `services.AddOpenTelemetry().WithMetrics(metrics => ...)` the
table says what `metrics` is, so `metrics.AddMeter(name)` in the lambda is a use too. A value that no declaration and no
table types has a use only through an extension method with a name that is not common.

A package that the repository builds itself has no use. NuGet takes the project of that name, and old versions on
nuget.org would claim the repository's own types.

The script writes a second list for the pipeline: the version of each package that the table was made from, the commit
that it was built from and the packages that it needs, each for every major version. Both files are generated, and
AGENTS.md lists them among the files that no session reads.

The crate reports a use with each package that ships the type or the extension method. The pipeline finds the declared
package that the file's project has it from:

1. The project, or the nearest project that it references, declares the package.
2. The type belongs to the shared framework. Then the use belongs to no package.
3. A declared package brings the used one in, at most four steps away. The project's own packages come before those of a
   referenced project.
4. If several bring it in, the one that was built from the same commit has the use. If none was, the use belongs to no
   package.

A declared package with no known version counts too, with what its newest release brings in. Its uses then go to no other
package. In a public repository 173 uses of NuGet's own client went to another package without this rule.

A file keeps 200 uses. The first use of each name comes before repeated ones, so a file with one busy package still
shows the others. A use in generated code comes last, and the count of a migration plan leaves it out, because a person
changes no such file.

The lockfile says what a package brings in, and the generated list says it for a project without one, so the binding
sends no request. Every target framework that the lockfile gives the installed version counts, because one of them can
need more packages than another. Two packages can ship one name. A declared one has the use if it brings the other in,
and otherwise neither has it. A package outside the table and an open use mark the dependency's coverage as incomplete.
It then gets no adoption finding.

The table is in the crate and not in the pipeline, because only the reader knows which usings a file sees.

Microsoft's compiler knows 32,081 uses of packages in 12 public apps. 69.3% of them bind to the right package and 0.22%
to a wrong one. Nearly all others are of test packages, of .NET itself or past 200 uses in a file, and they bind to
none.

*Rejected:* binding by namespace. *Rejected:* binding by the similar name of a package. *Rejected:* a `.nuspec` read for
each declared package, because it costs hundreds of requests and a private repository can't send them. *Rejected:* plain
text files. They were larger with fewer packages, and every read went through all of them.

### 18. Tech Stack reads what the project files declare

| File | Read |
| --- | --- |
| `.csproj` | `PackageReference` with `Include`, `Update` and `Remove`, a version as attribute or element, `VersionOverride`, `PrivateAssets`, target frameworks |
| `Directory.Packages.props` | `PackageVersion`, `GlobalPackageReference`, the switches for central and pinned versions |
| `Directory.Build.props`, `Directory.Build.targets` | Packages, properties and target frameworks for the projects below |
| `packages.lock.json` | The resolved version for each framework |
| `packages.config` | Exact versions of an older project |
| `global.json` | The SDK version |

The nearest file above a project counts, and the next one only through an `Import`. The crate returns the rows of the
XML files as written with their lines. The pipeline reads the two JSON files, as it reads every other lockfile, and
joins the rows.

It reads a project as MSBuild does: every property in the order of the build and then every package item, once for each
target framework. A condition that compares texts, versions or frameworks is decided. One that depends on the machine
stays open. An open condition keeps its package, and two versions that stay possible are a gap with the line, unless the
lockfile settles them.

| Declared | Installed version |
| --- | --- |
| A lockfile exists | The version it resolves. Two frameworks with two versions give two rows |
| A lockfile for another version | The lowest version that the project allows. A floating version and an open start are unknown |
| `1.2.3` or `[1.2.3]` | That version. NuGet takes the lowest version that fits, and a direct reference wins |
| `[1.2, 2.0)` | The lower bound, if NuGet lists it |
| `1.2.*`, `(1.2, )` or no version | Unknown without a lockfile. The report gives the reason |

A tool or analyzer with `PrivateAssets="all"` and a test project's packages get no lookup. Paket and Unity manifests are
reported as a gap. On the 19 public repositories Tech Stack finds 2,095 packages with a version and 52 lines without
one, each with its reason.

Each parser has a limit on size, depth and rows, with a test. The rows of all build files and solutions together have
one too: 200,000, which is twenty times what the largest of these repositories takes. With a limit for each file alone,
a thousand crafted projects with 5,000 rows each filled the reader's 768 MB. A file that the limit cuts names the line,
and the report lists it.

The pipeline counts its own work, because a small repository can multiply projects, frameworks, rows and calls:

| Work | Limit | Past it |
| --- | --- | --- |
| Rows, properties and lock entries that the projects of a repository read | 10,000,000 steps, four times what the largest of the 19 takes | One gap, and the packages before it stay |
| Packages that the projects list | 100,000 rows | The same |
| The search for the declared package of each use | 1,000,000 steps | The uses count as incomplete |
| Calls that the package changes of one registry keep | 20,000,000 | One gap, and the changes before it stay |
| Package changes in the report | 2,000 with 1,000 calls each and 10,000,000 characters in all, the most impact first | The report counts the others |

### 19. The NuGet client reads two documents

| Document | Gives |
| --- | --- |
| The registration index, `registration5-gz-semver2` | Versions, publish times, listing, deprecation, target frameworks |
| The `.nuspec` of one version | The source repository, its commit and release notes |

Both go through `readRegistryDocument`: fixed paths with checked names in lower case, no redirect, no credential, 12
seconds, `runWithRetries`, and `Retry-After` inside 60 seconds. A package with more than about 128 versions has separate
pages, and the client reads only those from the installed version up. It reads at most the 32 newest of them, which is
2,048 versions, and those with an installed version. A list of versions can have 8,000,000 bytes, the size that
crates.io has, and a `.nuspec` 1,000,000. NuGet publishes no request limit for this host, so there is no shared slot.
Three packages in a row that NuGet limits, or one outage after the retries, stop the lookups. The report then shows the
rest with a reason for each package.

`packageVersions.ts` gains NuGet's order: up to four numbers, a prerelease tag in any letter case, no build text. An
unlisted version is no candidate, and its publish time of 1900 is unknown. A release is a candidate only if it supports
every target framework that uses the package at the installed version. A release that names no framework stays, with a
note. A deprecation with an alternate package supports a replacement. The author's own message can say anything, so the
report describes a deprecation in its own words.

### 20. Release notes need evidence for the package

A release on GitHub counts for a package in three cases:

- Its tag names the package and the version, as `Serilog.AspNetCore/v11.0.1` and `Serilog.AspNetCore.11.0.1` do.
- Its tag is a plain version, and the repository has the package's name, as `serilog/serilog-aspnetcore` does.
- Its tag ends in the version, and its commit is the one that the version's `.nuspec` names. The client compares at most
  the 12 newest tags. Two tags of one version at one commit belong to two packages, so neither counts.

The repository reader gains one optional read for a tag's commit. A package that names no repository can still link one:
the client takes the repository of its changelog link or of its project page on GitHub. A changelog that the package
links counts as its own. The `.nuspec`'s release notes count for their version if they are text and not only a link.
Many packages keep the notes of every version there or never bring them up to date. So only the text above the first
earlier version counts, and only the lines that no earlier version's notes have.

Of 361 packages that public repositories use, 197 have a tag with their name or their commit, and 101 have no tag for
their version. 59 of these are Microsoft's own: since .NET 10 they come from `dotnet/dotnet`, which has no release for a
package. They still get deprecations and replacements.

### 21. A private repository asks NuGet only about proven packages

The proof is that NuGet returned the same package and version in this worker process for a public repository. It is
checked right before each request. Without it the package gets the reason that Carl couldn't confirm it is public, and
NuGet gets no request. A public repository's packages are looked up unless `packageSourceMapping` gives them to another
source. A company's server often passes nuget.org's packages on, so the pattern `*` counts only if the mapping names
nuget.org for other packages. The tests expect zero requests for a private name.

### 22. A Fix Prompt cites the declaration that decides the version

The declaration is the line that sets the version: in the project file, in `Directory.Packages.props`, or in a shared
file of the build. The Fix Prompt says to set the version at that line. That works for every form, while `dotnet add
package` fails on a line in a shared file and leaves the other packages of a property behind.

In 24% of 1,327 upgrades of public projects another package has to move along, or the restore fails. So the steps name:

1. each line of the solution that sets this version, five at most and fewer if their paths are long
2. each declared package that the release needs at a later version, with its line. The release's own dependency list
   says so, and the client has it already
3. `dotnet restore --force-evaluate` if a lockfile exists, and a restore without the pin if the solution pins the
   versions of the packages that its packages bring in. NuGet hides a conflict otherwise
4. `dotnet build` and `dotnet test` in the solution's folder
5. what to do if NuGet still reports a conflict

A project with a `packages.config` gets the commands of Visual Studio instead, because `dotnet` can't change that file.

A Fix Prompt has 1,000 characters. So the list of lines ends after 240 characters and the list of packages after 400,
each with the number of the ones that it leaves out. The commands are never cut.

*Rejected:* `dotnet add package`.

### 23. The fixture is a clinic's scheduling service

`clinic-scheduling` is a small ASP.NET Core solution with an API project, a domain project, a kiosk project and a test
project. It plants seven Performance issues, each beside a clean look-alike. An unpaid check compares its static
candidates with the labels first. It also requires the exact lines of three worker registrations, five Security
operations and one long function, which no paid suite grades. The kiosk declares a class with the full name of a domain
class, so only the project references tell the two apart. In the paired revision a method of the domain project loses
its row limit, and the API's controller that calls it is unchanged.

`tech-stack-dotnet.json` plants one adoption, one replacement and one change to review, with clean, ambiguous and
incompatible controls. Its release evidence is frozen in the same file.

A `csharp-release` plan runs the C# suites first and then the suites of the Python plan. The runner prices each suite
from the spend record and stops before one that doesn't fit. A stopped run is never a pass.

### 24. The scaled benchmark reads C# at 345 MB

A C# module of the benchmark keeps its usings and its namespace once and repeats the bodies. The benchmark runs for each
kind on `clinic-scheduling` alone and on every fixture repository together, in two slots, three times. A missed limit is
fixed in the reader. Every run stays on record.

The goal for a read is 45 seconds. A read may take 50 while other work loads the machine, because production stops a
read at 90. Every other limit holds in each run.

### 25. C# and PHP share parts of the reader

`name_table.rs`, `packed_numbers.rs`, `type_ref.rs`, `linked_checks.rs` and `called_queries.rs` at the crate root name
no language. Both also share the capital-letter rule for folders, the path rule for mail templates and error pages, and
the requirement "Server code counts as frontend code only if it draws a page or a screen". C# takes the next
`INSPECTABLE_FILE_RULES_VERSION` and `RULES_VERSION` and keeps every language's entries.

## Risks / Trade-offs

- [C# misses 45 seconds or 402.7 MB] → The walk is the first place to save time. mimalloc for the whole program is the
  last one: it saves another 3% for about 35 MB more memory.
- [The move of the link code changes a Java or Kotlin result] → The move is one step of its own, and the recorded result
  has to stay the same byte for byte.
- [The package table gets old] → A type that it lacks marks the coverage as incomplete, never a wrong package. The
  script makes a new table.
- [A dependency injected through an interface hides a caller from an incremental read] → The docs name the limit. A full
  read every 90 days covers it, as for Java.
- [A project's condition or import changes what it compiles] → To resolve names, an item with a condition counts, and a
  name still resolves if one file declares it. For package versions the pipeline decides a condition that compares
  texts, versions or frameworks. An open condition or an unread import gives a gap.

## Migration Plan

1. This change has no migration. The file rule versions and the reader's rule version rise, as for each language.
2. The first read of a Topic with C# source is one full read with the reason `baseline`. Other Topics keep their
   baselines.
3. An Inspection that started before the deploy finishes under the rules that it pinned.
4. To go back, deploy the earlier version. A baseline that the new reader wrote names `csharp` in its languages, and the
   old reader ignores a language that it does not know.

## Open Questions

None.
