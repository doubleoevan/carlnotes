# crates/source-reader/

The source reader: one Rust binary that parses source files for an Inspection. A RepositoryReader fetches a
repository's files, and the source reader reads their syntax. It reads files as data. It never runs repository code,
reads a path the request does not name, or opens a network connection, and `tests/no_network.rs` fails if a crate that
opens sockets joins `Cargo.lock`.

## Entry points

- `src/main.rs` reads one JSON request on the first line of standard input and the snapshot stream after it, writes one
  JSON result on standard output and ends. With `--version` it prints the binary's and the rules' versions, which the
  worker checks at its start.
- `--parse-skill-example <grammar-key>` reads one bounded expression from standard input and reports by exit status
  whether `skill_examples.rs` accepts it. It loads no packages. `skill_examples/go_expressions.rs` lists what a Go
  expression may hold. `tests/fixtures/go-examples.json` has the accepted and the refused forms. The app's tests read
  the same file, and the public checker in `carlnotes/skills` keeps a copy for its own Go parser. Change both together.
- `packages/pipeline/inspections/sourceReader.ts` starts it from the reader child and reads its result.
  `packages/contracts/sourceReader.ts` defines the request, the result and the exit codes, and
  `packages/pipeline/inspections/sourceReaderContract.test.ts` parses the binary's real output with that contract.
- An invalid request or another rules version ends with exit code 2 and one JSON line on standard error. Exit code 3 is
  the time limit and 4 the memory limit. The caller splits a batch that ends with 3, 4 or a crash.

## Layout

- `snapshot_stream.rs` reads the files one at a time from the stream the request names, so memory holds the files being
  parsed and never the selection. `snapshot_reader.rs` reads the resolver manifests first, then parses on the request's
  threads. A panic costs the one file that caused it. A stack overflow ends the whole reader, so each thread gets the
  main thread's stack size. A new thread then joins and links what they read. On Linux the main thread can't use the
  memory that the reading threads have freed, and a new thread can. That saves about 27 MB of a Tech Stack read of C#
  code at the size limit. PHP and Ruby files are linked on as many threads as read them.
- `read_request.rs` and `read_result.rs` hold the request and the result. `read_result/package_manifests.rs` holds
  the declarations of a `package.json`, a Python manifest, a `go.mod`, a `go.work`, a `Cargo.toml` and a
  `composer.json`. A dependency that a `Cargo.toml` declares is the resolver's own `CargoDependency` in
  `import_resolver/cargo_packages.rs`, which the result writes as it is. `read_result/build_files/` holds what the
  Maven, Gradle and .NET files declare, `read_result/gem_manifest.rs` the rows of a Gemfile and a gemspec, and
  `read_result/candidates.rs` the lines that the rules matched.
  `PackageCallSite::new` in `read_result/package_call_sites.rs` builds the package use of every language, and
  `read_result/listed_parts.rs` writes the parts of every file in path order. `packed_rows.rs` packs a list of rows into
  one run of bytes, and `read_result/row_packing.rs` says how it writes a symbol and a package use. `file_reader.rs`
  reads one file: its map entry, its candidates, its package calls and what it declares as a manifest.
  `file_reader/script_uses.rs` binds local value uses, handled calls and top-level receivers for entry reviews in the package read. These facts stay outside the discovery map.
  `file_reader/script_files.rs` reads a TypeScript or JavaScript file and the script of a component, and
  `file_reader/manifest_files.rs` a package manifest. `file_reading.rs` holds the result, `FileReading`. Its
  `add_operation_candidate` and `finish_walk` hold what the Python and the Rust walkers share: the candidate of an
  operation and the end of a file's walk.
  `syntax_tree.rs` parses a file under a time limit and walks its tree without recursion. It holds the two limits that
  both walkers read a value under, `MAXIMUM_VALUE_BYTES` and `MAXIMUM_LINKS`.
- `read_limits.rs` is the watchdog for time and resident memory.
- `shared_text.rs` keeps one copy of a text that many entries name, such as a path or a check's name. An entry takes 8
  bytes for it. A read at the size limit holds millions of entries, so give each new list its texts through a
  `TextPool`.
- `parser_allocator.rs` lets the parser use mimalloc, because the system's allocator takes a tenth of the parse time.
- PHP, Ruby, C#, Java and Kotlin files are linked once the read holds every file. `packed_readings.rs` keeps the reading
  of each one as a run of bytes, because a read at the size limit holds 70,000 of them. Change such a reading only
  through `PackedReading::change_reading`. `reading_linker.rs` keeps what the links need and drops the rest of the file
  reader first, because a link holds the declarations of every file. The links share these files: `name_table.rs` holds
  each name once, `packed_numbers.rs` writes the packed facts, `type_ref.rs` names the class of a value and
  `linked_checks.rs` holds the operation lists of the rules.
  `repository_map/linked_results.rs` writes what a link found into a file's reading. `called_queries.rs` finds each call
  in a loop whose called method runs a query in its own body. `leading_comments.rs` gives the walks of PHP, Ruby and C#
  the comments right before a declaration, so a symbol starts at the first of them.
