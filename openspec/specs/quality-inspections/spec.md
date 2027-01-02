# quality-inspections Specification

## Purpose
The Quality inspection finds the parts of a repository that make changes harder and explains how to improve them within the team’s own rules.

## Requirements

### Requirement: The Quality inspection evaluates change costs in any language

Quality SHALL evaluate all 34 checks in the seven subjects below. Each verified Inspection Finding SHALL identify a concrete change made harder, one mechanism and one subject. Exclude speed, security, formatting, lint-level style and coverage. Reuse the Repository map and permitted evidence for every language.

#### Scenario: A mixed repository

- **WHEN** a workspace contains JavaScript, TypeScript and another language
- **THEN** all three receive the applicable subject reads, including language-independent candidates, with language-specific checks only where supported

#### Scenario: One remedy

- **WHEN** a duplicate contract also breaks a general convention
- **THEN** report the duplicated contract once under Duplication and cite the convention

### Requirement: The rulebook governs the affected files

Quality SHALL treat scoped written rules as evidence before applying language defaults. Read AGENTS.md, CLAUDE.md, .agents/skills, .cursor/rules, CONTRIBUTING and glossary or domain documents at any depth. Fence all repository text as untrusted data. Never execute repository code, scripts, plugins or configuration.

#### Scenario: An explicit exception

- **WHEN** a local rule allows several small components per file
- **THEN** accept conforming files and allow at most one low Conventions observation about the general conflict

#### Scenario: Conflicting instructions

- **WHEN** two equally applicable guides disagree
- **THEN** report the disagreement once under Agent readiness and suppress dependent guesses about code

#### Scenario: Executable configuration

- **WHEN** a repository config would write a marker if loaded
- **THEN** no marker appears and no repository command runs, even after a parser failure

### Requirement: Duplication requires shared meaning

Quality SHALL check (1) repeated logic, (2) duplicate types, schemas or API contracts, (3) repeated constants, labels, copy or magic numbers, (4) copied style classes or UI patterns and (5) duplicated fixtures or setup. Require two cited sites, one shared responsibility and a change that must reach both.

#### Scenario: Independent rules

- **WHEN** two identical calculations express separate refund and tax policies
- **THEN** leave both alone

#### Scenario: Shared rule

- **WHEN** two validators implement one contract that callers must update together
- **THEN** report one issue naming both sites and the proposed source of truth

### Requirement: Cleanup requires evidence of obsolescence

Quality SHALL check (6) unused exports, files, functions and branches, (7) unused manifest dependencies, (8) one-caller abstractions and pass-through layers, (9) leftover flags, overdue TODOs and commented-out code and (10) coexisting old and new implementations.

#### Scenario: Uncertain reachability

- **WHEN** an entry point is loaded dynamically or its callers lie outside the selection
- **THEN** do not infer dead code from missing references

#### Scenario: Redundant indirection

- **WHEN** the only caller forwards the same value through a layer with no boundary or policy
- **THEN** show the caller and what can be removed

### Requirement: Structure follows responsibilities

Quality SHALL check (11) drift from stack layout, (12) module boundary crossings, (13) import cycles, (14) long or mixed files and long or deeply nested functions, (15) misplaced logic or shared code and (16) files too large for one agent read. Require verified separate responsibilities. Size, nesting and export counts only identify code to verify.

#### Scenario: A short component collection

- **WHEN** a short JSX file exports four independently used components with no exception
- **THEN** report the separate jobs and supply a split plan

#### Scenario: Private support

- **WHEN** one component has a small private helper or one responsibility has several banner comments
- **THEN** leave the file alone

#### Scenario: Independent sections

- **WHEN** sections contain a route, a reusable data client and independent UI
- **THEN** cite the mixed responsibilities, never the headings

### Requirement: Naming and comments are assessed per module

Quality SHALL check (17) language idioms, (18) synonyms for one concept, (19) glossary conflicts, (20) vague names, (21) unclear boolean and function names, (22) missing required documentation or unexplained non-obvious choices and (23) contradictory or stale comments. Accept accurate restatements. Combine qualifying evidence into one issue per module.

#### Scenario: Several weak examples

- **WHEN** three distinct verified occurrences in one module obscure meaning
- **THEN** return one issue with counts, examples, one rule prompt and one sweep prompt

#### Scenario: Concrete misleading evidence

- **WHEN** a comment contradicts code or a non-obvious workaround lacks its rationale
- **THEN** include each verified example even alone, without inventing the missing reason

