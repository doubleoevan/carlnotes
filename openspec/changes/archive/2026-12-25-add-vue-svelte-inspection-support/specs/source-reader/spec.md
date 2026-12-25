# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue and Svelte SHALL have full support. The map SHALL include named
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

#### Scenario: Single-file components beside ordinary modules

- **WHEN** one selection contains `Card.vue`, `List.svelte`, `store.svelte.ts`, `state.svelte.js` and `notes.rb`
- **THEN** the first two get Vue and Svelte syntax support, including their templates
- **AND** the next two use the ordinary TypeScript and JavaScript readers and Ruby keeps its line checks

## ADDED Requirements

### Requirement: Each component is one source file

The reader SHALL parse every inline Vue script and script setup block and Svelte instance and module script.
The reader SHALL honor supported script languages in one projected module, using the TypeScript
grammar for mixed JS and TS scripts and for Svelte's default scripts. The reader SHALL return one entry for the original path, text
hash, byte count and line count. Every location in a symbol, signal, call, candidate, package use or excerpt
SHALL use the original file's one-based lines.

#### Scenario: A Vue setup block follows an ordinary script

- **WHEN** a JavaScript script starts on line 3 and a TypeScript setup block starts on line 22 with a call on
  its opening line and another on line 29
- **THEN** the calls are on lines 22 and 29 and each script gets the checks of its language
- **AND** an import at the top of the first block and a method in the second belong to the same file

#### Scenario: A Svelte module and its instance

- **WHEN** a module script uses `module` or `context="module"` and the instance script has no `lang`
- **THEN** the instance uses the TypeScript grammar and can see the module's visible bindings
- **AND** the module cannot see an instance declaration and a local binding wins over an outer one
- **AND** the result is the same if the module appears last

#### Scenario: A single line holds several regions

- **WHEN** tags share a line with code, attributes span lines and the component contains non-ASCII text and CRLF
- **THEN** the cited lines select the original text in the component, including its first and last script lines
- **AND** two distinct uses on one line keep their own bindings

### Requirement: A damaged block leaves the other blocks usable

An unparseable or unsupported region SHALL keep its original lines and applicable shared checks. It SHALL
provide no invented declaration, call or verified package use. Independently readable regions SHALL keep their
syntax results. A line fallback alone SHALL NOT mark the file unread.

#### Scenario: One bad script

- **WHEN** a Vue script has an unfinished expression or a Svelte module uses an unsupported language and a
  second script and template are valid
- **THEN** the damaged block remains readable as lines and the other script and template still supply evidence
- **AND** no duplicate check runs on the same operation and the next file is read

#### Scenario: A damaged template expression

- **WHEN** a template expression cannot be parsed, with a valid handler elsewhere
- **THEN** the reader retries the scripts alone if the markup prevents a clean parse, preserving their ranges and keeping unreadable expressions available as lines

#### Scenario: Apparent tags inside inert text

- **WHEN** a comment, style, attribute string, quoted example or custom data block contains script-like text
- **THEN** it supplies no executable script, template call or package use
- **AND** a real script after it is read

### Requirement: Component symbols cover reactive code

The reader SHALL give functions, methods, Vue computed values and watchers, and Svelte derived values and
effects ranges through their last source line. It SHALL preserve the containing declaration and leading
documentation, and distinguish separate callbacks without inventing exported functions.

#### Scenario: Vue declarations

- **WHEN** an options object has a method, computed getter and watch handler, and setup defines a computed
  value and a watcher
- **THEN** each range covers the corresponding declaration or registration and its body
- **AND** two handlers with the same name in different containers remain distinguishable

#### Scenario: Svelte reactions

- **WHEN** an instance binds `$derived` or `$derived.by` and registers two `$effect` callbacks
- **THEN** the derived value and each effect have separate ranges and the enclosing scope is preserved
- **AND** the effects introduce no public exports

### Requirement: Templates use the component's visible bindings

The reader SHALL follow tags, event handlers and expression calls to visible script bindings. It SHALL distinguish
render-time calls from deferred handlers. Local calls SHALL be available to checks and verification without
introducing self-imports. Each call that reaches another selected module SHALL carry a reference and a call at
the original use.

#### Scenario: Component and handler aliases

- **WHEN** a template renders an imported component, passes an imported handler and calls a helper inside
  a binding, interpolation or conditional
- **THEN** the tag, handler and helper point to their bound declarations at their template lines
- **AND** a handler passed by name counts as a use even before an event fires

#### Scenario: Loop and slot locals

- **WHEN** a Vue slot or `v-for` binding, Svelte each item, snippet parameter or local callback shadows an
  imported function
- **THEN** a use of that local adds no call of the import and a use outside that scope still counts

#### Scenario: A local method makes the request

- **WHEN** a template calls a method defined in the same component and the method calls an imported function
- **THEN** the reader can connect the expression to the method and its outgoing call
- **AND** the map has no caller edge from the component back to itself

