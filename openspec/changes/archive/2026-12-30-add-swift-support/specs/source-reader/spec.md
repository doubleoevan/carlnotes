## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte, Ruby and Swift SHALL have full support. The map
SHALL include named symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside
shared checks. Other inspectable languages SHALL retain read-only support with their existing declarations, imports and
signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Scala script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Scala keeps its earlier map entries and shared checks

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
- **THEN** the PHP files and the Ruby script get ranged symbols, resolved imports and calls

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

#### Scenario: Single-file components beside ordinary modules

- **WHEN** one selection contains `Card.vue`, `List.svelte`, `store.svelte.ts`, `state.svelte.js` and `notes.scala`
- **THEN** the first two get Vue and Svelte syntax support, including their templates
- **AND** the next two use the ordinary TypeScript and JavaScript readers and Scala keeps its line checks

#### Scenario: A Rails application beside a Scala script

- **WHEN** a selection holds a Rails application and a Scala script
- **THEN** the Ruby files get ranged symbols, resolved imports and calls
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Ruby file with a syntax error

- **WHEN** one Ruby file has a method with no `end` and another ends a method body with `render json:`, which Ruby
  accepts and the grammar does not
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

### Requirement: Files read as lines stay in scope

A file of a language that the source reader reads as lines SHALL have an entry in the map and SHALL never count as
unread. Carl SHALL read it, and the rules that apply to every language SHALL run on it.

#### Scenario: A mixed TypeScript, Go and Rust repository

- **WHEN** a selection holds TypeScript, Go and Rust files beside Scala and Dart files
- **THEN** the Scala and Dart files are mapped with their language, hash, size and line count
- **AND** no file is unread and no reader gap is recorded
- **AND** a rule for every language that matches a Scala file gives a candidate for it

## ADDED Requirements

### Requirement: Swift symbols span their declarations
For iOS, macOS, package and server code the reader SHALL record names, kinds, containing symbols and inclusive ranges for functions, methods, initializers, computed properties, classes, structs, enums, actors, protocols and extensions. Attributes and leading documentation belong to the range. A malformed declaration SHALL NOT hide independent symbols.

#### Scenario: A computed property inside an extension
- **WHEN** an extension adds a documented property with a getter followed by a method
- **THEN** a citation inside the getter selects that property and its container without including the next method

#### Scenario: Declarations with the same base name
- **WHEN** two initializers use different argument labels and one has attributes
- **THEN** each keeps its own lines and container even if a call cannot be disambiguated

### Requirement: Swift resolves names within selected targets
The reader SHALL use prepared text with tree-sitter-swift 0.7.4, retain original ranges and derive membership from literal package targets and Xcode source membership including synchronized groups, exceptions and shared files. It SHALL resolve references within each target without explicit imports, local imports and proven package products. Missing project data SHALL use directory boundaries with uncertainty recorded. No repository code SHALL execute.

#### Scenario: Two targets have a Store
- **WHEN** the app calls Store without an import and another target defines its own Store
- **THEN** the app references its own declaration and records the call with a line, even across split batches
- **AND** a file shared by both targets keeps separate resolutions without joining those two types

#### Scenario: Membership changes
- **WHEN** a package uses custom paths, explicit sources and excludes, or a synchronized Xcode directory removes an exception
- **THEN** each selected file belongs only to the resulting targets and an excluded path cannot supply an edge

#### Scenario: Unreadable metadata
- **WHEN** neither target description can be read
- **THEN** separate package roots and source directories remain separate and the coverage note identifies the fallback

### Requirement: Swift relationships retain uncertain callers
The map SHALL connect extensions to their owners and requirements to proved implementations. It SHALL emit file references, callers, calls and forwarders for explicit re-exports and type aliases. A possible use with no unique destination SHALL remain in scope with an explanation. No framework call list SHALL classify Swift operations or changes between releases.

#### Scenario: A protocol default and an override
- **WHEN** an extension supplies a default and a conforming type supplies its own implementation
- **THEN** the related declarations remain reachable and an existential call with no unique receiver has no invented destination

#### Scenario: An uncertain dispatch
- **WHEN** overloads, key paths, Objective-C bridging, missing files or a split prevent proof of a link
- **THEN** the read names the limitation, retains plausible callers and refuses to claim a precise edge or a proved unused declaration

### Requirement: Swift fits the existing reader envelope
At the current inspection size limit every kind SHALL meet the existing time, memory and output budgets with two worker slots on both Swift-only and mixed scaled selections. CarlNotes builds and tests SHALL need neither Swift nor Xcode.

#### Scenario: Large repeated projects
- **WHEN** the two selections reach 345,000,000 bytes
- **THEN** each copied target resolves within its project, each measured limit retains at least half its headroom and the report records elapsed time, peak memory and binary sizes before and after

#### Scenario: Large project metadata
- **WHEN** an OpenStep project up to 4 MB or Xcode 27 JSON project up to 2 MB assigns a file to two targets
- **THEN** keep both memberships without increasing ordinary source limits
- **AND** XcodeGen or Tuist inputs without a usable project yield folder membership and a note
