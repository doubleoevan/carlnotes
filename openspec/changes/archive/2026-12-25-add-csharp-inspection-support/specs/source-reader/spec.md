# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP and C# SHALL have full support. The map SHALL include named
symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside shared checks. Other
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
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through the
  last body line
- **AND** nested functions retain their own names, containers and ranges

#### Scenario: A Java service beside a Kotlin worker

- **WHEN** a selection holds a Java service, a Kotlin worker, a Kotlin script and a Scala script
- **THEN** the Java files, the Kotlin files and the Kotlin script are parsed as syntax, with ranged symbols and resolved
  imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Java or Kotlin file with a syntax error

- **WHEN** a Java file has an unclosed brace and a Kotlin file has an unfinished expression
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

#### Scenario: A PHP application beside a Ruby script

- **WHEN** a selection holds a Laravel application and a Ruby script
- **THEN** the PHP files get ranged symbols, resolved imports and calls
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A PHP file with a syntax error

- **WHEN** one PHP file has an unclosed brace and another passes a named argument called `list:`, which PHP accepts and
  the grammar does not
- **THEN** both files are still mapped and checked
- **AND** the call that holds the `list:` argument keeps its class, its method and its line

#### Scenario: A C# service beside a Razor page

- **WHEN** a selection holds a C# API, an F# library and a `.cshtml` page
- **THEN** the C# files are parsed as syntax, with ranged symbols and resolved imports
- **AND** the F# library and the Razor page are read as text with shared checks alone

#### Scenario: A C# file with a syntax error

- **WHEN** a C# file has an unclosed brace, or splits an expression with `#if`
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

### Requirement: A spent output budget ends the split of a batch

Two limits SHALL end a split before every failing file is alone. Once eight files have each passed what is left of the
output budget alone, no batch that passes the budget SHALL be split again. Once the failed reads have taken an hour in
all, no batch SHALL be split again. Each batch still to read SHALL start the source reader once, and its files SHALL be
recorded as unread if that read fails. The rule SHALL hold for every language.

#### Scenario: Results larger than the budget

- **WHEN** a selection of 256 files has an output budget that holds the results of 100
- **THEN** the files that fit are mapped and each other file is recorded as unread
- **AND** no more than eight files that do not fit are read alone

#### Scenario: A file that fits after eight that do not

- **WHEN** eight files each pass the output budget alone and the one file after them fits
- **THEN** that file is mapped and only the eight files are recorded as unread

#### Scenario: One file past the budget

- **WHEN** one file's result alone passes the output budget and the files beside it fit
- **THEN** only that file is recorded as unread

#### Scenario: Very many files that each run out of time

- **WHEN** each of 512 files ends the source reader at its time limit and 512 other files can be read
- **THEN** the failed reads take less than 75 minutes in all
- **AND** the files that can be read are mapped and each of the 512 is recorded as unread

## ADDED Requirements

### Requirement: C# symbols have kinds and ranges

For C# the map SHALL list classes, records, structs, interfaces, enums, delegates, methods, constructors and each
property, indexer, event or operator with a body. Each SHALL have its name, kind, containing type and lines, from its
first leading comment or attribute through its last line. A symbol SHALL be exported if another file of the project can
use it.

#### Scenario: A method below its attributes

- **WHEN** `VisitService.ListVisits` spans lines 40 to 58 below a doc comment on lines 35 to 37 and attributes on lines
  38 and 39
- **THEN** the map lists `ListVisits` as a method of `VisitService` from line 35 to line 58

#### Scenario: Records and structs

- **WHEN** a file declares a record `Visit` with a primary constructor, a record struct `Slot`, a struct `Span` and an
  interface `IClock` with one method
- **THEN** `Visit` is a class, `Slot` and `Span` are structs and `IClock` is an interface
- **AND** the interface's method is exported with no modifier of its own

#### Scenario: Top-level statements

- **WHEN** `Program.cs` holds statements outside any type and one local function
- **THEN** the map lists `Program` with the range of the statements and the local function under its own name

#### Scenario: Names another file can use

- **WHEN** a file declares the class `VisitRules` with no modifier, a method in it with no modifier, an `internal`
  method, a `private` method and a `file class`
- **THEN** `VisitRules` and the `internal` method are exported and the other three are not

#### Scenario: A property with a body

- **WHEN** a class declares `public string Name { get; set; }` and `public decimal Total => Lines.Sum(line =>
  line.Price)`
- **THEN** the map lists `Total` as a method and does not list `Name`

#### Scenario: A type in two parts

- **WHEN** `Visit.cs` and `Visit.Billing.cs` each declare a part of the class `Visit`
- **THEN** each file lists its own part with its own range

### Requirement: C# names resolve in the compiler's order

A name in a C# file SHALL resolve as the compiler resolves it: a type parameter, a nested type, each enclosing namespace
from the inner to the outer with the usings written inside it, then the file's aliases and usings together with the
usings of its project. A name that two usings supply SHALL stay unresolved. A name from outside the repository SHALL
resolve only if its namespace is visible in the file, and a type in a package's newest release SHALL come first.

#### Scenario: A type behind a using

- **WHEN** a file writes `using Acme.Billing;` and uses `Invoice` and no other name of that namespace
- **THEN** the file references the file that declares `Acme.Billing.Invoice` and no other file of the namespace

#### Scenario: An enclosing namespace

- **WHEN** a file in the namespace `Acme.Visits.Api` uses `Visit`, which `Acme.Visits` declares, with no using
- **THEN** the name resolves to `Acme.Visits.Visit`

#### Scenario: A closer declaration

- **WHEN** a file with `using Microsoft.EntityFrameworkCore;` uses `DbContext`, and its own namespace declares a class
  `DbContext`
- **THEN** the name resolves to the class of the repository and no rule reads it as Entity Framework's

#### Scenario: Two usings supply one name

- **WHEN** a file's usings bring in `Acme.Billing.Address` and `Acme.Visits.Address` and it uses `Address`
- **THEN** the file references both files, up to eight in all, and records no call on the value