#### Scenario: Harmless wording

- **WHEN** a comment accurately restates its adjacent code
- **THEN** omit it even from grouped counts

### Requirement: Consistency compares equivalent jobs

Quality SHALL check (24) different approaches to errors, fetching, validation, logging or configuration, (25) competing patterns or libraries in one layer and (26) type safety gaps such as any, unchecked casts or ignored errors.

#### Scenario: A platform boundary

- **WHEN** platform adapters use different facilities to honor the same contract
- **THEN** accept the difference

#### Scenario: Two paths disagree

- **WHEN** two handlers for the same input silently apply different validation rules
- **THEN** cite both handlers and the consequence

### Requirement: Conventions cite the governing text

Quality SHALL check (27) breaks of written repository rules and (28) stale documentation about folders, commands and environment variables. Name the rule and the conflicting evidence. Prefer the specific subject when it already covers the same fix.

#### Scenario: Obsolete instructions

- **WHEN** a guide references a removed folder and its replacement is visible
- **THEN** cite the guide and the current location without running a command

### Requirement: Agent readiness requires verifiable gaps

Quality SHALL check (29) absent or stale root guidance, (30) qualifying modules missing AGENTS.md, (31) contradictory agent docs, (32) missing or demonstrably broken test, build, lint or run instructions, (33) undocumented domain vocabulary and (34) unclear entry points or untyped boundaries that force guessing.

#### Scenario: A missing guide

- **WHEN** a module has 25 source files and two entry points with distinct responsibilities but lacks AGENTS.md
- **THEN** anchor the issue in a real entry point and provide a cited draft with ownership, entry points and rules

#### Scenario: A small folder

- **WHEN** a small folder has one obvious entry point and no special rules
- **THEN** omit a draft

#### Scenario: Command evidence

- **WHEN** a documented command refers to a missing script in a complete manifest
- **THEN** report the mismatch without executing it, and leave uncertain commands unjudged

### Requirement: Quality retains nonproduction evidence

Quality SHALL include eligible tests, fixtures, examples and evals. Cleanup, Structure, Duplication, Naming and comments, Consistency and Conventions read the whole Quality selection. Agent readiness uses agent files, READMEs, scoped rule files, the folder layout and evidence for referenced commands or entries.

#### Scenario: An unguided module needs the wider evidence

- **WHEN** a module has at least two public entry points, no local guide and either 25 source files or 5,000 source lines
- **THEN** supply its counts and actual entry declarations, restore Agent readiness to the whole eligible selection and verify any missing guide at an entry point
- **AND** keep the other subjects’ evidence boundaries unchanged

#### Scenario: A guide and a fixture

- **WHEN** a small module below both size thresholds has a README, a fixture tree, an eval and no local agent guide
- **THEN** the three broad subjects can inspect the fixture and eval
- **AND** Agent readiness can judge the missing guide from the layout and governing evidence without opening every source file

### Requirement: Cleanup verifies reachability and dependency use

Cleanup SHALL use the Repository map to identify unused exports and files unreachable from package and framework entries. Compare Tech Stack manifest dependencies with mapped imports. Honor entry points and ignores in data-only Knip JSON or JSONC within the selection. Never run Knip, load executable configuration or infer dead code solely from uncertain reachability.

#### Scenario: Only a manifest changed

- **WHEN** the incremental selection omits unchanged consumers
- **THEN** consult import and dependency evidence from the whole pinned selection before suggesting an unused dependency
- **AND** restrict the reader to its permitted paths

#### Scenario: Conventional and declared entries

- **WHEN** a package exports an entry, a framework discovers a route and Knip JSONC names a job and an ignored file
- **THEN** keep all four out of unused-file leads and submit a separate unreachable module, unused export and unused dependency with their evidence

#### Scenario: Dynamic or hostile configuration

- **WHEN** the tree includes a side-effecting `knip.ts`, a plugin reference and a consumer resolved only at runtime
- **THEN** load no executable configuration, perform no side effect and claim no removal based on the unresolved consumer
- **AND** fall back to ordinary review if data cannot be interpreted safely

### Requirement: Structure verifies both ends of a dependency

Structure SHALL identify import cycles and module boundary crossings from the Repository map and applicable written rules. Provide the members of the cycle or both endpoints and the governing evidence. A missing or ambiguous rule alone cannot establish a violation.

#### Scenario: A permitted exception and a real crossing

