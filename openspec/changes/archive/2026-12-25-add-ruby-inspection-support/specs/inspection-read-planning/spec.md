# Spec Delta

## MODIFIED Requirements

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline whose read evidence does not
list, among its syntax languages, a language with syntax support that the selected snapshot holds. Choose a full read
with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

#### Scenario: The first incremental read after the source reader ships

- **GIVEN** a Topic whose read baseline has a map from the earlier reader, of map version 1
- **WHEN** its next Inspection is planned
- **THEN** the plan is a full read with reason baseline
- **AND** nothing fails

#### Scenario: An unreadable baseline

- **WHEN** the stored read baseline cannot be decrypted, unzipped or parsed, or its map has no file list, or a file
  lacks its path, hash, size, imports, importers, unresolved imports, symbols or queries
- **THEN** the plan is a full read with reason baseline
- **AND** the worker logs a warning and sends it to Sentry
- **AND** the rechecks call the model for every outstanding finding, as with a missing baseline

#### Scenario: A line-based Python baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline from before Python syntax support
- **WHEN** its selected snapshot includes a Python file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks

#### Scenario: Only a complete read restores eligibility

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next eligible Python read still requires a full read
- **AND** after a complete refresh an unchanged Python file with zero calls can support incremental planning

#### Scenario: No selected Python

- **WHEN** an otherwise compatible Topic contains Python only under excluded paths or has no Python
- **THEN** releasing Python support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Rust baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took Rust files as lines
- **WHEN** its selected snapshot includes a Rust file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: One full read restores Rust eligibility

- **WHEN** the full read of a Rust selection completes
- **THEN** the next Inspection can be incremental, and an unchanged Rust file with zero calls can support its planning
- **AND** a partial refresh leaves the last complete baseline in place and the next read is still full

#### Scenario: No selected Rust

- **WHEN** an otherwise compatible Topic has no Rust source or has Rust only under excluded paths
- **THEN** releasing Rust support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Java or Kotlin baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read parsed neither Java nor Kotlin as syntax
- **WHEN** its selected snapshot includes a `.java`, `.kt` or `.kts` file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks

#### Scenario: A partial Java or Kotlin refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with Java or Kotlin source is full again
- **AND** after a complete refresh an unchanged Java or Kotlin file with zero calls can support incremental planning

#### Scenario: No selected Java or Kotlin

- **WHEN** an otherwise compatible Topic contains Java and Kotlin only under excluded paths or has neither
- **THEN** releasing Java and Kotlin support alone causes no full read and the existing map version remains usable

#### Scenario: A Gradle Kotlin build script alone

- **GIVEN** an inspected Topic whose baseline read parsed no Kotlin as syntax
- **WHEN** its selected snapshot holds `build.gradle.kts` and no other `.java`, `.kt` or `.kts` file
- **THEN** the plan is a full read with reason `baseline`, because a `.kts` file counts as Kotlin

#### Scenario: A line-based PHP baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took PHP files as lines
- **WHEN** its selected snapshot includes a `.php` or `.phtml` file or a Drupal file such as `shop.module`, even one
  with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: A partial PHP refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with PHP source is full again
- **AND** after a complete refresh an unchanged PHP file with zero calls can support incremental planning

#### Scenario: No selected PHP

- **WHEN** an otherwise compatible Topic has no PHP source, has PHP only under excluded paths or holds only `.blade.php`
  files
- **THEN** releasing PHP support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based C# baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took C# files as lines
- **WHEN** its selected snapshot includes a `.cs` file, even one with no usings or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks, and the map version stays 2

#### Scenario: A partial C# refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with C# source is full again
- **AND** after a complete refresh an unchanged C# file with zero calls can support incremental planning

#### Scenario: No selected C#

- **WHEN** an otherwise compatible Topic has no C# source, or has C# only in generated files or below `bin/` and `obj/`
- **THEN** releasing C# support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Ruby baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took Ruby files as lines
- **WHEN** its selected snapshot includes a Ruby file such as `rental.rb`, `Rakefile` or `index.json.jbuilder`, even one
  with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: A partial Ruby refresh

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next read with Ruby source is full again
- **AND** after a complete refresh an unchanged Ruby file with zero calls can support incremental planning

#### Scenario: No selected Ruby

- **WHEN** an otherwise compatible Topic has no Ruby source, has Ruby only under excluded paths or holds only `.erb`
  templates of another tool
- **THEN** releasing Ruby support alone causes no full read and the existing map version remains usable

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax, whether
or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL extend the
list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus Python if it has
the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte and
  Ruby
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte or Ruby source is full
  with reason `baseline`

#### Scenario: A Rust file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Rust file
- **WHEN** a commit adds the first Rust file
- **THEN** the next read can be incremental and reads the Rust file as a changed file

#### Scenario: A Kotlin file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Kotlin file
- **WHEN** a commit adds the first Kotlin file
- **THEN** the next read can be incremental and reads the Kotlin file as a changed file