#### Scenario: Types that differ in their type parameters

- **WHEN** one file declares `Result` and another one `Result<T>`, and a third one uses `Result<Visit>`
- **THEN** the third file references only the file that declares `Result<T>`

#### Scenario: A framework type with no visible namespace

- **WHEN** a file uses `HttpClient` and neither the file nor its project has `System.Net.Http` among its usings
- **THEN** the name stays unresolved and no candidate depends on it

#### Scenario: A type that only an older version has

- **WHEN** a file's usings bring in two package types named `IMetadata`, and one of them is only in an older version of
  its package
- **THEN** the name resolves to the other one
- **AND** a type of a package that only an older version of another package brings in comes after both

#### Scenario: A file named after no type

- **WHEN** `Models.cs` declares `Visit` and `Slot`, and another file uses `Slot`
- **THEN** the other file references `Models.cs`

### Requirement: Projects decide between C# declarations of one name

A C# file SHALL belong to the nearest `.csproj` above it. If several selected files declare one full name, the file's
own project SHALL win, then the projects that it references, directly or through another one. If the projects decide
nothing, the file SHALL reference each of at most eight files and record no call. A name that one selected file alone
declares SHALL resolve wherever that file sits.

#### Scenario: A class with the same full name in two projects

- **GIVEN** `Acme.Api` references `Acme.Core`, and `Acme.Core` and `Acme.Tools` each declare `Acme.Shared.Clock`
- **WHEN** a file of `Acme.Api` and a file of `Acme.Tools` use `Clock`
- **THEN** the first resolves to the file of `Acme.Core` and the second to its own project's file

#### Scenario: A reference written with a property

- **WHEN** a `ProjectReference` uses `$(MSBuildThisFileDirectory)`, or `$(SolutionDir)` and the repository holds one
  `.sln` or `.slnx` file above the project
- **THEN** the reference names the project it points at
- **AND** a `ProjectReference` with a wildcard names each project that it matches

#### Scenario: A linked file

- **WHEN** a project compiles `../Shared/Clock.cs` through a `Compile` item or a shared project, and no project owns
  that file
- **THEN** the file belongs to that project

#### Scenario: No project file

- **WHEN** a selection holds a Unity game's scripts and no `.csproj`
- **THEN** a type that one selected file declares resolves for every other file

### Requirement: The usings of a whole project count in each of its files

A `global using` directive, a `Using` item of a project file or of a `Directory.Build.props`, and the implicit usings of
the SDK and of a listed package SHALL count in every file of the project and in no other one. Implicit usings SHALL
count only if the project turns them on. A file that takes a name through a `global using` SHALL also reference the file
that holds it. The file that holds a `global using` SHALL gain no reference from the directive alone.

#### Scenario: A global using

- **GIVEN** `GlobalUsings.cs` holds `global using Acme.Billing;`
- **WHEN** `VisitService.cs` of the same project uses `Invoice` with no using of its own
- **THEN** it references `Invoice.cs` and `GlobalUsings.cs`
- **AND** a file of another project that uses `Invoice` with no using resolves nothing

#### Scenario: Implicit usings

- **WHEN** a web project sets `ImplicitUsings` to `enable` and a file with no using writes `new HttpClient()`
- **THEN** the reader reads the type as `System.Net.Http.HttpClient`
- **AND** the same file in a project that doesn't set it stays unresolved

#### Scenario: Implicit usings for every project

- **WHEN** a `Directory.Build.props` above the projects sets `ImplicitUsings` and adds a `Using` item
- **THEN** both count in each project below it

#### Scenario: A package that adds usings

- **WHEN** a project turns implicit usings on and declares `NServiceBus`, and a file with no using writes `new
  EndpointConfiguration("orders")`
- **THEN** the reader reads the type as `NServiceBus.EndpointConfiguration`
- **AND** the same file in a project with no implicit usings stays unresolved

#### Scenario: The directive's own file

- **WHEN** a namespace of 40 files is brought in by one `global using`
- **THEN** the file that holds the directive references none of the 40

### Requirement: The parts of a C# partial type count as one type

The files that declare parts of one type in one project SHALL reference each other. A type of 64 parts or more SHALL
count its first 64 parts in path order, and each of its files SHALL reference the first eight. A call on the type SHALL
name the file of the part that declares the member. A member that no selected part declares SHALL be unknown and SHALL
NOT count as missing.

#### Scenario: A method in the other part

- **GIVEN** `Visit.cs` and `Visit.Billing.cs` declare parts of `Visit`, and only the second declares `Charge`
- **WHEN** `VisitService.cs` calls `visit.Charge()`
- **THEN** the call names `Charge` and `Visit.Billing.cs`
- **AND** the two parts reference each other

#### Scenario: A part that a generator writes

- **WHEN** a class is `partial`, one file declares it and a method that no file declares is called on it
- **THEN** the map records no call and no unresolved import for the method

#### Scenario: Types of one name in two projects

- **WHEN** two projects that don't reference each other each declare `partial class Startup` in one namespace
- **THEN** the two files don't reference each other

#### Scenario: A type of thousands of parts

- **WHEN** 2,000 files each declare a part of `Settings`
- **THEN** each file references the first eight parts, and the result stays inside the output limit

### Requirement: Small crafted C# files stay inside the time limit

The time and the memory that the reader takes to link C# files SHALL grow with the size of the files. The reader SHALL
limit each search for a name: the namespaces and the usings it asks, the parts of all base types, the extension methods
it compares and the types it asks for a called method. A name that lies past a limit SHALL stay without a link.

#### Scenario: A deep and wide tree of classes

- **WHEN** 1 MB of C# files holds thousands of classes that extend one another and thousands of calls of one method name
- **THEN** the read ends inside its time limit and maps every file

#### Scenario: A namespace of very many names

- **WHEN** a file declares a namespace whose name has more than 32 parts
- **THEN** the file is mapped, and its types count as types with no namespace