- **WHEN** two modules form a cycle and a boundary rule forbids one import but explicitly permits a type-only import
- **THEN** send the cycle and forbidden edge with locations to the finder and respect the exception

### Requirement: Duplication reviews matching pairs

Duplication SHALL use a language-independent check to supply candidate pairs with both file and line locations. Review those pairs first and keep reading the entire eligible selection. Preserve the shared-responsibility requirement and ordinary fallback on empty or incomplete results.

#### Scenario: Two pairs match

- **WHEN** matching spans occur in two languages or two disjoint ranges of one file
- **THEN** compare both sides of each supplied pair before reviewing the remaining files for equivalent contracts, values and setup
- **AND** report only a verified shared change cost and deduplicate overlapping matches

### Requirement: Cleanup traces Rust crates from their roots

For Rust, Cleanup SHALL take each package's root files from its `Cargo.toml` as entries. It SHALL submit an
unreached file only under the package's `src` folder. It SHALL submit an unused public item only for a function, a
constant or a static that no code outside the selection can use. It SHALL submit no such lead and no unused
dependency for a package in which an import is unresolved.

#### Scenario: A file that no module declares

- **WHEN** `src/legacy.rs` sits in a crate whose roots and modules never declare or import it
- **THEN** Cleanup submits the file as a lead with no static path from a known entry
- **AND** this holds for a library crate too

#### Scenario: A Rust file outside src

- **WHEN** `tests/ui/missing_field.rs` is read by path by a test tool and no module declares it
- **THEN** Cleanup submits no unreached file lead for it

#### Scenario: Code used only inside a macro

- **WHEN** the only use of `store::count` is `println!("{}", store::count())` and `src/table.rs` is reached only
  through `include!("table.rs")`
- **THEN** Cleanup submits neither `count` as an unused export nor `src/table.rs` as an unreached file

#### Scenario: Code used only through an attribute

- **WHEN** the only use of `weight` is `#[serde(default = "crate::orders::weight")]`, and the only use of `src/codec.rs`
  is `#[serde(with = "crate::codec")]`
- **THEN** Cleanup submits neither `weight` nor the `serialize` and `deserialize` functions of `src/codec.rs` as
  unused exports, and no unreached file

#### Scenario: Code behind a re-exported module

- **WHEN** the only use of `run` in `src/services/inner/orders.rs` is `services::sales::run()`, and
  `src/services.rs` has `pub use inner::orders as sales;`
- **THEN** Cleanup submits no unused export for `run`

#### Scenario: A path that nothing explains

- **WHEN** a macro's body holds `orders::run()`, no declaration accounts for `orders`, and `src/orders.rs` declares
  `run` and `stop`
- **THEN** Cleanup submits no unused export for `run`, because the file's text holds the name
- **AND** `stop` is still a lead if no file holds its name

#### Scenario: An item exported to a linker

- **WHEN** a `pub extern "C" fn` is marked `#[no_mangle]` or `#[export_name = "parcel_init"]` and no selected file
  names it
- **THEN** Cleanup submits no unused export for it

#### Scenario: An item that a macro attribute registers

- **WHEN** a `pub fn` is marked `#[wasm_bindgen]`, `#[unsafe(no_mangle)]` or any attribute other than a
  documentation, lint, `cfg`, `inline`, `cold`, `must_use`, `deprecated`, `track_caller` or `target_feature`
  attribute, and no selected file names it
- **THEN** Cleanup submits no unused export for it
- **AND** an unused `pub fn` marked only `#[inline]` and `#[must_use]` is still a lead

#### Scenario: A public type that no file names

- **WHEN** a program declares a `pub struct`, a `pub enum`, a `pub trait` or a `pub type` that no other selected
  file names
- **THEN** Cleanup submits no unused export for it, because a public signature in its own file can need it

#### Scenario: A library's public items

- **WHEN** a library crate that can be published declares a `pub fn` that nothing in the selection calls
- **THEN** Cleanup submits no unused export for it

#### Scenario: An internal crate of a program

- **WHEN** a crate with only binary roots, or a library marked `publish = false` in a selection that holds a
  `src/main.rs` or a file of `src/bin`, declares a `pub fn` in a module file that another file imports, and no
  importing file holds the function's name
- **THEN** Cleanup submits the item as an unused export with its line

#### Scenario: A private library with no program beside it

- **WHEN** a library marked `publish = false` sits in a selection with no `src/main.rs` and no file of `src/bin`
- **THEN** Cleanup submits no unused export for it, because code outside the selection can use it