#### Scenario: A PHP file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no PHP file
- **WHEN** a commit adds the first PHP file
- **THEN** the next read can be incremental and reads the PHP file as a changed file

#### Scenario: A C# file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no C# file
- **WHEN** a commit adds the first C# file
- **THEN** the next read can be incremental and reads the C# file as a changed file

#### Scenario: Adding a first component to a current read

- **GIVEN** a TypeScript Topic with a complete current-policy baseline listing Vue and Svelte but no component
- **WHEN** a small change adds its first component
- **THEN** the component counts as a changed file and syntax support alone does not force a full read

#### Scenario: A Ruby file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Ruby file
- **WHEN** a commit adds the first Ruby file
- **THEN** the next read can be incremental and reads the Ruby file as a changed file

## ADDED Requirements

### Requirement: Incremental reads follow Ruby edges

An incremental read SHALL follow the constants, `require` paths, mixins, template references and calls of Ruby files in
both maps, under the existing limits. A mixed-in module, `delegate`, Forwardable and an alias SHALL count as re-exports,
so a change behind them selects the callers.

#### Scenario: A changed class brings in its callers

- **GIVEN** `rentals_controller.rb` calls `RentalTotals.new(rental).total`, and `config/routes.rb` names the controller
- **WHEN** only `app/services/rental_totals.rb` changes
- **THEN** the incremental read selects `rental_totals.rb`, `rentals_controller.rb` and, as the caller of a direct
  caller, `config/routes.rb`
- **AND** a file of the same folder that references none of the three, and that none of them references, is not
  selected for that change

#### Scenario: A constant with no require

- **GIVEN** no file writes a `require` for `RentalTotals`, because Rails loads it by its path
- **WHEN** only `rental_totals.rb` changes
- **THEN** each file that uses the constant counts as a file that imports it

#### Scenario: A changed concern

- **GIVEN** `invoice_job.rb` calls `mark_paid` on a `Rental`, and only the concern `Payable`, which `Rental` includes,
  declares `mark_paid`
- **WHEN** only `payable.rb` changes
- **THEN** the incremental read selects `invoice_job.rb` and `rental.rb`

#### Scenario: A changed class behind a delegation

- **GIVEN** `customer.rb` declares the method `email`, `rental.rb` writes `delegate :email, to: :customer`, and a
  mailer calls `rental.email`
- **WHEN** only `customer.rb` changes
- **THEN** the incremental read selects `customer.rb`, `rental.rb` and the mailer

#### Scenario: A deleted or renamed class

- **GIVEN** an unchanged Ruby file used a class at the last complete read
- **WHEN** the class or its file is deleted or renamed
- **THEN** the incremental read selects the unchanged file from the previous map's references and calls

#### Scenario: The template of a changed controller

- **GIVEN** the action `index` of `RentalsController` renders `rentals/index.html.erb` by its name
- **WHEN** only the controller changes
- **THEN** the incremental read selects the template with the controller

#### Scenario: Two controllers in one routes file

- **GIVEN** `config/routes.rb` names two controllers, and each of them starts a job of its own
- **WHEN** only the first controller changes
- **THEN** the incremental Performance read adds the job of the first controller and not the job of the second
- **AND** a change of `config/routes.rb` adds both controllers

#### Scenario: A method that only runs through metaprogramming

- **GIVEN** a file calls a method that `method_missing` answers
- **WHEN** the class with `method_missing` changes
- **THEN** no call selects that file, and it stays in the selection of the next full read

#### Scenario: A caller in a test folder

- **GIVEN** `spec/services/rental_totals_spec.rb` calls a changed class
- **WHEN** a Performance read widens
- **THEN** it does not select the spec

### Requirement: Ruby keeps the compact read baseline

A completed Ruby read SHALL store its references and only the calls that every language stores: each call through a
re-export, once per file, as a name and a path. For Ruby files those are the calls through a delegation or an alias
alone, because a call of a mixed-in method names the module's own file. A version change during a paid read SHALL
preserve the pinned work and the existing lost-baseline behavior.

#### Scenario: Direct calls

- **WHEN** a file calls a method of a class it names and a method of a parent class
- **THEN** the stored file keeps both references and stores neither call

#### Scenario: A call through a delegation

- **WHEN** a file calls `rental.email` twice, and `rental.rb` delegates `email` to its customer
- **THEN** the stored file holds `email` and the path of `rental.rb` once, with no line

#### Scenario: A call of a concern's method

- **WHEN** a file calls `mark_paid` on a rental, and a concern declares it
- **THEN** the stored file references the files of the concern and of `Rental` and stores no call

#### Scenario: An older incremental pass resumes

- **WHEN** an interrupted incremental pass has pinned its selection and its baseline read Ruby as lines
- **THEN** finish on the pinned selection, record the baseline gap, preserve completed charges and publish without
  replacing the baseline
- **AND** if no attempt pinned a selection, re-plan a full read with reason `baseline` and continue without closing
  early