- `python_syntax.rs` walks Python scopes and records ranges, imports, calls and signals. In `python_syntax/`,
  `scope.rs` binds local names, `expressions.rs` tracks query bounds and loaded relationships,
  `bindings.rs` reads aliases and literal exports, `projects.rs` resolves relative modules and static project layouts,
  `operations.rs` checks bound operations and `manifests.rs` locates declarations. Pass selected `pyproject.toml` and
  `__init__.py` files into every resolver batch. Keep repeated package locations in order when expanding the result.
- `rust_syntax.rs` reads a Rust file's symbols, imports, calls, package uses and candidates in one walk of its tree.
  It reads a macro by its name and its tokens and never expands it. Its files are in `rust_syntax/`:
  - `names.rs` says what a name can stand for. `scopes.rs` opens and closes the scopes, the blocks and the loops, and a
    name ends with the block that binds it. `scoped_names.rs` keeps the names of all open blocks in one table and finds
    what a name means where the code uses it: a value, the start of a path or a macro. A function, a constant, a
    variable or a macro never hides a module or a crate of its name. `bindings.rs` binds the names that `use`
    declarations, parameters, patterns and `let` statements bring into scope.
  - `items.rs` reads the items of a container with their doc comments and their attributes. `item_bindings.rs` binds
    the names that the items declare, finds the file of a `mod` declaration and remembers where the value of each
    struct field comes from. `symbols.rs` lists the symbols and opens the scope of a module, a function, an `impl`
    block and a trait.
  - `attributes.rs` reads what an attribute says: test code, the file of a module, a route, a registration and the
    paths that its arguments name, as tokens or as text. serde's `with` calls `serialize` and `deserialize` of the
    module that it names. `macros.rs` reads a macro call's tokens.
  - `path_resolution.rs` resolves a path to its module, item or crate. `path_uses.rs` lists what a resolved path uses:
    an import, a call, a package use or a crate that nothing declares. `calls.rs` reads a call and a path outside a
    call.
  - `expressions.rs` reads the function and the method chain of a call with the text that the chain prepares as a
    statement, the text of a string literal and the name and the tokens of a macro call. `value_origins.rs` follows a
    value back to where it comes from. `values.rs` says what the checks need to know about a value: the text that it
    holds, whether code builds that text, whether a query limits its rows and whether a command starts a shell. A
    file's names give its checks at most ten times the file's length of text, because every call can name one long
    query. `constant_values.rs` says whether the source fixes a value: a literal, a constant, or a choice, a list or a
    conversion of such values. `value_changes.rs` remembers what later statements do to a `let mut` value, which is
    never constant. `grammar_fields.rs` numbers the grammar's fields that every path and every call reads.
  - `operation_rules.rs` loads the kind's rules and says which operations a rule names, and `operations.rs` checks an
    operation against them. An operation counts if its path or its receiver is bound to a crate that the rule names.
    `query_checks.rs` checks the queries: whether a loop runs one for each item and whether it limits its rows.
    `query_text.rs` reads a query's text and says whether its rows are limited: by its own limit, or by a limited
    subquery in the place of a table. A query on a value of unknown type counts if the file names the crate and the
    call passes only a connection, or runs on one under a rule that sets `isCalledOnConnection`. The last word of a
    value's name says whether it is a connection. Every query is a signal of the map, even if no check holds.
  - `file_links.rs` holds what links one file to the other files of its batch: the names that lead to them or to another
    name of the file, the glob imports and the module files that the file declares. `batch_links.rs` completes the files
    of a batch once every file is read. A path through a module that another file exports again reaches the module's own
    file. A call through a renamed re-export takes the item's own name. A module file that only tests declare gives up
    everything but its symbols.
  - `manifests.rs` lists what a `Cargo.toml` declares, with what its workspace root adds.

  Only a Quality read takes candidates, package uses, imports and calls from test code inside a production file. Every
  kind lists the symbols of that code.
- `language.rs` maps a path to its language and its support. TypeScript, TSX, JavaScript, Go, Python, Rust, Java,
  Kotlin, PHP, C# and Ruby have a grammar. Vue and Svelte use the script grammars for code and template expressions.
  Every other language is read as lines through text patterns, and so are the
  `blade`, `twig`, `erb`, `haml` and `slim` templates and the Razor, XAML and WebForms pages. A page also references the
  C# files of the types that it names. A Python, Rust, Java, Kotlin, PHP, C# or Ruby file takes only the `release` line
  rule, because its own reader supplies every other check.