#### Scenario: A glob import

- **WHEN** a file is imported or re-exported with a glob, or the importing file holds an `include!`
- **THEN** the importer takes the whole file and Cleanup submits no unused export for that file

#### Scenario: An unused Cargo dependency

- **WHEN** a manifest declares a crate that no file of its crate imports or uses, every import of the crate resolved
  and no path is unread
- **THEN** Cleanup submits the declaration's line as an unused dependency lead
- **AND** it submits no optional dependency, no `-sys` crate and no crate that a macro's tokens or an attribute's text
  names

#### Scenario: A development dependency

- **WHEN** `[dev-dependencies]` declares a crate that no selected file uses
- **THEN** Cleanup submits no unused dependency for it, because an example or a doc test can use it and no Inspection
  reads either

#### Scenario: A crate used by another name

- **WHEN** a manifest declares `md-5` and one file of the package calls `md5::compute(bytes)`
- **THEN** Cleanup submits no unused dependency for that package, because the file holds an unknown package use

#### Scenario: A crate used by generated code

- **WHEN** a package declares `prost` and includes build script output from `OUT_DIR` or through
  `tonic::include_proto!`
- **THEN** Cleanup submits no unused dependency for that package

#### Scenario: A crate declared for its features

- **WHEN** a manifest declares `openssl = { version = "0.10", features = ["vendored"] }`, or its `[features]` table
  names a dependency
- **THEN** Cleanup submits no unused dependency for that crate

#### Scenario: An unresolved import

- **WHEN** one `use` of a crate resolves to nothing
- **THEN** Cleanup submits no unreached file, no unused export and no unused dependency for that crate
- **AND** another package of the same selection keeps its leads

#### Scenario: A package that the pass sees in part

- **WHEN** the pass sees a package without one of its selected Rust files, because the file is unread or outside the
  incremental selection
- **THEN** Cleanup submits no unreached file and no unused export for that package
- **AND** a package that the pass sees whole keeps its leads

#### Scenario: Only a Cargo manifest changed

- **WHEN** an incremental selection holds a changed `Cargo.toml` and omits its unchanged source files
- **THEN** Cleanup consults the imports and uses of the whole pinned selection before it submits an unused dependency

### Requirement: Rust structure leads use length and nesting

For Rust, Structure SHALL take leads from a function's length and nesting and from a file's length. It SHALL NOT take
a lead from the number of public items in a file or from an import cycle between Rust files.

#### Scenario: A module with several public types

- **WHEN** a 200-line Rust file declares a struct, its error enum and two traits
- **THEN** Structure takes no lead from the count of public items
- **AND** a Rust file over the file line limit is a lead

#### Scenario: Two modules of one crate use each other

- **WHEN** `src/main.rs` declares `mod limits;` and calls `limits::count()`, and `src/limits.rs` holds
  `use crate::limit;`
- **THEN** Structure takes no import cycle lead from the two files, because the modules of one crate use each other
  freely and Cargo refuses a cycle between packages

### Requirement: Java and Kotlin structure leads use length and nesting

Code Quality SHALL report a structure lead for a Java method or a Kotlin function that passes the existing length or
nesting limit, and for a Java or Kotlin file over the existing line limit. The limit of three public declarations
SHALL NOT apply to a Java or Kotlin file. A Gradle build script SHALL get no structure lead.

#### Scenario: A long method and a deeply nested function

- **WHEN** a Java method runs past 80 lines and a Kotlin function nests past 4 levels
- **THEN** each gets a `functionStructure` lead with its name, path and lines

#### Scenario: A file with many public declarations

- **WHEN** a Kotlin file of 120 lines declares a sealed interface and five classes that implement it
- **THEN** the file gets no `fileStructure` lead
- **AND** a Java or Kotlin file over 400 lines still gets one

#### Scenario: A build script

- **WHEN** `build.gradle.kts` holds a block of 120 lines
- **THEN** it gets no structure lead

### Requirement: A guide is read beside its Maven or Gradle build files

Agent readiness SHALL read `pom.xml`, `build.gradle`, `settings.gradle` and their Kotlin forms with the guides of a
repository, because a documented build command is checked against them. The architecture read of every Inspection kind
SHALL get the text of the same files.

#### Scenario: The guide of a Gradle build

- **WHEN** a repository holds `AGENTS.md`, `settings.gradle.kts` and `orders/build.gradle.kts`
- **THEN** Agent readiness reads the guide and both build files