### Requirement: The files that a split can read are read together again

If a split leaves single files unread or took designer files out, the reader SHALL read every other file of the
selection together once more, with an output budget of its own. A link that needs the text of two files then survives
the split. The batches SHALL stay if this read fails. A selection with neither SHALL get no such read, and neither SHALL
one whose split a limit ended. The rule SHALL hold for every language.

#### Scenario: A call between two batches

- **GIVEN** `OrderService.java` calls a method of `OrderRepository.java`, and a split reads the two in separate batches
- **WHEN** another file of the selection ends the source reader each time
- **THEN** the map holds the call
- **AND** only the failing file is recorded as unread

#### Scenario: Files that cannot be read together

- **WHEN** the read of every readable file ends at a limit
- **THEN** the results of the batches stay, and each file that a batch read keeps its entry

#### Scenario: A selection that fits only in parts

- **WHEN** the whole selection passes the memory limit and each half is read
- **THEN** the two halves are the read, and no other read of the whole selection starts

### Requirement: A split read keeps the edges of C# files

If the files of a selection are read in separate batches, a C# file SHALL still reference each file outside its batch
that declares a type it uses. Such a type SHALL give a reference and no call. A split read SHALL yield no candidate that
a whole read does not. A read that is not split SHALL send nothing for this. As for every language, the map SHALL drop a
reference to a file that no batch could read.

#### Scenario: A service in another batch

- **GIVEN** `VisitController.cs` uses `VisitService`, and the two files are read in separate batches
- **WHEN** only `VisitService.cs` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `VisitController.cs`

#### Scenario: A context in another batch

- **GIVEN** `ClinicContext.cs` declares the `DbSet` that a loop in `VisitService.cs` reads
- **WHEN** the two files are read in separate batches
- **THEN** the split read yields no `loopQuery` for that loop and every other candidate of the file is unchanged

#### Scenario: A file that ends the reader

- **WHEN** one C# file ends the source reader each time it is parsed
- **THEN** the other files are read and still reference each other
- **AND** the types that the unread file declares lead to no other file with a type of the same name
- **AND** the report lists that file as unread

#### Scenario: A method that a class outside the batch can replace

- **GIVEN** a loop calls a method of an interface, and one class of the batch implements it with a query
- **WHEN** the files outside the batch declare two classes
- **THEN** the call yields no `loopQuery`, because the two classes can implement the method without a query
- **AND** the call yields `loopQuery` if those files declare one class only

#### Scenario: A declaration inside a comment or a string

- **WHEN** a file outside the batch holds `class Visit` only in a comment, a verbatim string or a raw string
- **THEN** no file references it for `Visit`

### Requirement: A C# call names a declaration that the reader found

The map SHALL record a C# call only if the reader found the declaration of the called name: in the resolved type, in one
of its parts, in a base type or as an extension method that one visible file declares. A call on a value whose type is
an interface SHALL name the interface's file. At most 200 calls SHALL be kept for each file.

#### Scenario: A method the receiver's type declares

- **WHEN** a file calls `Schedule` on a field declared as `VisitService`, and `VisitService.cs` declares it
- **THEN** the call names `Schedule` and `VisitService.cs`, with its line

#### Scenario: A method a base type declares

- **WHEN** a file calls `Log` on a `VisitService` that extends `BaseService`, and only `BaseService.cs` declares `Log`
- **THEN** the call names `Log` and `BaseService.cs`, and the calling file references `BaseService.cs`

#### Scenario: A constructor

- **WHEN** a file writes `new VisitService()`
- **THEN** the call names `VisitService` and `VisitService.cs`, with its line

#### Scenario: An interface

- **GIVEN** `VisitService` implements `IVisitService`, and `Program.cs` registers the pair
- **WHEN** a controller calls `Schedule` on a parameter declared as `IVisitService`
- **THEN** the call names `IVisitService.cs`
- **AND** `VisitService.cs` references `IVisitService.cs`, and `Program.cs` references both

#### Scenario: An extension method

- **WHEN** a file calls `visit.ToDto()`, `Visit` declares no `ToDto` and one visible file declares the extension method
- **THEN** the call names that file, for a `this` parameter and for a method in an `extension` block
- **AND** if two visible files each declare a `ToDto` that takes the arguments and extends the value's type, the file
  references both and records no call
- **AND** a `ToDto` that needs another number of arguments, or extends another type, counts for nothing

#### Scenario: An extension method that the value can't have

- **WHEN** a visible file extends `Guid` with `IsNullOrEmpty`, and a file calls `string.IsNullOrEmpty(name)`
- **THEN** the map records no call
- **AND** a `Dictionary` gets no extension method that extends a type of the repository
- **AND** a value of an unknown type gets none with a common name, such as `Where` or `Add`

#### Scenario: An extension property

- **WHEN** an `extension` block adds a property `OpenVisits` to `ClinicContext` and a file reads `context.OpenVisits`
- **THEN** the file references the block's file, and the value has the type of the property
- **AND** the read is no call, and a value of an unknown type gets no such property

#### Scenario: A method no selected file declares

- **WHEN** a file calls `SaveChangesAsync` on a context that inherits it from Entity Framework
- **THEN** the map records no call and the file still references the context's file

### Requirement: An alias for a whole project is a re-export

A name taken through a `global using` alias SHALL be recorded under the aliased type's own name with the path of the
file that holds the alias, as a call through a re-export is. A using alias inside one file SHALL be recorded as if the
file wrote the type's own name.

#### Scenario: A global alias

- **GIVEN** `GlobalUsings.cs` holds `global using Schedule = Acme.Visits.VisitSchedule;`
- **WHEN** `VisitService.cs` calls `Schedule.Create()`
- **THEN** the call names `Create` with the path of `GlobalUsings.cs`, and `VisitService.cs` references that file
- **AND** `GlobalUsings.cs` references `VisitSchedule.cs`

#### Scenario: An alias in one file