- `repository_map/` writes a file's symbols, calls and signals. `import_resolver/` resolves imports against the selected
  paths, workspace packages, `tsconfig` paths, `go.mod`, `go.work`, `Cargo.toml`, `composer.json`, Gemfiles and
  gemspecs.
  `import_resolver/cargo_packages.rs` indexes the Cargo packages of the selection from their manifests: each
  package's root files, edition, library name, Rust version, dependencies and what each crate name in its code stands
  for. It finds the crate names once, because a search of the declarations for each path takes minutes in a large
  file. Its `cargo_manifest.rs` reads one manifest's own tables and `[lib] name`. Its `workspace_inheritance.rs`
  resolves `workspace = true` through the workspace root's `[workspace.dependencies]` and takes an inherited edition,
  Rust version and `publish` setting from the workspace root. Its `tests.rs` holds the index's tests. It runs no
  build script and asks no registry.
  `import_resolver/rust_modules.rs` finds the module that a Rust file is, its crate root and the files of the modules
  around it from paths and manifests alone, so a split read resolves the same modules. Pass every selected
  `Cargo.toml` into every resolver batch.
  For Java and Kotlin, `import_resolver/jvm_workspaces/` lists the Maven modules and the Gradle projects with the ones
  each depends on. `jvm_workspaces/maven_modules/pom_values.rs` fills the properties into a module's coordinate.
  For C#, `import_resolver/dotnet_projects.rs` lists the .NET projects with the projects that each references, the files
  that it links and the usings that count in each of its files. In `dotnet_projects/`, `build_files.rs` finds a build
  file by its path, `project_reader.rs` reads one project with the build files that count for it,
  `project_properties.rs` keeps the properties that those files set, and `implicit_usings.rs` lists the usings that an
  SDK or a package adds. It evaluates no condition and imports no file outside the selection. Pass every selected build
  file into every resolver batch.
  `import_resolver/workspace_builds.rs` chooses among the selected files that declare one Java, Kotlin or C# name the
  way the build would.
  For PHP, `import_resolver/composer_projects.rs` finds the files of a class by Composer's autoload rules. A file's own
  project decides first, then the projects that it requires, and then every other one. Its `composer_file.rs` reads one
  `composer.json`. Pass every selected `composer.json` into every resolver batch.
  For Ruby, `import_resolver/ruby_projects.rs` finds the projects by their Gemfiles, their gemspecs and
  `config/application.rb`, with the gems of each and the latest version that a requirement allows. A folder that has its
  own `app/` is a part of the project around it. Pass each of those files into every resolver batch.
  `linked_projects.rs` holds the projects of PHP and Ruby and says which ones a project sees.
- `script_syntax/` resolves the names of a TypeScript or JavaScript file to their declarations, and `go_syntax/` those
  of a Go file. `script_syntax/script_scopes/` resolves every use in one walk of the scope tree once the file's names
  are declared. A Go file references the files that declare the names it uses, in its own package and in the packages it
  imports.
- `typed_languages/` reads Java, Kotlin and C# in two steps, because a name can come from any file of its package or its
  namespace with no import of that file. The language's own reader writes the declarations and the uses of one file down
  as the facts of `facts.rs` through `fact_builder.rs`, and `packed_facts.rs` packs them until the read holds every
  file. `repository_map/typed_references.rs` then links the files. It links the C# files in one run and the Java and
  Kotlin files in another, so a name of one platform never leads to a file of the other.
  - `link_index.rs`, `declared_names.rs` and `project_types.rs` hold what the files declare, and `declarations.rs` gives
    each type its supertypes and members. `file_scope.rs` resolves a written name in the compiler's order,
    `value_typing.rs` gives a value one of the types of `value_types.rs`, and `file_links.rs` lists the imports,
    references and calls. `linked_rules.rs` gives each name of the rule files its index among the read's names.
  - `performance_checks.rs` and `security_checks.rs` list the Java and Kotlin candidates that need those types, both
    through `check_candidates.rs`, and `package_uses.rs` lists the uses of packages outside the selection. C# has checks
    and package uses of its own.
  - A folder beside a file of the same name holds that file's parts, here and in the folders of the languages.
- `jvm_syntax/` holds what only Java and Kotlin need. `java_reader.rs` and `kotlin_reader.rs` read one file, and
  `both_readers.rs` holds what they read the same way. `symbols.rs` lists the file's symbols at once. `type_names.rs`,
  `full_names.rs`, `callable_names.rs` and `used_members.rs` resolve names by the rules of the two languages, and
  `bean_names.rs` pairs a field with its getter. `rule_files.rs` reads the rule files, and `selected_files.rs` keeps the
  edges of a read that holds only some of the selected files.