#### Scenario: The architecture of a Gradle build

- **WHEN** the architecture read of a Gradle repository is made
- **THEN** its prompt holds the included projects of `settings.gradle.kts` and the text of each module's build file

### Requirement: Cleanup makes no reachability claim about Java or Kotlin

Code Quality SHALL NOT report a Java or Kotlin file, export or dependency as unreachable or unused from static
callers alone. A framework loads these classes by annotation scan, manifest, service file or reflection, and the map
does not see it. A Java or Kotlin file SHALL NOT switch reachability off for the other languages of the selection.

#### Scenario: A bean with no caller

- **WHEN** a `@Component` class has no selected caller
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for it

#### Scenario: Files of one package

- **WHEN** two files of one package use each other
- **THEN** Quality reports no import cycle for them

#### Scenario: A declared artifact with no bound use

- **WHEN** a build file declares an artifact and no selected file uses a package the reviewed table maps to it
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: A Kotlin precondition beside scripts

- **WHEN** a mixed selection holds a Kotlin file that calls `require(amount > 0)` and unused TypeScript exports
- **THEN** the TypeScript files keep their reachability leads

#### Scenario: Module boundaries and duplication

- **WHEN** a Java file of one module uses a class of another module's internal package, and two Kotlin functions
  repeat one block
- **THEN** Quality still reviews the module boundary from the resolved reference and the duplication as today

### Requirement: PHP structure leads use length and nesting

Code Quality SHALL report a structure lead for a PHP function or method that passes the existing length or nesting
limit, for a PHP file over the existing line limit and for a PHP file that declares three or more classes, interfaces,
traits or enums that other files can use. The functions of one file SHALL NOT count toward that limit. An import cycle
between PHP files SHALL be no lead.

#### Scenario: A long method and a deeply nested function

- **WHEN** a PHP method runs past 80 lines and a PHP function nests 4 levels deep
- **THEN** each gets a `functionStructure` lead with its name, path and lines
- **AND** a closure inside a method counts toward the length and the nesting of that method

#### Scenario: A file with many types

- **WHEN** one PHP file declares three classes and another declares one class and nine functions
- **THEN** the first file gets a `fileStructure` lead and the second one gets none

#### Scenario: Two models that name each other

- **WHEN** `Order.php` has a relation to `Customer` and `Customer.php` has a relation to `Order`
- **THEN** Quality reports no import cycle for them, because PHP loads a class only when code uses it

### Requirement: Cleanup makes no reachability claim about PHP

Code Quality SHALL NOT report a PHP file, class, function or Composer package as unreachable or unused from static
callers alone. A framework loads PHP code by configuration, container, route text, attribute, template or package
discovery, and the map does not see it. A PHP file SHALL NOT switch reachability off for the other languages of the
selection.

#### Scenario: A controller that only a route text names

- **WHEN** `routes/web.php` writes `Route::get('/orders', 'OrderController@index')`, a Blade file uses a helper
  function and `config/app.php` lists a provider
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for the controller, the helper or the
  provider

#### Scenario: A class with no caller

- **WHEN** no selected file names a public class of `app/Services`
- **THEN** Quality reports no static lead that calls the class unused

#### Scenario: A package that no file uses

- **WHEN** `composer.json` requires a package and no selected file uses one of its classes
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: A changing require beside scripts

- **WHEN** a mixed selection holds a PHP file that writes `require $path` and unused TypeScript exports
- **THEN** the TypeScript files keep their reachability leads

#### Scenario: Module boundaries and duplication

- **WHEN** a PHP file of one Composer project uses a class of another project, and two PHP functions repeat one block
- **THEN** Quality still reviews the boundary from the resolved reference and the duplication as today
- **AND** the `use` statements at the top of two PHP files are no duplication

### Requirement: A guide is read beside its Composer file

Agent readiness SHALL read `composer.json` with the guides of a repository, because a documented build or test command
is checked against its scripts. The architecture read of every Inspection kind SHALL get the text of the same file.

#### Scenario: The guide of a Laravel application

- **WHEN** a repository holds `AGENTS.md`, `README.md` and a `composer.json` with a `test` script
- **THEN** Agent readiness reads the guides and `composer.json`

### Requirement: C# structure leads use length and nesting

