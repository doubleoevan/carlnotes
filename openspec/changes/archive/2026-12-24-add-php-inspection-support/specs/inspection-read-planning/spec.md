# Spec Delta

## MODIFIED Requirements

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline whose read evidence does
not list, among its syntax languages, a language with syntax support that the selected snapshot holds. Choose a full
read with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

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

- **WHEN** an otherwise compatible Topic has no PHP source, has PHP only under excluded paths or holds only
  `.blade.php` files
- **THEN** releasing PHP support alone causes no full read and the existing map version remains usable

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax,
whether or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL
extend the list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus
Python if it has the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java, Kotlin and PHP
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java, Kotlin or PHP source is full with reason `baseline`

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

## ADDED Requirements

### Requirement: Incremental reads follow PHP edges

An incremental read SHALL follow the class references, `require` paths, template references and calls of PHP files in
both maps, under the existing limits. A call through an application facade, a `class_alias` or an alias of
`config/app.php` SHALL count as a call through a re-export.

#### Scenario: A changed class brings in its callers

- **GIVEN** `OrderController.php` calls `total` on an injected `OrderService`, and `routes/web.php` names the
  controller
- **WHEN** only `OrderService.php` changes
- **THEN** the incremental read selects `OrderService.php`, `OrderController.php` and, as the caller of a direct caller,
  `routes/web.php`
- **AND** a file of the same folder that references none of the three, and that none of them references, is not
  selected for that change

#### Scenario: A changed class behind a facade

- **GIVEN** `Totals.php` is a facade of `OrderTotals`, and `ReportController.php` calls `Totals::forOrder($order)`
- **WHEN** only `OrderTotals.php` changes
- **THEN** the incremental read selects `OrderTotals.php`, `Totals.php` and `ReportController.php`

#### Scenario: A changed class behind an alias

- **GIVEN** `config/app.php` lists `'Orders' => App\Services\OrderService::class` under `aliases`, and a script calls
  `Orders::total($id)`
- **WHEN** only `OrderService.php` changes
- **THEN** the incremental read selects `OrderService.php`, `config/app.php` and the script

#### Scenario: A changed parent class or trait

- **GIVEN** `InvoiceJob.php` calls `markPaid` on an `Order`, and only the trait `Payable` declares `markPaid`
- **WHEN** only `Payable.php` changes
- **THEN** the incremental read selects `InvoiceJob.php`

#### Scenario: A deleted or renamed class

- **GIVEN** an unchanged PHP file used a class at the last complete read
- **WHEN** the class is deleted or renamed, or the file that declared it is deleted or renamed
- **THEN** the incremental read selects the unchanged file from the previous map's references and calls

#### Scenario: The template of a changed controller

- **GIVEN** a controller renders `orders/index.blade.php` with rows of `Order`
- **WHEN** only the controller changes
- **THEN** the incremental read selects the template with the controller

#### Scenario: A changed query that a loop runs

- **GIVEN** a loop in `InvoiceReport.php` calls `CustomerRepository::find`, and its candidate names the query in
  `CustomerRepository.php`
- **WHEN** only `CustomerRepository.php` changes
- **THEN** the incremental read selects `InvoiceReport.php` too

#### Scenario: Two controllers in one routes file

- **GIVEN** `routes/web.php` names two controllers and a middleware, and each controller dispatches a job of its own
- **WHEN** only the first controller changes
- **THEN** the incremental Performance read adds the job of the first controller and not the job of the second
- **AND** the incremental Security read adds the middleware and not the second controller
- **AND** a change of the middleware or of `routes/web.php` adds both controllers

#### Scenario: A caller in a test folder

- **GIVEN** `tests/Feature/OrderTest.php` calls a changed class
- **WHEN** a Performance read widens
- **THEN** it does not select the test

### Requirement: PHP keeps the compact read baseline

A completed PHP read SHALL store its references and only the calls that every language stores: each call through a
re-export, once per file, as a name and a path. For PHP files those are the calls through a facade or an alias alone. A
version change during a paid read SHALL preserve the pinned work and the existing lost-baseline behavior.

#### Scenario: Direct calls

- **WHEN** a file calls a method of a class it imports and a method of a parent class
- **THEN** the stored file keeps both references and stores neither call

#### Scenario: A call through a facade

- **WHEN** a file calls `Totals::forOrder` twice through an application facade
- **THEN** the stored file holds `forOrder` and the path of the facade's file once, with no line

#### Scenario: An older incremental pass resumes

- **WHEN** an interrupted incremental pass has pinned its selection and its baseline read PHP as lines
- **THEN** finish on the pinned selection, record the baseline gap, preserve completed charges and publish without
  replacing the baseline
- **AND** if no attempt pinned a selection, re-plan a full read with reason `baseline` and continue without closing
  early