- `csharp_syntax/` holds what only C# needs.
  - `csharp_file_reader.rs` holds what the C# files of a read share, and reads the pages that name their types too.
  - `csharp_reader.rs` reads a file in one walk of its tree: the symbols, the lines of the map and the facts. The walk
    knows a node by the numbers of `node_kinds.rs` and acts on the names of `name_roles.rs`. Never run an ast-grep
    pattern on a C# tree. ast-grep ships an older C# grammar, which has other numbers. `async_names.rs` parses a file
    once more if its code has a value with the name `async`, because the grammar loses the type around such code.
  - `declaration_scanner.rs` finds the names that a file declares without parsing it. A split read lists the C# files of
    its other parts in `declarationPaths`, and only the scan reads them. A type of theirs resolves, but the reader knows
    none of its members.
  - `type_names.rs`, `types_in_scope.rs`, `visible_names.rs`, `full_type_names.rs` and `static_members.rs` resolve a
    written name, and `project_names.rs` holds the usings of each project. `used_members.rs` finds what an operation
    calls or reads, through the extension methods and properties of `extension_methods.rs` and `extension_fit.rs` too.
    `value_type_lists.rs` and `outside_members.rs` say what a member of a type outside the repository returns.
  - `csharp_links.rs` lists the files that the names of a file lead to. `page_types.rs` reads the types that a page
    names, and `page_links.rs` finds their files.
  - `performance_checks.rs` lists the Performance candidates. `called_methods.rs` numbers the methods that run a query
    and those that a loop calls, so the read finds the queries that a loop runs one method down.
    `security_checks.rs` lists the Security candidates. Its `value_search.rs` searches every part of a value, and its
    `later_values.rs` holds what the code puts into a value after its start. `listed_operations.rs` compares an
    operation with the names of a rule file for both.
  - `package_tables.rs` opens the packed tables of `data/nuget-package-tables.bin`: the packages that the build files
    declare, each one after the packages that it brings in, and then .NET's own. `package_types.rs` says which packages
    ship a type. `package_members.rs` says what the members of a type yield and what they give a lambda, and
    `package_values.rs` gives a value such a type. `package_uses.rs` lists the uses with every package that ships the
    name, and the pipeline picks the one that the project has. Only a Tech Stack read opens the tables. Never read or
    edit the file by hand: `bun run nuget:package-tables` writes it, and `--show <name>` prints one package.
  - `described_facts.rs` writes the facts of a source as text for the tests.
- `untyped_languages/` holds what PHP and Ruby share. Both are read in two steps as well, because the class of a value
  and the relations of a row come from other files. A folder beside a file of the same name holds that file's parts.
  - `fact_builder.rs` writes down what a file declares and does as the facts of `facts.rs`, and `packed_facts.rs` packs
    them until the read holds every file. `repository_map/untyped_references.rs` then links the files of one language.
    A Ruby file that does more than the facts can hold is reported as unread.
  - `repository_map/linking_threads.rs` links the files on the request's threads. They share the `LinkedItems` of
    `link_index.rs` and what the language keeps in a `SharedDeclarations`, so change neither once the first file is
    linked. Each thread has its own `LinkIndex` over them and its own `FileLinker`, and the first thread then takes over
    the waiting rows and checks of the others in the order of the files. So any number of threads gives the same result.
  - `linked_language.rs` is the trait that each language implements. Its `LanguageData` holds the fixed differences,
    and its methods say what only the language knows: which class a name leads to, what a call reaches and which
    links a file has beside its calls. Add a method there for a new difference, and no check of the language's name.
  - `link_index.rs` holds every declaration, `declared_names.rs` finds one by its name and `resolved_values.rs` resolves
    what functions return and what properties hold. It reads the files in rounds, because a value can depend on one of a
    later file. For Ruby's Security checks two more rounds say for which checks the result of a method is safe, which
    of its arguments reach it and what a property keeps of a request (`result_safety.rs`).
  - `value_typing.rs` gives each value one of the types of `value_types.rs`. `loaded_relations.rs` holds the relations
    that rows bring with them, and `known_values.rs` reads a path or an address that is fixed before the program runs.
    `used_operations.rs` pairs an operation with the value that its chain of calls starts at, and
    `used_operations/query_calls.rs` says whether the operation runs a query.
    `security_checks/visitor_values.rs` says whether a value holds request data or a column of a row, and
    `changing_values.rs` beside it whether a value can change, by the parts that `value_parts.rs` finds.
    `changing_paths.rs` asks the same of a path and `changing_hosts.rs` of the host of an address. `value_search.rs`
    keeps the results of these searches, so a check reads each value of a file once. `checked_arguments.rs` lists the
    values that an operation gives a check, and `built_texts.rs` says whether the code builds the text of a query
    itself. `returned_values.rs` reads what the methods of the project return, and `kept_properties.rs` what the
    properties of an object keep of what a visitor sent.
  - `file_links.rs` lists a file's references, calls, routes and queries. `performance_checks.rs` and
    `security_checks.rs` list its candidates. In `performance_checks/`, `repeating_contexts.rs` says how often a loop or
    a block runs its code, `list_lengths.rs` how long a list can get, and `called_methods.rs` which queries a called
    method runs for each round of the caller's loop.
  - `passed_rows.rs` lists the rows that a file passes to templates, to API resources and to parameters, and
    `repository_map/waiting_rows.rs` keeps them until every file is linked. A template and a resource are checked then,
    and a file whose parameters get rows is checked again, with at most eight sets of rows for each. The file with the
    fewest checks comes first, so that the rows of the other files reach a file before its last check.
  - `rule_files.rs` reads the rule files of a language, with one struct for each file in `rule_files/`.
    `linked_rules.rs` gives each name its index and `name_roles.rs` says what a name does.