- **WHEN** a file writes `using Schedule = Acme.Visits.VisitSchedule;` and calls `Schedule.Create()`
- **THEN** the call names `Create` and `VisitSchedule.cs`

### Requirement: Pages and windows reference their code

A page or a window SHALL reference the file with its own name and `.cs` at the end, and the file of each type that it
names: `@model`, `@inject` and `@inherits` in a Razor file, `x:Class` in a XAML file, and `Inherits` in the first line
of a WebForms page. A name SHALL lead to the file beside the page if it declares the name, and otherwise only to a file
that alone declares it. These files SHALL have no symbols and no calls.

#### Scenario: A page and its model

- **WHEN** `Pages/Visits/Index.cshtml` holds `@model IndexModel` and `Index.cshtml.cs` beside it declares one of several
  classes named `IndexModel`
- **THEN** the page references the file beside it
- **AND** the other files that declare the name get no reference

#### Scenario: A component and a service

- **WHEN** `Visits.razor` holds `@inject IVisitService Visits` and one selected file declares `IVisitService`
- **THEN** the component references that file

#### Scenario: A window

- **WHEN** `MainWindow.xaml` holds `x:Class="Clinic.Desktop.MainWindow"`
- **THEN** it references the file that declares the class

#### Scenario: A WebForms page

- **WHEN** `Search.aspx` starts with `<%@ Page Inherits="Clinic.Web.SearchPage, Clinic.Web" %>`
- **THEN** it references the file that declares `Clinic.Web.SearchPage`

#### Scenario: A name that several files declare

- **GIVEN** two files declare a class named `VisitModel`
- **WHEN** a page with no code beside it holds `@model VisitModel`
- **THEN** the page references neither file
- **AND** `@model Clinic.Web.VisitModel` references the one with that full name

#### Scenario: A page in another part of a split read

- **WHEN** a split read puts a page and the file of its model into different batches
- **THEN** the page still references the model

#### Scenario: A type of a package

- **WHEN** a page injects `ILogger<IndexModel>`
- **THEN** the page references the file of `IndexModel` alone, if one file declares it

### Requirement: A C# receiver takes its type from a declaration

The reader SHALL type a C# value from a declaration: a parameter, a field, a property, a typed local, `new`, a cast, a
pattern or the declared return type of a resolved method. `var` SHALL take the type of its value. A loop variable, a
lambda parameter and a range variable of a query SHALL take the element type of their source. A `Task` SHALL count as
its result only after it is awaited.

#### Scenario: A field that dependency injection fills

- **WHEN** a class has the primary constructor parameter `ClinicContext context` and a method reads `context.Visits`
- **THEN** the reader reads the value as the `DbSet` that `ClinicContext` declares

#### Scenario: Query syntax

- **WHEN** code writes `from visit in context.Visits where visit.IsOpen select visit`
- **THEN** it is read as the same query as `context.Visits.Where(visit => visit.IsOpen)`

#### Scenario: A service from the container

- **WHEN** code writes `var visits = provider.GetRequiredService<VisitService>();`
- **THEN** `visits` has the type `VisitService`

#### Scenario: A value with no known type

- **WHEN** a variable named `context` takes its value from a method that no file declares
- **THEN** its type is unknown, and its name alone yields no candidate
- **AND** a call on it is recorded only if it names an extension method of the repository with an uncommon name
- **AND** the same holds for a name in `var (context, visit) = Load();`, whatever an earlier name of the method holds

### Requirement: C# checks use existing names

The reader SHALL supply C# candidates with their existing check names, subjects, paths and lines. A candidate SHALL come
from a type that the reader resolved, never from a name alone. The reader SHALL distinguish code from strings and
comments. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that register a route, start a
job or run a query.

#### Scenario: Routes, jobs and queries

- **WHEN** a file holds `[HttpGet("visits")]`, `app.MapPost("/visits", Create)`,
  `services.AddHostedService<Reminders>()` and `connection.QueryAsync<Visit>(sql)`
- **THEN** its map entry lists the first two lines as routes, the third as a job and the fourth as a query

#### Scenario: Model and worker bindings

- **WHEN** clients of Semantic Kernel, the OpenAI .NET SDK, Azure OpenAI, Microsoft.Extensions.AI, Microsoft Agent
  Framework, Anthropic, Bedrock and Google are called, and hosted services, Hangfire, MassTransit, Temporal, Quartz and
  Azure Functions triggers are registered
- **THEN** the reader supplies `modelCall` at each call and `workerQueue` at each registration
- **AND** a method of the same name on a type of the repository supplies neither

#### Scenario: Creating a client or enqueuing a job

- **WHEN** code creates a model client with no call, or calls `BackgroundJob.Enqueue`
- **THEN** neither yields a candidate

#### Scenario: Quality structure

- **WHEN** a C# method passes the existing length limit or reaches the existing nesting limit
- **THEN** Quality reports `functionStructure` for it

#### Scenario: Text rules on a parsed file

- **WHEN** a C# file is parsed
- **THEN** its text rule candidates are the `release` matches alone

### Requirement: C# database checks read queries, limits and navigations

The reader SHALL supply `loopQuery` for a query that runs once for each element of a loop, a LINQ lambda or a parallel
body, for a lazy navigation read in one, and for a call in one to a method of the repository that runs a query. It SHALL
supply `unboundedRead` for rows that are loaded with no limit. A query SHALL be followed through its chain and local
variables. A navigation SHALL count as lazy only if the repository turns lazy loading on. A migration SHALL get neither
check.

#### Scenario: A query for each row

- **WHEN** a loop over visits calls `context.Patients.FirstOrDefaultAsync(...)`, `SaveChangesAsync()`, Dapper's
  `QuerySingleAsync` or `ExecuteNonQueryAsync` on a command
- **THEN** each yields `loopQuery`
- **AND** the same calls outside a loop, and in a loop over a list of constants, yield none

#### Scenario: A query in a lambda that a variable holds

- **WHEN** the body of a loop gives a variable a lambda with a query and calls it
- **THEN** the query yields `loopQuery`