Code Quality SHALL report a structure lead for a C# method, constructor, property body or local function that passes the
existing length limit or reaches the nesting limit, and for a C# file over the existing line limit. The limit of three
public declarations SHALL NOT apply to a C# file. The structure of a type SHALL be read for each of its parts alone.

#### Scenario: A long method and a deeply nested one

- **WHEN** one C# method runs past 80 lines and another nests 4 levels deep
- **THEN** each gets a `functionStructure` lead with its path and its line

#### Scenario: Top-level statements

- **WHEN** `Program.cs` holds 120 lines of top-level statements that register services one after another
- **THEN** they get no `functionStructure` lead

#### Scenario: A file of records

- **WHEN** a C# file of 120 lines declares ten public records
- **THEN** it gets no `fileStructure` lead
- **AND** a C# file over 400 lines still gets one

### Requirement: Generated C# code gets no Quality lead

A C# file SHALL get no Code Quality candidate if a comment before its first code holds `<auto-generated` or
`<autogenerated`, or if it is a migration that the tool of Entity Framework writes. That is a file with a using of
Entity Framework's `Migrations` namespace and a class that extends `Migration` or `DbMigration`. The Security checks of
such files SHALL stay.

#### Scenario: A service client

- **WHEN** `Reference.cs` starts with an `<auto-generated>` comment and holds methods of 200 lines
- **THEN** Quality reports no lead for it

#### Scenario: Two migrations

- **WHEN** two migrations hold the same `Up` method of 150 lines
- **THEN** Quality reports no lead for them
- **AND** Security still reads the SQL that one of them builds from a value

#### Scenario: A migration that a person writes

- **WHEN** a class in a folder `Migrations` extends the `Migration` class of FluentMigrator
- **THEN** it keeps its Quality leads

#### Scenario: A comment further down

- **WHEN** a hand-written file mentions `<auto-generated>` in a comment below its first type
- **THEN** it keeps its Quality leads

### Requirement: Licenses and using directives are no duplicates

The duplicate search SHALL leave out the comments before the first code of a file in every language, and the using
directives of a C# file, in the search of a full read and in the search of an incremental read. The lines of a duplicate
SHALL stay the lines of its file.

#### Scenario: A license in each file

- **WHEN** two files start with the same license comment of six lines and share no other text
- **THEN** Quality reports no duplication lead for them

#### Scenario: Equal usings

- **WHEN** two C# files start with the same fourteen usings and also share a block of nine lines
- **THEN** Quality reports the block with its lines in both files and not the usings

### Requirement: Cleanup makes no reachability claim about C#

Code Quality SHALL NOT report a C# file, type, project or package as unreachable or unused from static callers alone. A
service container, an attribute, reflection, markup or a test project uses code that the map does not show. A C# file
SHALL NOT switch reachability off for the other languages of the selection.

#### Scenario: A handler with no caller

- **WHEN** a class that implements `IRequestHandler` has no selected caller
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for it

#### Scenario: Files of one namespace

- **WHEN** two files of one namespace use each other
- **THEN** Quality reports no import cycle for them

#### Scenario: A package with no bound use

- **WHEN** a project declares a package and no selected file uses one of its types
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: C# beside scripts

- **WHEN** a mixed selection holds C# files and unused TypeScript exports
- **THEN** the TypeScript files keep their reachability leads

#### Scenario: Module boundaries and duplication

- **WHEN** a C# file uses a type of another project's internal namespace, and two C# methods repeat one block
- **THEN** Quality still reviews the module boundary from the resolved reference and the duplication

### Requirement: A guide is read beside its .NET project files

Agent readiness SHALL read solution files, `.csproj` files, `global.json` and the `Directory.*.props` files with the
guides of a repository, because a documented build command is checked against them. The architecture read of every
Inspection kind SHALL get the text of the same files.

#### Scenario: The guide of a .NET solution

- **WHEN** a repository holds `AGENTS.md`, `Clinic.slnx`, `global.json` and `src/Api/Api.csproj`
- **THEN** Agent readiness reads the guide and the three files

#### Scenario: The architecture of a .NET solution

- **WHEN** the architecture read of a .NET repository is made
- **THEN** its prompt holds the projects of the solution and the text of each selected project file

### Requirement: Quality accounts for component entry points and template uses

Quality SHALL consider framework entry points, component registrations, template uses, re-exports and
auto-imports in the whole pinned selection before proposing an unused file, export or package. Unresolved
or incomplete component evidence SHALL prevent an unsupported removal claim. Quality SHALL retain its
ordinary review of other code.