- `php_syntax/` reads PHP. `php_reader.rs` reads a file in one walk of its tree. `written_names.rs` resolves each name
  by the file's own `namespace` and `use` statements, `declared_types.rs` and `doc_comments.rs` read the types that the
  code writes, and `symbols.rs` lists the symbols. The walk knows a node by the numbers of `node_kinds.rs`. Never run an
  ast-grep pattern on a PHP tree, because its grammar has other numbers. `php_reader/page_values.rs` says what a value
  is worth at its place in a page: JSON is safe in a script and not in html, a text without its tags is safe in html,
  and neither is safe in quotes.
  - `template_reader.rs` writes the loops of a Blade or a Twig template down as facts. It parses no PHP in one.
  - `php_file_reader.rs` holds what the PHP files of a read share, and `php_language.rs` implements the shared trait.
    `package_uses.rs` lists the uses of packages. `rendered_templates.rs` finds the templates that a call renders.
  - PHP ignores the letter case of a class, a function and a method. `LinkIndex::name_key` returns `NO_FACT` for a name
    that no declaration and no rule has, so compare its result and never read a text through it.
- `ruby_syntax/` reads Ruby and its ERB, Haml and Slim templates.
  - `ruby_text.rs` prepares the text of a file for the grammar, and `template_code.rs` writes the code of a template as
    Ruby with every line in its place. `ruby_reader.rs` reads both in one walk of the tree. In `ruby_reader/`,
    `class_calls.rs` reads what a call in the body of a class declares, `relations.rs` the relations of a model,
    `delegated_methods.rs` the methods that call another object and `block_code.rs` what the code of a block is.
    `array_values.rs` marks where Ruby loads a relation to make an array of it, as `late + open` does.
    `relation_names.rs` makes a class name of a relation's name with the inflections of Rails. The walk knows a node by
    the numbers of `node_kinds.rs`. Never run an ast-grep pattern on a Ruby tree either.
  - The reader writes some calls down as the value that they stand for, so that a Security check needs no knowledge of
    them. `shell_commands.rs` gives a command its text or its words, `paths.rs` and `addresses.rs` join a path and an
    address, `changed_texts.rs` follows a text that changes in place and `added_items.rs` a list that grows, and
    `query_escapes.rs` says which escape makes a value safe in the text of a query. `request_values.rs` tells which
    values a visitor sent, and `checked_values.rs` follows the values that a condition has checked, as
    `condition_checks.rs` finds them. `value_checks.rs` says against which dangers a check helps, and
    `plain_patterns.rs` which patterns leave plain characters alone. `page_texts.rs` writes each value that a template
    prints or a route returns as a call of its own, and `ruby_language/page_outputs.rs` says whether the framework
    around the file escapes it.
  - `ruby_language.rs` implements the shared trait. `ruby_language/constant_search.rs` looks a constant up the way Ruby
    does: in the modules around the code, in what they extend, and in the paths that the loader of Rails maps to a name.
    `autoload_folders.rs` reads the folders of the loader and `paths_by_name.rs` finds the paths of a name. A class
    that files open again has one table of members (`type_groups.rs`), and a module gives its methods to the classes
    that include or extend it (`class_modules.rs`).
  - `method_calls.rs` says what a call of a method reaches, `library_calls.rs` what a call of Rails returns and
    `template_functions.rs` which helpers a template can call. `required_files.rs` lists the files behind `require`, and
    `route_links.rs` the controllers behind a route. `declared_relations.rs` and `query_calls.rs` type the queries and
    the relations of a model, and `key_columns.rs` says which of its columns that end in `_id` hold a key.
  - `rendered_templates.rs` finds the templates that a call renders, and `own_templates.rs` the ones that an action or a
    component renders with no call. `serializers.rs` lists the members that a serializer shows and the rows that it
    gets. `file_roles.rs` says which paths hold code that runs outside a request, and `request_parameters.rs` which
    parameters a visitor fills.
  - `gem_manifests.rs` reads a Gemfile and a gemspec with the grammar and never runs one.
    `gem_manifests/podfile.rs` uses the same Ruby literals for CocoaPods and skips private indexes.
  - `gem_contents.rs` finds the gems that declare a constant, a `require` path or a class body method in
    `data/gem-contents.json`, and `ruby_language/package_uses.rs` lists the uses with every gem that has the name. The
    pipeline picks the one that the project has. A name that no list has is no use. `bun run gem:contents` writes the
    file and `bun run gem:contents <gem>` adds a gem. Edit only its methods by hand.
  - Code that Ruby makes while it runs stays unknown. `define_method` with a name that changes, `method_missing`,
    `class_eval` of a text and `send` of a name that changes give no symbol, no call and no reference.
- `job_dispatch.rs` reads literal submissions and `python_syntax/dispatch.rs` binds dispatchers to imported handlers.
  Both return hashes for the current selection only.