#### Scenario: A query one method down

- **WHEN** a `foreach` calls `patients.GetByIdAsync(id)` and the method of the repository runs a query in its own body
- **THEN** the call yields `loopQuery` at its line, with the file and the line of the query
- **AND** it yields none if the method keeps the rows in a cache, returns a closure with the query, or calls another
  method that runs it and that is no helper around a database command
- **AND** a call through an interface yields it only if at least half of the methods that implement it run a query
- **AND** a method that runs a query and only takes an entry out of a cache yields it

#### Scenario: A package whose own classes run queries

- **WHEN** a loop over visits calls `FindByIdAsync` of ASP.NET Core Identity's `UserManager`, `InsertOneAsync` of a
  MongoDB collection, `GetAsync` of an ABP repository or `GetByIdAsync` of an Ardalis repository
- **THEN** each yields `loopQuery`, also on a type of the repository that extends the package's type
- **AND** ABP's `InsertAsync` of an entity yields it only with `autoSave: true`

#### Scenario: A loop with no rows

- **WHEN** a query runs in `while (true)`, in a loop until cancellation, in a loop that tries again, in a loop over
  batches or over the messages of a queue, or in one whose condition is `await context.Patients.AnyAsync(patient =>
  patient.Code == code)`
- **THEN** neither the condition nor the query yields `loopQuery`

#### Scenario: A migration

- **WHEN** the `Up` method of an Entity Framework migration reads every row or runs a query in a loop
- **THEN** it yields neither check
- **AND** the same holds for a class in a file named `Migration.cs` or `Migrations.cs`, and for one below a folder with
  one of these words in its name, such as `ManualMigrations`

#### Scenario: A loop over services

- **WHEN** each round of a loop over the registered services of an interface with a method runs a query
- **THEN** it yields no `loopQuery`, because the code decides how many services there are
- **AND** a loop over an interface with properties alone yields it, because such an interface describes rows

#### Scenario: A number that the code counted

- **WHEN** a loop over visits counts the open ones, and a `for` loop up to that number runs a query in each round
- **THEN** the query yields `loopQuery`

#### Scenario: A context from a pattern

- **WHEN** code writes `services.GetService<ClinicContext>() is { } context` and a loop runs a query on `context`
- **THEN** the query yields `loopQuery`

#### Scenario: A lazy navigation

- **GIVEN** the context calls `UseLazyLoadingProxies` and `Visit` declares `public virtual Patient Patient { get; set;
  }`
- **WHEN** a loop over visits reads `visit.Patient.Name`
- **THEN** the read yields `loopQuery`
- **AND** it yields none if the query includes `Patient`, or if no file turns lazy loading on

#### Scenario: A lazy navigation on a row from elsewhere

- **WHEN** the visits are a parameter, and another query of the same file includes `Patient`
- **THEN** the read of `visit.Patient` yields none
- **AND** a read of a navigation that the file loads nowhere yields `loopQuery`

#### Scenario: A lazy navigation on rows that a method returns

- **WHEN** a loop reads `visit.Patient` on the visits that `visits.ListAsync()` returns, and the query in that method
  includes `Patient`
- **THEN** the read yields none, also through an interface if one class behind it includes `Patient`
- **AND** it yields `loopQuery` if the method includes nothing or another navigation

#### Scenario: Rows with no limit

- **WHEN** code writes `context.Visits.Where(visit => visit.IsOpen).ToListAsync()` or `ToList()` on such a query
- **THEN** the call yields `unboundedRead`
- **AND** a chain with `Take` before the read, `FirstAsync`, `CountAsync`, and `ToList()` on a list in memory yield none
- **AND** a `Take` after `ToList()`, inside an `Include` or inside a projection clears nothing

#### Scenario: A query held in a variable

- **WHEN** code writes `var open = context.Visits.Where(...);` and later `open.OrderBy(...).ToListAsync()`
- **THEN** the later call yields `unboundedRead`, and none if the variable's query has `Take`
- **AND** none if code writes `open = open.Take(20);` before the later call

#### Scenario: A Dapper read

- **WHEN** code calls `connection.QueryAsync<Visit>("select * from visits")`
- **THEN** it yields `unboundedRead`
- **AND** none if the SQL text holds `limit`, `top` or `fetch next`

#### Scenario: A loop over parts of a list

- **WHEN** a loop goes over the chunks of a list, over what a method returns that splits a list, or over a limited
  number of rows in each round of a `while`
- **THEN** a query inside it yields no `loopQuery`

#### Scenario: A value of a constrained type

- **WHEN** a generic class with `where T : DbContext` runs `SaveChangesAsync()` on a value of the type `T` in a loop
- **THEN** it yields `loopQuery`

#### Scenario: A relation in a designer file

- **GIVEN** `Shop.designer.cs` of LINQ to SQL declares the relation `Orders` of `Customer`
- **WHEN** a loop over customers reads `customer.Orders`
- **THEN** the read yields `loopQuery`

### Requirement: C# database checks follow helpers and unlisted packages

A query SHALL also count if a class runs it that no rule lists. A method of the repository SHALL count as a helper if it
has the name of a database command, if it calls such a helper, or if a call gives it the text of a query. Every query
that the checks find SHALL join the `queries` of the repository map. A database library that the repository keeps as
source SHALL keep its rules, and its calls of itself SHALL yield no model, worker or Security candidate.

#### Scenario: A helper around a command

- **GIVEN** `ShopData.ExecuteNonQuery(text)` of the repository runs an ADO.NET command
- **WHEN** a loop calls it, or calls a method that calls it
- **THEN** each call yields `loopQuery`, and the map lists the line of each call among the file's queries
- **AND** a call of `ShopData.Print("select nothing")`, which runs no query, yields none

#### Scenario: A class that no rule lists

- **WHEN** a loop calls `database.LoadFirst("select * from orders where id = @0", id)` or `database.ExecuteScalar(text)`
  on a type that no file and no rule declares