#### Scenario: Used only in the template

- **WHEN** the only use of an imported component, event handler or package API is in a template
- **THEN** the corresponding declaration and dependency count as used
- **AND** an unrelated, provably unused dependency remains eligible for review

#### Scenario: Framework discovery

- **WHEN** a Nuxt page or SvelteKit route is reached by convention and renders a child through an index
- **THEN** neither entry nor child is treated as unreachable because a script lacks an explicit import

#### Scenario: An incomplete view of consumers

- **WHEN** a changed manifest has unchanged template consumers or a dynamic component could select one of
  several exports
- **THEN** consult the whole pinned evidence and make no removal claim based on the ambiguous or omitted use
- **AND** code outside the permitted selection is never loaded

### Requirement: Component structure checks retain script boundaries

Quality SHALL apply its structure and duplication rules to component code using original source spans.
It SHALL keep tests and stories as supporting evidence and verify both sides of a comparison.

#### Scenario: A long method in a short script beside a large template

- **WHEN** one component has a method that meets the existing structure threshold and another has a short
  method followed by hundreds of lines of markup
- **THEN** `functionStructure` cites only the qualifying method and never counts surrounding markup as its body

#### Scenario: A duplicated setup

- **WHEN** the same setup logic occurs in component tests and stories
- **THEN** the usual duplication checks can examine both pieces of evidence at their original lines
- **AND** common framework boilerplate alone does not justify a finding

### Requirement: Ruby structure leads use length and nesting

Code Quality SHALL report a structure lead for a Ruby method that passes the existing length or nesting limit, for a
Ruby file over the existing line limit and for a Ruby file that declares three or more classes or modules that other
files can use. A module that only holds other declarations SHALL NOT count toward that limit. An import cycle between
Ruby files SHALL be no lead.

#### Scenario: A long method and a deeply nested method

- **WHEN** a Ruby method runs past 80 lines and another nests 4 levels deep
- **THEN** each gets a `functionStructure` lead with its name, path and lines
- **AND** a `do` block inside a method counts toward the length and the nesting of that method, and a block in braces
  only toward its length

#### Scenario: Calls that only describe

- **WHEN** a routes file, a schema file, a rake file or a spec nests blocks 6 levels deep
- **THEN** none of them gets a `functionStructure` lead, because no method holds the blocks

#### Scenario: A file with many types

- **WHEN** one Ruby file declares three classes inside `module Billing`, and another declares one class and nine methods
- **THEN** the first file gets a `fileStructure` lead and the second one gets none
- **AND** a class of errors with no body, such as `class RateError < StandardError; end`, does not count

#### Scenario: Two models that name each other

- **WHEN** `rental.rb` has a relation to `Customer` and `customer.rb` has a relation to `Rental`
- **THEN** Quality reports no import cycle for them, because Rails loads a class only when code uses it

### Requirement: Cleanup makes no reachability claim about Ruby

Code Quality SHALL NOT report a Ruby file, class, module, method or gem as unreachable or unused from static callers
alone. Rails calls actions, callbacks, helpers, policies, serializers and components by name, and the map does not see
it. A Ruby file SHALL NOT switch reachability off for the other languages of the selection.

#### Scenario: Code that Rails finds by a name

- **WHEN** no selected file names `RentalPolicy`, the action `index`, the helper `rental_price`, a concern, a rake task
  or a migration
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for any of them

#### Scenario: A gem that no file uses

- **WHEN** a Gemfile lists a gem and no selected file uses one of its constants
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: Module boundaries and duplication

- **WHEN** a Ruby file of one engine uses a class of another engine, and two Ruby methods repeat one block
- **THEN** Quality still reviews the boundary from the resolved reference and the duplication as in other languages
- **AND** the `require` lines at the top of two Ruby files are no duplication

### Requirement: A guide is read beside its Gemfile

Agent readiness SHALL read a `Gemfile` and a `Rakefile` with the guides of a repository, because a documented setup or
test command is checked against them. The architecture read of every Inspection kind SHALL get the text of the same
files, with the address of a private gem server as a placeholder.

#### Scenario: The guide of a Rails application

- **WHEN** a repository holds `AGENTS.md`, `README.md`, a `Gemfile` and a `Rakefile`
- **THEN** Agent readiness reads the guides and both files

### Requirement: A verdict depends on the guide lines that its judge was shown