- `static_checks/` runs the rules over syntax, and `text_rules/` the rules that read lines, in every language.
  `package_call_sites/` lists the uses of imported packages and `package_manifests/` the dependencies a manifest
  declares. `FileCallSites::group_repeated_calls` in `package_call_sites.rs` keeps one record for each repeated package
  call of a Python, Rust, Java, Kotlin, PHP, C# or Ruby file with the place of every other use, in every kind but
  Quality. `packages/pipeline/inspections/sourceReader.ts` restores a record for each use. A Quality read keeps one use
  for each package and API in a Python or a Rust file.
- `package_manifests/maven_pom.rs` reads a `pom.xml` as written: nothing is inherited, interpolated or imported.
  `gradle_build.rs`, `gradle_settings.rs` and `gradle_version_catalog.rs` read the Gradle files. `gradle_tokens.rs`
  and `gradle_statements.rs` are the one reader of both DSLs, and `gradle_dependencies.rs` never guesses a
  coordinate. `gradle_build/managed_dependencies.rs` reads the versions that a build file sets for dependencies that
  name none. `packages/contracts/sourceReaderManifests.ts` defines the rows of each file too. A build script is a
  manifest, so the reader gives it no static check candidate.
  `packages/pipeline/inspections/securityStaticChecks.ts` still searches it for passwords and keys. The Kotlin grammar
  never parses one, because the grammar ends the process at 512 string templates that are open inside each other.
- `package_manifests/dotnet_build_file.rs` reads a `.csproj`, a file that projects import and a `packages.config` as
  written, and `dotnet_solution.rs` lists the projects of a `.sln` or a `.slnx`. The pipeline works out the versions
  from these rows. `read_budget.rs` limits the rows of all build files together, because a limit for each file alone
  leaves the sum of thousands of files open.
- `package_manifests/composer_json.rs` reads the requirements of a `composer.json` with their lines, its PHP version and
  whether it lists repositories. `packages/pipeline/inspections/composerLock.ts` parses `composer.lock`.
  `package_manifests/json_document.rs` reads a JSON file with the line of each key.
- `rules/text/patterns.yml` holds every named text pattern. Go and Rust have their own route, job and query patterns
  there, which `repository_map/map_signals.rs` picks by the file's extension. `rules/<kind>/text/` holds rules over
  lines and `rules/<kind>/<language>/` rules over syntax. Python's operation lists feed `python_syntax/operations.rs`
  and Rust's feed `rust_syntax/operations.rs`. A Rust rule names a check, its subject, its crates and their operations:
  `rules/performance/rust/operations.yml` holds `loopQuery`, `unboundedRead`, `blockingRequest`, `modelCall` and
  `workerQueue`, and `rules/security/rust/operations.yml` holds `shellCommand`, `dynamicCode`, `rawQuery`, `rawHtml`,
  `fileSystemPath` and `requestUrl`. `rules/quality/rust/functionStructure.yml` sets the line and nesting limits of a
  Rust function or closure. Java and Kotlin rules are lists of qualified names that the link compares with resolved
  types: `rules/jvm/repositoryMap.yml` for the default packages, the repository types and the routes that every kind's
  map reads, `rules/performance/jvm/operations.yml`, `rules/performance/kotlin/operations.yml` and
  `rules/security/jvm/operations.yml`. `jvm_syntax/rule_files.rs` reads them and `typed_languages/linked_rules.rs` gives
  each name its index among the read's names. `rules/quality/java/` and `rules/quality/kotlin/` hold
  `functionStructure.yml` for each grammar. PHP rules are such lists too, and a class of the project gets the role of a
  listed class that it extends. In `rules/php/`, `repositoryMap.yml` names the models, the queries and the rows,
  `databaseCalls.yml` the calls that run a query, `libraryTypes.yml` the class of an object that a library gives,
  `templates.yml` the calls that render a template, `requestCode.yml` the code that handles requests,
  `backgroundCode.yml` the code that runs on a queue, on a schedule or on a command line and `platformNames.yml` the
  names of PHP itself. `rules/ruby/` has the same seven files for Ruby. `untyped_languages/rule_files/` has one struct
  for each file. The checks of both languages are in files of the same names too:
  `rules/performance/php/operations.yml` and `rules/security/php/operations.yml` hold the checks,
  `rules/security/php/changingValues.yml` the calls and properties whose value counts as fixed, and
  `rules/quality/php/functionStructure.yml` the limits of a function. In Ruby's `functionStructure.yml`,
  `nestsOnlyInFunctions` leaves out the blocks of a route file, a schema and a test. C# rules are lists of full names in
  the same way: `rules/csharp/repositoryMap.yml` for the routes, the jobs and the queries of the map and for the
  members, casts and loops that the checks read, `rules/csharp/valueTypes.yml` for what a member of a type outside the
  repository returns, `rules/performance/csharp/operations.yml`, `rules/security/csharp/operations.yml` and
  `rules/quality/csharp/functionStructure.yml`. `rules/security/text/dotnetRawHtml.yml` finds the output of a Razor or
  WebForms page that has no escape, as `rawHtml.yml` beside it does for a Blade or a Twig template. Go and TypeScript
  use ast-grep's YAML. A `typescript` rule covers TSX and JavaScript. A text rule can have a `fileFilter` with a pattern
  for the path and one for the text, and it skips a file that matches neither. `unlessPath` clears a condition in a file
  whose path matches, and `unlessText` takes the parts that its pattern matches out of the text before a condition looks
  at it. A Security rule needs an `observation`, because the pipeline refuses a Security candidate without one.
  `rules/performance/typescript/workerQueue.yml` records both handlers, hours and concurrency when a shared worker
  dispatches between them. Its observation replaces the line's generic worker candidate. `src/rules.rs` embeds each file
  and pins a digest of them all. Its `to_rules_folder` names the folder of a kind, and its `parse_rule_file` reads one
  file by its path, as the operation and the function structure rules do.