- **THEN** each yields `loopQuery`
- **AND** `printer.Print("select * from orders")` yields none, because its name says nothing about a query

#### Scenario: A repository of a private package

- **WHEN** a loop calls `GetByIdAsync(id)` on an `IRepository<Order>` that no file and no rule declares
- **THEN** it yields `loopQuery`

#### Scenario: A library that calls itself

- **GIVEN** the repository holds the source of Hangfire
- **WHEN** one of its own classes calls `RecurringJob.AddOrUpdate`
- **THEN** the call yields no `workerQueue`, and a call from an app in the same repository does

### Requirement: C# concurrency checks read blocking calls and limits

The reader SHALL supply `blockingRequest` for a call that blocks a thread on async work in code that serves a request or
is itself async, and for an `HttpClient` that a method creates for each call. It SHALL supply `unboundedRead` under
Concurrency and jobs for work started once for each element with no limit. Startup code SHALL stay clear.

#### Scenario: A blocking call in a request

- **WHEN** a controller action, a `MapGet` handler, a middleware or an async method reads `.Result`, or calls `.Wait()`,
  `.GetAwaiter().GetResult()`, `Task.WaitAll` or `Thread.Sleep`
- **THEN** each yields `blockingRequest`
- **AND** `.Result` on a type of the repository that is no task yields none
- **AND** `Thread.Sleep` in a method that serves no request and is not async yields none

#### Scenario: A task that is already done

- **WHEN** code reads `first.Result` after `await Task.WhenAll(first, second)`, or after it asks `first.IsCompleted`
- **THEN** it yields none

#### Scenario: Startup

- **WHEN** `Program.cs` calls `.GetAwaiter().GetResult()` outside a request handler
- **THEN** it yields none

#### Scenario: A client for each request

- **WHEN** an action or a service method creates `new HttpClient()`
- **THEN** it yields `blockingRequest` under Hot path I/O
- **AND** a static client, a client that a field keeps, `IHttpClientFactory.CreateClient()` and a client passed to the
  constructor yield none
- **AND** a client that the constructor of a controller creates yields it, because each request creates the controller

#### Scenario: Fan-out with no limit

- **WHEN** code calls `Task.WhenAll(visits.Select(visit => SendAsync(visit)))` or `Parallel.ForEach(visits, Send)` on a
  list that is not a constant
- **THEN** each yields `unboundedRead` under Concurrency and jobs

#### Scenario: Fan-out with a limit

- **WHEN** the work holds a `SemaphoreSlim`, runs in `Chunk`s that are each awaited, sets `MaxDegreeOfParallelism` or
  uses `Parallel.ForEachAsync`
- **THEN** it yields none
- **AND** a fan-out over the registered services of an interface, over a list that the code writes out or over
  `Environment.ProcessorCount` parts yields none

### Requirement: C# Security checks need a value that can change

The reader SHALL supply the existing Security checks for a C# operation only if its operand can change. A literal, a
constant, a number, a date, a key, an enum, a setting and a text joined from them SHALL stay clear. A list, an array, a
text or a member SHALL count as every value that the code gives it, in any branch and in any order. An API that turns
the values of a text into parameters SHALL stay clear. Secret evidence SHALL stay redacted.

#### Scenario: A query built from a value

- **WHEN** SQL built with an interpolated string, `+` or `string.Format` reaches `FromSqlRaw`, `ExecuteSqlRawAsync`,
  `SqlQueryRaw`, a command's `CommandText` or Dapper's `QueryAsync`
- **THEN** each yields `rawQuery`

#### Scenario: A text that the code fills

- **WHEN** a method adds `"Name = '" + name + "'"` to a list, and the joined list reaches `FromSqlRaw`
- **THEN** it yields `rawQuery`, for a local list, for a field, for `texts[1] = ...`, for `sql += ...` and for a
  `StringBuilder`
- **AND** a list that the code fills with constants alone yields none

#### Scenario: A default value

- **WHEN** code sets `sort = "Name"` if `sort` is null, and then joins `sort` to a query
- **THEN** it yields `rawQuery`
- **AND** a name that every branch gives a constant yields none

#### Scenario: Values with no free text

- **WHEN** a query holds an `int`, a `Guid`, a `DateTime`, an enum, a count, a value picked from a fixed list, or what a
  function returns that returns constants alone
- **THEN** it yields none
- **AND** the name of a table in a member such as `_tablePrefix` yields none

#### Scenario: Parameters

- **WHEN** code calls `FromSql($"... {id}")`, `FromSqlInterpolated($"... {id}")`, `ExecuteSql($"... {id}")` or passes a
  constant text with a parameter object to Dapper
- **THEN** none yields `rawQuery`
- **AND** the older Entity Framework's `SqlQuery<T>($"... {id}")` yields `rawQuery`

#### Scenario: A helper of the app

- **WHEN** a file calls its own `DoScalar("select ... '" + name + "'")`
- **THEN** the call yields `rawQuery`

#### Scenario: Other operations

- **WHEN** a request value reaches `Process.Start`, `CSharpScript.EvaluateAsync`, `Html.Raw`, `File.ReadAllText` and
  `HttpClient.GetAsync`
- **THEN** Security identifies each with the applicable existing check
- **AND** the same calls with constant operands stay clear

#### Scenario: A list of arguments

- **WHEN** code runs `Process.Start("git", ["clone", address])` and `Process.Start("/bin/bash", ["-c", command])`
- **THEN** only the second yields `shellCommand`, because a shell reads its argument as a command

#### Scenario: A value on its way to a query

- **WHEN** a caller's text passes through a decoder, through an encoder for another place such as HTML, into a member of
  an object, through a copy of a record with changed members, or through a function that a list call gets by its name
- **THEN** a query built from what comes out yields `rawQuery`
- **AND** one built from a number that is parsed from the text yields none

#### Scenario: A member set between inner braces

- **WHEN** code starts `new Process { StartInfo = { FileName = tool } }`, and a caller names `tool`
- **THEN** it yields `shellCommand`

### Requirement: C# Security checks count stored data as a value that can change