### Requirement: Component paths resolve from selected data

Relative paths, workspace entry points, TypeScript and JavaScript path settings and static bundler aliases SHALL
resolve between components and scripts in either direction. Resolution SHALL use only selected paths and literal
data. The reader SHALL never execute a config, load a plugin, read outside the selection or contact a registry.

#### Scenario: A workspace import and an index

- **WHEN** a workspace export leads to an index that re-exports a component's default under a name, then a
  second index renames it again
- **THEN** a component tag or script use through that name keeps its actual import and reaches the correct file
- **AND** another export from the same index is not evidence of a call to it

#### Scenario: A static alias

- **WHEN** a component imports a helper via `jsconfig.json`, a script imports a component via `tsconfig.json`
  and another file uses a literal bundler alias
- **THEN** each use reaches its selected target within the owning project
- **AND** a sibling project's identical alias changes none of them

#### Scenario: Dynamic and ambiguous targets

- **WHEN** an alias depends on environment data, two targets compete, a path escapes the selection, or a
  component is chosen at runtime
- **THEN** keep the consumer in scope with unresolved evidence and make no speculative edge or npm association
- **AND** an unrelated literal alias in a readable declaration can still resolve

### Requirement: Framework conventions give references and calls

A proven Nuxt auto-import or SvelteKit route dependency SHALL count as an import of its selected file.
The reader SHALL bind calls to the corresponding declarations, respect explicit local names and disabled
discovery, and keep each project and runtime scope separate.

#### Scenario: Nuxt discovers an application component and composable

- **WHEN** a page uses a nested component in PascalCase or kebab-case and calls a uniquely exported composable
  without writing either import
- **THEN** the tag and call point to the selected component and composable with their original lines
- **AND** a local component registration or import takes precedence

#### Scenario: A Nuxt server utility

- **WHEN** only a server utility exports `readCart` and server and browser code both call that name
- **THEN** the server handler binds it and the browser call gains no server import

#### Scenario: SvelteKit discovers a loader

- **WHEN** a page receives data from its matching page or layout loader and imports a component through `$lib`
- **THEN** its references include the applicable route files and the selected library component
- **AND** an unrelated endpoint, sibling route and unimported library export contribute no guessed calls

#### Scenario: The reader splits a selection

- **WHEN** a component, its index, its convention targets and its configuration arrive in different batches
- **THEN** their supported references, calls and package uses match a single read
- **AND** an unavailable target stays unresolved while the rest of the batch succeeds

### Requirement: Component operations use the existing checks

Every supported script block SHALL receive the existing JavaScript or TypeScript checks for its kind under
their current names. The reader SHALL also check work repeated by templates and reactivity and requests that
delay initial rendering. A match SHALL carry evidence of the specific operation and remain a candidate until
verified.

#### Scenario: A request during rendering

- **WHEN** a Vue `v-for` or Svelte `{#each}` evaluates a per-item request directly or through a resolved helper
- **THEN** `loopQuery` identifies the repeated expression and the actual request site
- **AND** a batched request, shared cached result or click-only handler gives no such candidate

#### Scenario: A list that grows

- **WHEN** a growing collection is rendered in full with no demonstrated limit or window
- **THEN** `unboundedRead` identifies the loop and its input
- **AND** a fixed menu, actual page bound or virtualized window stays clear

#### Scenario: Repeated deep traversal

- **WHEN** a Vue deep watch writes or sends a growing collection on repeated changes
- **THEN** `unboundedRead` identifies the watcher and the growing source
- **AND** a small literal, shallow subscription or observation of one scalar stays clear

#### Scenario: Independent page requests

- **WHEN** a confirmed page loader or async setup starts a second independent request only after awaiting
  the first and both results delay the page
- **THEN** `blockingRequest` identifies the page wait with both locations and distinguishes it from synchronous I/O
- **AND** dependent requests, prestarted promises, parallel calls and required sequencing stay clear

#### Scenario: Script parity

- **WHEN** equivalent standalone and embedded scripts contain an operation covered by an existing check
- **THEN** its check name, subject and evidence agree after translating its locations
- **AND** unrelated TypeScript, JavaScript and earlier language fixtures keep their recorded results

### Requirement: Components stay inside the existing reader limits

The reader SHALL process components inside the existing build, input, output, memory and time limits. Its
binary SHALL use the existing source reader image publication and service image copy path.

#### Scenario: Hostile or unusually dense input

- **WHEN** a component contains deeply nested markup, many expressions, a very long attribute, malformed tags
  or aliases that form a cycle
- **THEN** the reader bounds the work on that file, preserves independent results and finishes without a stack overflow

#### Scenario: Build and publish

- **WHEN** CI tests, builds and publishes the reader for a change in the crate
- **THEN** it fits the source reader job's disk, time and memory and consumers use the matching binary
- **AND** no new image build step compiles the crate