- `tests/golden/` holds the results of the TypeScript reader before this one on the TypeScript eval fixtures, and this
  one's reviewed results on Go, Python, Rust, Java, Kotlin, PHP, C# and Ruby fixtures. `tests/golden/parcel-tracker.txt`
  is the Rust one, read from `evals/inspection-findings/repositories/parcel-tracker/tree`,
  `tests/golden/order-fulfillment.txt` the Java and Kotlin one, `tests/golden/recipe-marketplace.txt` the PHP one,
  `tests/golden/clinic-scheduling.txt` the C# one and `tests/golden/bike-rental.txt` the Ruby one.
  `tests/fixtures/long-functions/` is the one fixture the crate keeps itself, a Go module with a function past the line
  limit and a statement at the nesting limit, because no Go eval fixture holds a quality candidate.
  `tests/go_rules.rs` runs each Go rule on a call it finds and calls it ignores. `tests/rust_rules/` holds the Rust
  scenario tests, which read inline source strings as one batch of a read does: `main.rs` names the modules, and
  `support.rs` holds the batch reader, the manifests and the check
  helpers. Its `to_manifest!` writes a package's manifest and its `read_library` reads a manifest with one library
  file. `symbols.rs` checks symbols and their lines, `modules.rs` the files that `mod` and `use` paths resolve to,
  `module_reexports.rs` the paths through a module that another file exports again, `calls.rs` the calls to other
  selected files, `attributes.rs` what an attribute's arguments name, `macro_tokens.rs` what a macro's tokens name,
  `packages.rs` the package uses and a manifest's dependencies, `unknown_packages.rs` the mark of a file that names a
  crate which no declaration accounts for, and `test_code.rs` what test code inside a production file supplies to
  each kind. `performance_checks.rs` and `security_checks.rs` run each Rust check of their kind on code that it has to
  find and code that it has to leave, `query_checks.rs` runs the database checks, and `quality_checks.rs` runs the Rust
  structure rule. `tests/jvm_files/` reads Java and Kotlin files through the library the way the binary reads a
  snapshot. It checks the repository map, the build files, the candidates of each kind and the package uses, with a
  look-alike that each rule ignores. `tests/php_files/` does the same for PHP files and templates, and its `main.rs`
  groups the files by what they check. Its `hostile_files.rs` reads crafted files that take minutes if a search has no
  limit. `tests/csharp_files/` does the same for C# files, pages and build files. Its `marked_checks.rs` compares the
  candidates of a file with the lines that the test's own text marks, and its `split_reads.rs` reads the parts of a
  selection apart. `tests/ruby_files/` does the same for Ruby, with the files that start with `security_` for the
  Security checks. All four read their files through `tests/common/file_reads.rs`. `tests/common/check_lines.rs`
  writes a candidate on one line. `tests/go_rules.rs` and `tests/rust_rules/main.rs` both include it with `#[path]`.
  `tests/common/mod.rs` writes a request, runs the built binary and reads its result for `tests/binary.rs` and
  `tests/golden.rs`. A unit test in `src/` that builds a resolver from paths and texts splits them with
  `to_selection` in `import_resolver.rs`.

### Vue and Svelte

`src/component_syntax/` keeps the original offsets of scripts, expressions, tags and directives. Run JS
and TS checks on the combined module and recover scripts separately when markup breaks the parse.
`svelte_component/each_bindings.rs` scopes list variables through the end of each repeated branch.
`framework_projects.rs` and `framework_links.rs` bound implicit imports to the selected application.
Use `framework_links/implicit_exports.rs` for export stars and `page_requests/row_requests.rs` for repeated rows.
In `page_requests/`, `growing_lists.rs` follows response rows to template loops. `request_waits.rs` checks
whether each request at page startup uses an earlier result. Keep the “Independent page requests” prefix
for the Performance check. Use `nested_walk.rs` to track ancestors during a full walk. Looking up each
node's parent from the root repeatedly costs more as the tree gets deeper. The regression cases live
in `tests/component_files/page_requests.rs` and `tests/component_files/crafted_files.rs`.
`src/import_resolver/bundler_aliases/` reads literal settings without loading plugins. Its
`settings_reader/alias_target.rs` bounds local path expansion. The resolver and bundler each have a
`tests.rs` beside their code.
`rules/component-library-tags.json` holds published names and registrations. Prefer a unique declared
owner to a dependency one level below it. Test components in `tests/component_files/` and individual
reads in `src/file_reader/tests.rs`.

