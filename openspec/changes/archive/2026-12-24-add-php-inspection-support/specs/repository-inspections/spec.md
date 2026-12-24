# Spec Delta

## MODIFIED Requirements

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source
with its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod`,
Python with a supported project or requirements manifest, Rust with `Cargo.toml`, Java or Kotlin with a `pom.xml` or a
Gradle build file, and PHP with `composer.json`. Unsupported choices SHALL grant no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains Python source without a governing dependency manifest
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

#### Scenario: A Python workspace

- **WHEN** selected production Python source belongs to a readable `pyproject.toml`, requirements file or Pipfile
  project
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** neither an unrelated sibling manifest nor a lock alone qualifies a workspace

#### Scenario: A Rust crate

- **WHEN** selected production Rust source belongs to a readable `Cargo.toml`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked workspace member reads the workspace root's manifest and lock for its inherited declarations
- **AND** neither an unrelated sibling manifest nor a `Cargo.lock` alone qualifies a workspace

#### Scenario: Rust source with no manifest

- **WHEN** a selection contains Rust source and no `Cargo.toml` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Rust with `Cargo.toml` among the supported choices

#### Scenario: A Maven module or a Gradle project

- **WHEN** selected production Java or Kotlin source sits below a readable `pom.xml`, `build.gradle` or
  `build.gradle.kts`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked module keeps the build files of the folders above it: a parent `pom.xml`, the settings file, the
  root build file, `gradle.properties` and the version catalog

#### Scenario: Java or Kotlin source with no build file

- **WHEN** a selection holds Java or Kotlin source and no `pom.xml` or Gradle build file governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a `settings.gradle`, a version catalog or a `gradle.lockfile` alone qualifies no workspace

#### Scenario: A Composer project

- **WHEN** selected production PHP source sits below a readable `composer.json`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the `composer.json` of the nearest folder above its PHP files, and while no lock sits
  beside it the `composer.json` of each folder above up to the first with a lock

#### Scenario: PHP source with no Composer file

- **WHEN** a selection holds PHP source, such as a WordPress theme, and no `composer.json` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names PHP with `composer.json` among the supported choices
- **AND** neither a `composer.lock` alone nor a Blade or Twig template alone qualifies a workspace

## REMOVED Requirements

### Requirement: Cargo files reach a model with their private addresses masked

**Reason**: The `private-server-placeholders` capability covers the package files of every ecosystem. A model reads a
placeholder where this requirement left a blank. **Migration**: None. A finding from before this change keeps
`[redacted URL]`.

### Requirement: Maven and Gradle files reach a model with their private addresses masked

**Reason**: The `private-server-placeholders` capability covers the package files of every ecosystem. A model reads a
placeholder where this requirement left a blank. **Migration**: None. A finding from before this change keeps
`[redacted URL]`.

## ADDED Requirements

### Requirement: Composer and framework output is not ordinary source

Every kind SHALL exclude `vendor`, `bootstrap/cache`, `public/build`, `.env.local.php` and editor helper files by path
alone, `storage` only beside `artisan`, and `var/cache` and `auth.json` only beside `composer.json`. `composer.lock`
SHALL be excluded from ordinary source. Tech Stack SHALL admit it only as bounded dependency metadata beside a selected
`composer.json`.

#### Scenario: Installed packages and built assets

- **WHEN** a repository commits `vendor/laravel/framework/src/Illuminate/Support/Str.php`,
  `resources/views/vendor/mail/button.blade.php` and `public/build/assets/app.js`
- **THEN** none is inspectable for any kind

#### Scenario: Laravel's storage folder

- **WHEN** `apps/shop` holds `artisan` and `storage/framework/views/3f2a.php`, and `services/files` holds
  `storage/Bucket.php` and no `artisan`
- **THEN** the compiled view is not inspectable for any kind, and `Bucket.php` is

#### Scenario: Symfony's cache folder

- **WHEN** a folder with a `composer.json` holds `var/cache/prod/Container.php`, and a folder without one holds
  `var/cache/warmup.py`
- **THEN** the first file is not inspectable for any kind, and the second one is

#### Scenario: Symfony's environment file

- **WHEN** a repository commits `.env.local.php`, which holds the value of every environment variable
- **THEN** no kind reads it

#### Scenario: Editor helper files

- **WHEN** a repository commits `_ide_helper.php`, `_ide_helper_models.php` and `.phpstorm.meta.php`
- **THEN** none is inspectable for any kind

#### Scenario: Composer's credentials

- **WHEN** `auth.json` sits beside `composer.json`, and a translation file is `lang/de/auth.json`
- **THEN** no kind reads the first file and the second one stays inspectable

#### Scenario: The Composer lock

- **WHEN** a selection holds `composer.json` and `composer.lock`
- **THEN** every kind excludes the lock from ordinary source
- **AND** a Tech Stack read uses the lock as metadata within the metadata size limit

### Requirement: A committed PHP framework is not ordinary source

If a repository holds the files of WordPress, CodeIgniter 2 to 4, Yii 1, CakePHP 2 or Drupal beside code that the
framework does not ship, every kind SHALL exclude the folders that the framework ships. A repository that holds nothing
but what the framework ships SHALL be read whole. The report SHALL count the files that this rule leaves out.

#### Scenario: A WordPress site with its own theme

- **WHEN** a repository holds `wp-load.php`, `wp-admin`, `wp-includes` and `wp-content/themes/recipe-shop`
- **THEN** no kind reads the files of `wp-admin` and `wp-includes`, and every kind can read the theme

#### Scenario: WordPress itself

- **WHEN** a repository holds the core with `wp-content/plugins/akismet` and themes such as `twentytwentyfive` alone
- **THEN** `wp-admin` and `wp-includes` are inspectable

#### Scenario: A folder of the same name

- **WHEN** a repository holds a `wp-includes` folder and no `wp-load.php` beside it
- **THEN** the folder is inspectable

#### Scenario: An application beside its framework

- **WHEN** a repository holds CodeIgniter 3 with `system/core/CodeIgniter.php` and `system/libraries/Email.php`, and the
  application's `application/controllers/Orders.php` and `system/shop/models/Order_model.php`
- **THEN** no kind reads the files of `system/core` and `system/libraries`
- **AND** every kind can read the application's two files

#### Scenario: The repository of a framework

- **WHEN** a repository holds CodeIgniter 3 and no controller but the `Welcome.php` that CodeIgniter ships
- **THEN** `system/core` and `system/libraries` are inspectable

### Requirement: A PHP namespace folder is no category

For a `.php` or `.phtml` file a folder whose name starts with a capital letter SHALL be read as a namespace and SHALL
match no folder rule, except the names of tests, generated code, fixtures and snapshots. File name rules SHALL apply
everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and the filter of stored
findings and package evidence.

#### Scenario: Namespaces named like a category

- **WHEN** files are `app/Evaluation/Score.php`, `src/Build/Plan.php`, `app/Models/Vendor/Contract.php` and
  `src/Example/Kernel.php`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: A lower-case folder

- **WHEN** files are `build/tools.php`, `examples/basic.php` and `vendor/autoload.php`
- **THEN** today's folder rules apply and each is excluded

#### Scenario: Generated code and fixtures

- **WHEN** files are `app/Generated/OrderClient.php` and `tests/Fixtures/BrokenOrder.php`
- **THEN** neither is inspectable for any kind

#### Scenario: A test namespace

- **WHEN** a file is `src/Tests/OrderTotals.php`
- **THEN** it follows the per-kind test rule, because PHP projects keep their tests in such a namespace

#### Scenario: Another language

- **WHEN** a TypeScript file is `src/Build/plan.ts`
- **THEN** today's folder rules apply and the file is excluded

#### Scenario: A stored finding in a namespace folder

- **WHEN** a stored finding or package change cites `app/Evaluation/Score.php`
- **THEN** every read of stored findings keeps it

### Requirement: Drupal's PHP files are source

Every kind SHALL be able to read a `.module`, `.install`, `.theme`, `.profile`, `.engine` or `.inc` file that sits in or
below a folder with a `*.info.yml` file. Such a file SHALL be treated as a `.php` file in the list of languages, the
test rule and the check for an older read baseline. With no `*.info.yml` file above it SHALL stay out.

#### Scenario: A module with its hooks

- **WHEN** `modules/shop` holds `shop.info.yml`, `shop.module`, `shop.install` and `includes/shop.pages.inc`
- **THEN** the last three are inspectable and are read as PHP

#### Scenario: The same endings elsewhere

- **WHEN** a repository with no `*.info.yml` file holds `lib/tables.inc` and `drivers/net.module`
- **THEN** neither is inspectable

#### Scenario: A test module

- **WHEN** a file is `modules/shop/tests/modules/shop_test/shop_test.module`
- **THEN** it follows the per-kind test rule of PHP tests

### Requirement: PHP tests follow the per-kind test rule

A PHP file SHALL follow the test rule of each kind if it sits in a `test` or `tests` folder in any letter case, or if
its name ends in `Test`, `TestCase`, `Cest` or `Cept`. A class that is named `Test` alone SHALL be production source.
The rule SHALL cover no template and no file of another language. A seeder and a model factory SHALL be production
source.

#### Scenario: Test folders

- **WHEN** files are `tests/Feature/OrderTest.php`, `tests/Pest.php` and `Tests/Unit/TotalsTest.php`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file is `src/Billing/InvoiceTest.php` or `src/Billing/InvoiceTestCase.php`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are `app/Models/Contest.php`, `app/Models/Test.php`, `app/Latest.php` and
  `resources/views/orderTest.blade.php`
- **THEN** none is a test

#### Scenario: Seeders and factories

- **WHEN** files are `database/seeders/OrderSeeder.php` and `database/factories/OrderFactory.php`
- **THEN** each is inspectable for every kind that reads PHP

#### Scenario: Test dependencies

- **WHEN** `composer.json` lists `phpunit/phpunit` under `require-dev`
- **THEN** Tech Stack retains `composer.json` and excludes the calls of test files

### Requirement: A subject reads the PHP files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a PHP file that holds one of its
operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include PHP files by the same path rule as other languages. The names of PHP operations SHALL NOT widen a subject for
another language.

#### Scenario: An operation with no static check

- **WHEN** one PHP file calls `openssl_encrypt`, one calls `pcntl_async_signals` and one calls
  `session_set_cookie_params`
- **THEN** Cryptography, Worker reliability and Configuration read those files

#### Scenario: Limits in a file of their own

- **WHEN** `config/horizon.php` sets `maxProcesses` and `app/Support/RetryConfig.php` limits the retries of a model
  call
- **THEN** Worker reliability reads the first file and AI guardrails reads the second one

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `dispatch`
- **THEN** no subject reads it for that name

#### Scenario: Ordinary collection code

- **WHEN** a service calls `$items->all()` on a collection and `$chat->messages()` on a class of its own, and has no
  model call and no cryptography
- **THEN** AI guardrails and Cryptography have no file to read

### Requirement: PHP templates and pages are frontend code

Frontend rendering and bundle SHALL include a `.blade.php`, `.twig` or `.phtml` template by its ending alone. It SHALL
include a `.php` file only if the file prints HTML between its blocks of PHP or uses a library that draws screens. The
name of a `.php` file's folder SHALL NOT be enough. Mail templates, error pages and the frontend files of a new Laravel
project SHALL count only beside other frontend code.

#### Scenario: A Laravel application with Blade screens

- **WHEN** a repository holds controllers, models and `resources/views/orders/index.blade.php`
- **THEN** Frontend rendering and bundle reads the template and gets a grade
- **AND** it leaves out a controller that renders no template

#### Scenario: A WordPress theme

- **WHEN** a theme's `single.php` closes its PHP block and prints HTML, and its `functions.php` holds PHP alone
- **THEN** Frontend rendering and bundle reads `single.php` and does not count `functions.php` as a screen

#### Scenario: A PHP API

- **WHEN** a repository holds a Symfony or Laravel API with a `Web` namespace and a `client` folder, and no template
  and no page
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Laravel API with the files of a new project

- **WHEN** an API holds `resources/css/app.css`, `resources/js/app.js`, `vite.config.js` and a `welcome.blade.php` that
  still links to `laracasts.com`, and no other screen
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** a `welcome.blade.php` without that link counts as a screen

#### Scenario: Mail templates and error pages alone

- **WHEN** the only templates are `resources/views/emails/order.blade.php`, `resources/views/mail/invoice.blade.php`
  and `resources/views/errors/404.blade.php`
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** beside `resources/views/orders/index.blade.php` it reads all four

#### Scenario: Screens in PHP classes

- **WHEN** a class extends Livewire's `Component` or declares a Filament resource
- **THEN** Frontend rendering and bundle reads it

### Requirement: Credential settings in Composer files reach a model masked

For every Inspection kind, every credential that a Composer file holds for a host SHALL reach a model masked: the user
name and the password of `http-basic`, the tokens of `bearer`, GitHub, GitLab, Bitbucket and Forgejo, the values of
`custom-headers`, `client-certificate` and a repository's `header` option, and a certificate's passphrase. A masked
value SHALL keep its lines.

#### Scenario: A company repository with a password

- **WHEN** a repository's `composer.json` declares a `composer` repository at `https://packages.acme.example/php` and an
  `http-basic` entry with a user name and a password for that host
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack

#### Scenario: Tokens and headers

- **WHEN** `config` holds a `github-oauth` token, a `bearer` token and a `custom-headers` list, and a repository's
  options hold a `header` with an `Authorization` value
- **THEN** each value is masked for every Inspection kind
- **AND** a package name, a version and a namespace stay as written

#### Scenario: A file of credentials in another folder

- **WHEN** `ci/auth.json` holds an `http-basic` table and no `composer.json` is beside it
- **THEN** its user names and passwords are masked for every Inspection kind
- **AND** the same holds for a file with any one of Composer's credential tables, such as `gitlab-oauth` alone

#### Scenario: A credential that a mask could miss

- **WHEN** an entry holds an empty user name before its password, a table is never closed, or a script runs
  `composer config http-basic.packages.acme.example ci kettle99` or writes a table into `COMPOSER_AUTH`
- **THEN** the credential is masked for every Inspection kind
- **AND** the rest of such a script is hidden with it

### Requirement: Credential settings in .NET, Yarn and Bun files reach a model masked

For every Inspection kind, the passwords and API keys of a `nuget.config` and the tokens of `.yarnrc.yml` and
`bunfig.toml` SHALL reach a model masked. A reference to an environment variable SHALL stay readable. A masked value
SHALL keep its lines.

#### Scenario: A NuGet source with a password

- **WHEN** a `nuget.config` holds `<add key="ClearTextPassword" value="kettle" />` and an `apikeys` section
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack
- **AND** `value="%NUGET_TOKEN%"` stays as written

#### Scenario: Tokens of npm clients

- **WHEN** `.yarnrc.yml` sets `npmAuthToken` and `bunfig.toml` sets a registry's `token` or `password`
- **THEN** each value is masked for every Inspection kind
- **AND** `npmAuthToken: "${NPM_TOKEN}"` stays as written