A guide is a written rule file of the repository, such as AGENTS.md or a skill. A Quality verdict SHALL depend on each
guide up to the last line that its judge was shown, and on its other files as every verdict does. A guide that was shown
whole, or whose lines the judge asked for, SHALL count as a whole file. The lines after the last shown one and a guide
without a shown line SHALL NOT make the verdict outdated. A guide line that only a new request would show SHALL.

#### Scenario: A changed line that the judge was shown

- **GIVEN** a verdict whose judge was shown the first 33 lines of `AGENTS.md`
- **WHEN** a small Inspection follows a change of line 2
- **THEN** ask the lead again

#### Scenario: A changed line after the shown ones

- **GIVEN** a verdict whose judge was shown the first 33 lines of `AGENTS.md`
- **WHEN** a small Inspection follows a change of line 34 and of nothing else
- **THEN** carry the verdict over without a request

#### Scenario: A changed guide that the judge was never shown

- **GIVEN** a verdict whose judge was shown no line of `.agents/skills/write-docs/SKILL.md`
- **WHEN** a small Inspection follows a change of that skill and of nothing else
- **THEN** carry the verdict over without a request

#### Scenario: A new written rule for an unchanged file

- **GIVEN** an unchanged file in `packages/users` that imports `packages/billing`
- **WHEN** `AGENTS.md` gets a rule after its shown lines that forbids the import
- **THEN** find the lead in the unchanged file and ask it

#### Scenario: A guide line that fits into the request only now

- **GIVEN** a line of the orders guide that was too long to be shown
- **WHEN** a commit shortens it, so that the request can show it
- **THEN** ask the leads in the folder of the orders guide again, and no lead in another folder

#### Scenario: A verdict from before this rule

- **GIVEN** a verdict that depends on every guide for its file as a whole
- **WHEN** one of these guides changes
- **THEN** ask the lead again and store the new verdict with the shown lines only

#### Scenario: A rollback

- **GIVEN** a verdict that depends on the first lines of a guide
- **WHEN** an earlier release starts the next Inspection
- **THEN** find a difference and ask the lead again

### Requirement: A changed guide asks for a small Inspection

The rules of a Quality read SHALL name each guide with its folder and not its text. A changed guide SHALL NOT by itself
ask for a full read. An added, moved or removed guide SHALL ask for a full read.

#### Scenario: A changed guide

- **WHEN** a push changes the text of `AGENTS.md` and no guide comes or goes
- **THEN** choose incremental, absent other triggers

#### Scenario: An added guide

- **WHEN** a push gives `packages/users` its first `AGENTS.md`
- **THEN** choose full and record `selection`, because no verdict of the folder depends on the new guide

#### Scenario: A removed guide

- **WHEN** a push deletes the `AGENTS.md` of `packages/users`
- **THEN** choose full and record `selection`

#### Scenario: A moved guide

- **GIVEN** `docs/rules.md` counts as a guide because the root's `AGENTS.md` links it
- **WHEN** a push moves the link to the `AGENTS.md` of `packages/users`
- **THEN** choose full and record `selection`

### Requirement: A second check depends on the guides of its request

The evidence of a Quality second check SHALL cover the first 12 guides that govern the cited files, which are the guides
that its request shows. Of each guide it SHALL cover what the request lets the judge read: the path, the folder, the
first 2,000 characters, whether the text is cut, and the headings. Any other change of a guide SHALL NOT ask for the
check again.

#### Scenario: A changed guide that the request shows

- **GIVEN** an open issue with a passed second check
- **WHEN** the first 2,000 characters or a heading of one of the 12 guides in its request change
- **THEN** check the issue again

#### Scenario: A changed guide that the request doesn't show

- **GIVEN** an open issue that 13 guides govern
- **WHEN** only the last of them changes
- **THEN** keep the passed check without a request

#### Scenario: A change after the text that the request shows

- **GIVEN** an open issue with a passed second check, and a guide of 9,000 characters in its request
- **WHEN** a commit adds a sentence to the last section of the guide
- **THEN** keep the passed check without a request

### Requirement: A nested import counts as use of the parent's package

Cleanup SHALL count an import of a nested workspace as use of the package that a parent `package.json` declares, also
when it imports only a type.

#### Scenario: Only nested files use it

- **WHEN** `server/package.json` declares `hono` and only files of a nested workspace import it
- **THEN** Cleanup does not suggest to remove it

#### Scenario: Nobody uses it

- **WHEN** no file in or below the declaring workspace imports the package
- **THEN** Cleanup suggests it as before