A row of a database and an object of the repository that a call returns SHALL count as loaded, and a text in it as one
that can change. A call that only names a service, and one that makes its object from literals, SHALL load nothing. A
text that a call writes into a name or an object SHALL count as well. A number, a key and a setting that the app keeps
SHALL stay clear.

#### Scenario: A stored note in a page

- **WHEN** code writes `store.Find(id).Note` or a field of a `DataRow` as markup, and `store` is a class or an interface
  of the repository
- **THEN** each yields `rawHtml`
- **AND** the visit's number yields none

#### Scenario: A service and an object of literals

- **WHEN** code writes `services.Get<ITexts>().Read("title")` and `Badges.Make("home").Html` as markup, and `Make`
  returns an object made of its argument
- **THEN** neither yields `rawHtml`

#### Scenario: A name that a call fills

- **WHEN** `Mails.Send("Hello", out var answer)` fills `answer`, and the code writes it as markup
- **THEN** it yields `rawHtml`
- **AND** a value that `TryGetValue` takes from a list of fixed texts yields none

#### Scenario: An object that a call fills

- **WHEN** `AddFilters(filters, name)` gets a new list, `file.CopyToAsync(memory)` a new stream or `mapper.Map(form,
  user)` a new object, and the code builds a query from it
- **THEN** each query yields `rawQuery`

#### Scenario: A setting

- **WHEN** a path or an address comes from an `IOptions<HookOptions>` or a `HookOptions` that the constructor of a class
  gets
- **THEN** it yields none
- **AND** one from a method's parameter or a loaded row of the type `HookOptions` yields the check

### Requirement: A C# text counts as markup if the code says so

An operation that can write any kind of text SHALL yield `rawHtml` only if the code names `text/html` for it, in an
argument or in the member that holds the type. The controls and the results of an older web app that write HTML by
default SHALL need no such name. The helpers that write to a page of such an app SHALL count only what a visitor sent.

#### Scenario: A result of HTML

- **WHEN** an action returns `Content(text, "text/html")`, `Results.Text(text, "text/html")` or a `ContentResult` whose
  `ContentType` is `text/html`
- **THEN** each yields `rawHtml`
- **AND** the same results with `text/plain` yield none

#### Scenario: An older web app

- **WHEN** a page adds `new LiteralControl(text)`, and an action of MVC 5 returns `Content(text)`
- **THEN** each yields `rawHtml`
- **AND** `HtmlTextWriter`, `ClientScript` and `ScriptManager` yield it only for what a visitor sent

### Requirement: C# path and address checks read the part that matters

A path SHALL count if a folder or the file name in it can change, and an address only if its host can. A fixed file name
in a folder that can change SHALL stay clear. A text that a service gives, which the class keeps or gets in its
constructor, SHALL count as the app's own for a path, an address and a command.

#### Scenario: A file name from a caller

- **WHEN** code opens `Path.Combine(environment.ContentRootPath, name)`
- **THEN** it yields `fileSystemPath`
- **AND** `Path.Combine(folder, "settings.json")` and `Path.Combine("data", Path.GetFileName(name))` yield none

#### Scenario: The name of an upload

- **WHEN** code saves an upload as `Path.Combine("uploads", Path.GetFileName(file.FileName))`
- **THEN** it yields `fileSystemPath`, because the visitor chooses the file's ending

#### Scenario: A file name that the code cleans

- **WHEN** code opens `Path.Combine(folder, SanitizeFileName(name))`, or joins the parts of `name` between the signs of
  `Path.GetInvalidFileNameChars()`
- **THEN** neither yields `fileSystemPath`

#### Scenario: The names in an archive

- **WHEN** code extracts an entry of a zip or a tar archive to `Path.Combine(folder, entry.FullName)`
- **THEN** it yields `fileSystemPath`

#### Scenario: A host

- **WHEN** code requests `url`, `$"https://{name}.example.com"` and `$"https://example.com/visits/{name}"`
- **THEN** the first two yield `requestUrl` and the third yields none
- **AND** a `UriBuilder` yields it if the code gives its `Host` a value that can change

#### Scenario: A host that a stored object names

- **WHEN** code requests `hook.Site + "/visits/" + id`, and a store returned `hook`
- **THEN** it yields `requestUrl`
- **AND** `configuration["Visits:Url"] + "/visits/" + id` yields none

#### Scenario: An address that a call is on

- **WHEN** Flurl requests `url.AppendPathSegment(id).GetStringAsync()`, and a caller names `url`
- **THEN** it yields `requestUrl`
- **AND** the same call on a constant address yields none

#### Scenario: A file behind a package

- **WHEN** a caller's path reaches the file system of `System.IO.Abstractions`, an image of ImageSharp or SkiaSharp, or
  a reader or a writer of XML
- **THEN** each yields `fileSystemPath`

#### Scenario: A folder from a service

- **WHEN** a class gets an `IPlaces` in its constructor and deletes `places.Root`
- **THEN** it yields none
- **AND** `Path.Combine(places.Root, name)` yields `fileSystemPath`

### Requirement: C# Security leads say what a visitor sent

A lead SHALL say that it uses request data if its value comes straight from a visitor: from the request, an upload, a
bound property, an input of a WebForms page, or an argument of a method that a request or a message calls. An argument
that is a service SHALL NOT count.

#### Scenario: An argument of an action

- **WHEN** a public method of a controller joins its argument to a query, and a private method does the same
- **THEN** the first lead says that it uses request data and the second does not

#### Scenario: Other handlers of a request

- **WHEN** a gRPC service, a message consumer of MassTransit or an Azure Function joins a value of its argument to a
  query
- **THEN** each lead says that it uses request data

#### Scenario: A request that a base class holds

- **WHEN** a controller extends a class that no file and no rule names, and joins `Request.Query["name"]` to a query
- **THEN** the lead says that it uses request data

#### Scenario: A minimal API