### Swift

`src/swift_syntax/` prepares the text for tree-sitter-swift 0.7.4. Keep line positions and the original bytes
for citations. `swift_parse_text/` preserves declarations after grammar trouble such as `if try` and `if await`.
The Swift reader records types, member labels, calls and extensions. Keep `swift_imports` on the live result
through packing and repeated file reads so Skill checks can resolve unqualified uses. In `src/swift_syntax/`,
`swift_reader/declarations/type_parameters.rs` reads aliases and constraints, `swift_names/module_imports.rs`
bounds module searches and `outside_members/initializers.rs` matches initializers on imported types. The lists under `rules/swift/` disambiguate
members and values. They do not identify queries, requests or jobs.

`src/package_manifests/swift_package/` reads SwiftPM literals without compiling or executing the manifest.
Its `manifest_code/assignments.rs` follows changes to package members.
`xcode_project/` reads OpenStep and JSON targets, source phases and synchronized folders.
`src/import_resolver/swift_modules/` assigns targets before resolving members. Keep the edges of every target a
file belongs to. `tests/swift_files/` covers dispatch, access control, target ownership and extension methods.

`src/file_reader/source_copies.rs` shares bounded syntax facts within a read. Never reuse a linked file or an
old path. Rebind local observations before linking them against the new file's project. No Swift toolchain is
required in the image. Run the golden tests with the crate tests.

## Commands

- `bun run build:source-reader` builds the release binary that the worker, the benchmark and the pipeline's tests run.
- `cargo test --locked --manifest-path crates/source-reader/Cargo.toml` runs the tests. `cargo fmt` and
  `cargo clippy --all-targets --locked -- -D warnings` must pass. `scripts/preflight.sh` runs all three.
- `bun scripts/sourceReaderImage.ts tag` prints the crate's image tag, a sha256 of every file in this folder but
  `target/`.

## How the binary reaches production

No Northflank build compiles this crate.

- CI's `source-reader` job builds it. On a push to `main` it asks GHCR for
  `ghcr.io/carlnotes/carlnotes/source-reader:<tag>`. A missing tag runs the tests, builds the release binary for
  linux/amd64 on Ubuntu 24.04, runs it in the runtime's base image, and hands it to the `publish-source-reader` job,
  which publishes an image that holds only `/source-reader`. Only that job, which runs none of this crate's code,
  can write a tag. A tag that exists skips the build. A pull request builds and tests a change to this folder and
  publishes nothing.
- The Dockerfile's `source-reader` stage works out the same tag, pulls the image with
  `bun scripts/sourceReaderImage.ts pull`, checks the layer's sha256 and the binary's version, and copies the binary to
  `target/release/source-reader` in the `web` and `worker` images. A missing or unreadable image runs
  `scripts/compile-source-reader.sh`, which compiles this crate with the toolchain that `rust-toolchain.toml` pins.
- A change here reaches production in its push to `main`: CI publishes the new tag, then its `start-release` job starts
  Northflank's `release-main`, whose worker build pulls it. `rust-toolchain.toml` is the one Rust version pin. The
  deployment guide's "The source reader's binary" section has the details.

## Rules

- A rule edit changes the digest and fails a test. Raise `RULES_VERSION` in `src/rules.rs` and
  `SOURCE_READER_RULES_VERSION` in the contract together, then pin the new digest. The version joins
  `inspectionPolicyKey`, so a confirmation signed under the earlier rules is refused before spend.
- The result's shape is the contract. Change `read_result.rs`, a file of `read_result/` or the fields of
  `CargoDependency` in `import_resolver/cargo_packages.rs`, and the contract in one change.
- A repository file is hostile input. Walk a tree with `SyntaxWalk`, never with recursion, and keep work linear in the
  file's size. Give a lookup that can visit many files, declarations or imports a limit, as `selected_files.rs`,
  `project_types.rs` and `jvm_syntax/full_names.rs` do. Count what the lookup reads and not what it finds. A lookup
  that starts others passes its count on, because a limit for each step multiplies. If many uses share one value, keep
  the result for the value: one text of 840 KB took 44 seconds while each of its uses searched it again.
- A text that the reader builds and no file wrote, such as a full name or a joined query, counts against the file's own
  size. `BUILT_TEXT_RATIO` in `syntax_tree.rs` is the limit for names. One import can give thousands of names the same
  long prefix.
- The code-style skill's Rust rule decides names and comments. `clippy.toml` allows no short name, loop indexes
  included.


Request optional `hintKinds` for isolated rule matches. Each worker shares the compiled rules and uses the same file text with an empty resolver before linking. `localHints` carries kind and location only. Use the ordinary linked candidates for analysis.