- **WHEN** `app.MapGet("/", (string id, IStore store) => ...)` opens a file named `id` and one that `store` names
- **THEN** only the first lead says that it uses request data

### Requirement: Pages yield markup that nothing encodes

The reader SHALL supply `rawHtml` for each line of a Razor file or a WebForms page that writes a value with no encoding.
A constant, an encoded or a sanitized value, a translation and a control's id SHALL stay clear, and so SHALL a comment.

#### Scenario: Markup in a Razor file

- **WHEN** a `.cshtml` file holds `@Html.Raw(Model.Bio)`, or a `.razor` file holds `@((MarkupString)Bio)`
- **THEN** Security supplies `rawHtml` at that line
- **AND** `@Html.Raw("<br>")`, `@Html.Raw(Json.Serialize(Model))` and `@@Html.Raw(text)` yield none

#### Scenario: An encoded output beside a raw one

- **WHEN** one line of a page holds `@Html.Raw(Html.Encode(Model.Title)) @Html.Raw(Model.Body)`, or one line of a Blade
  file `{!! e($title) !!} {!! $body !!}`
- **THEN** each line yields `rawHtml`

#### Scenario: A WebForms page

- **WHEN** an `.aspx` file writes `<%= Request["name"] %>` and `<%# Eval("Notes") %>`
- **THEN** each yields `rawHtml`
- **AND** `<%: Request["name"] %>`, `<%= Name.ClientID %>` and an output inside `<%-- --%>` yield none

#### Scenario: A control in the code behind

- **WHEN** the class of a page sets `Result.Text` of a `Label` or `Box.InnerHtml` from the request
- **THEN** each yields `rawHtml` and says that it uses request data

### Requirement: C# package uses and project rows come from the source reader

For Tech Stack the source reader SHALL return each use of a type, a member or an extension method that a known package
ships, with the package, file, line and API. Only a package that the build files declare, or that such a package brings
in, SHALL have a use. The reader SHALL mark a package as incomplete for a file if it leaves uses out. It SHALL return
the rows of the .NET project files with their lines, and a computed value as written. The rows of all these files
together SHALL have a limit.

#### Scenario: A type of a package

- **WHEN** a file with `using Newtonsoft.Json;` calls `JsonConvert.SerializeObject(visit)`
- **THEN** the result holds one use of `Newtonsoft.Json` with the API `JsonConvert.SerializeObject` at that line

#### Scenario: An extension method in a shared namespace

- **WHEN** a file with no using of its own calls `services.AddHangfire(...)`, and `Hangfire` is among the project's
  usings
- **THEN** the result holds one use of the package that ships the method
- **AND** `services.AddLogging()` in the same file is no use of that package

#### Scenario: What a member returns

- **WHEN** a file calls `builder.Build().BeginLifetimeScope()` on a `ContainerBuilder` of Autofac
- **THEN** the result holds `ContainerBuilder.Build` and `ILifetimeScope.BeginLifetimeScope`, each named after the type
  that declares it
- **AND** what a class of the repository inherits from a type of a package is a use too

#### Scenario: The parameter of a lambda

- **WHEN** a file calls `services.AddDbContext<ClinicContext>(options => options.EnableDetailedErrors())`
- **THEN** `EnableDetailedErrors` is a use of Entity Framework, because `AddDbContext` gives its lambda these options
- **AND** a lambda in a named argument has the type of the parameter with that name, or none

#### Scenario: An attribute with a type argument

- **WHEN** a file writes `[ValueObject<int>]` and a visible package ships `ValueObjectAttribute<T>`
- **THEN** the result holds one use of that package

#### Scenario: A file with very many uses

- **WHEN** a file has more than 200 uses of packages
- **THEN** the result keeps 200 of them, the first use of each name before a repeated one
- **AND** each package that lost a use is marked as incomplete for that file

#### Scenario: A type of the repository with the same name

- **WHEN** a project declares its own `JsonConvert` in the file's namespace
- **THEN** its use is no use of a package

#### Scenario: A package that the repository builds

- **WHEN** a repository builds `Acme.Billing`, and other projects of it declare that package
- **THEN** no use names `Acme.Billing`, and the packages that it brings in still have theirs

#### Scenario: A package the reader doesn't know

- **WHEN** a project declares a package whose types the reader has no list of
- **THEN** the result holds no guessed use, and Tech Stack marks the package's call coverage as incomplete

#### Scenario: Project files

- **WHEN** a `.csproj` declares `PackageReference` items with a version attribute, a version element, no version and
  `VersionOverride`, beside `Directory.Packages.props`, `Directory.Build.props` and `packages.config`
- **THEN** the result holds each row with its line, whether it has a condition, and its version as written

#### Scenario: A computed value

- **WHEN** a version is `$([MSBuild]::Add(1, 2)).0`
- **THEN** the row holds that text with its line, and Tech Stack reports the version as a gap

#### Scenario: A hostile project file

- **WHEN** an XML file nests elements thousands of levels deep, declares entities or ends in the middle of an element
- **THEN** the reader keeps the rows before the error, expands no entity and reads the other files

#### Scenario: Very many project files with very many rows

- **WHEN** a thousand project files hold five thousand package rows each, or import a shared file with that many
- **THEN** the read ends inside its memory limit and returns the rows of the first files
- **AND** each project past the limit names the line at which its rows end, and Tech Stack reports it as a gap

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds C# files and their project files
- **THEN** the result holds neither package uses nor package rows

### Requirement: The C# grammar stays inside the build and read limits

The source reader with the C# grammar SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile C# file
SHALL NOT end the read of the files beside it. The C# grammar SHALL change no candidate and no map entry of another
language.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with the C# grammar
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A deeply nested file

- **WHEN** a C# file nests blocks or expressions thousands of levels deep
- **THEN** the reader ends with no stack overflow
- **AND** every other file of the batch is mapped

#### Scenario: C# beside Java

- **WHEN** a Java file and a C# file each declare a class `Acme.Billing.Invoice`, and a file of each language uses that
  name
- **THEN** each file references the class of its own language alone
