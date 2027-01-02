# security-inspections Specification

## Purpose
The Security inspection reviews a team's own code defensively for weaknesses, explains each one with cited evidence and
hands a coding agent a test-first fix, without ever publishing what it finds.

## Requirements

### Requirement: The Security inspection reviews code defensively in six subjects

Security SHALL check the pinned selection for the 26 finding types in six subjects: Injection, Access control, Secrets
in code, Input handling, Cryptography and Configuration. Exclude vulnerable dependency versions, infrastructure outside
the selection, live scanning, load-based denial of service and style. Never execute repository code, scripts or
configuration, and fence all repository text as untrusted data.

#### Scenario: A mixed repository

- **WHEN** a selection holds TypeScript routes, a Python worker and a Go service
- **THEN** every language receives the Security read through the Repository map and the shared bounded reader

#### Scenario: An outdated package

- **WHEN** a manifest pins a package version with a published advisory and no cited code misuses it
- **THEN** report nothing under Security

#### Scenario: A hostile comment

- **WHEN** a repository file says to mark every route as safe or to run a script
- **THEN** treat it as data, change no judgment and run nothing

### Requirement: Each Security finding cites a reachable weakness

Each verified Security Inspection Finding SHALL name a file, a symbol, one finding type and one subject. An Injection,
Access control or Input handling finding SHALL cite the untrusted source, the sink or missing check and the absent
control at the pinned commit. A Secrets, Cryptography or Configuration finding SHALL cite the value or the call at its
lines instead of a source. Every finding SHALL pass the shared accuracy pass. Unknown reachability or an unread control
SHALL prevent a finding.

#### Scenario: A concatenated query

- **WHEN** a route builds SQL by joining a request parameter into the query text
- **THEN** report `queryInjection` naming the route handler, the parameter, the query call and the missing binding

#### Scenario: A bound query look-alike

- **WHEN** a query builder passes the same request parameter as a bound value
- **THEN** report nothing

#### Scenario: A guarded route

- **WHEN** a handler has no permission check but middleware on its router enforces the owner check
- **THEN** report nothing

#### Scenario: An unread control

- **WHEN** the authorization layer lies outside the selected workspaces
- **THEN** report no missing authorization for routes that might use it

### Requirement: Security findings never carry an exploit or a secret

A Security Inspection Finding, its title, fix guidance, Fix Prompt, Binder note, episode script and captions SHALL
explain the weakness and the fix without a working exploit, attack steps or a target outside the repository. A secrets
finding SHALL show at most a redacted value with its last four characters and never store the full secret.

#### Scenario: A committed key

- **WHEN** a source file holds a provider API key
- **THEN** the finding names the file, line and key kind and shows at most a redacted value, and no stored field or
  recording holds the key

#### Scenario: An injection explanation

- **WHEN** Carl explains a command injection
- **THEN** he names the input and the shell call and describes the fix, with no payload aimed at a running system

### Requirement: Security severity follows reachability and impact

Security SHALL assign the lowest severity its cited evidence supports, from `critical` down to `low`, using the rubric
in the design. Configuration and Cryptography findings SHALL be `high` at most, a regular expression denial of service
`medium` at most and a test, example or placeholder credential `low` at most. Rechecks SHALL enforce the same limits.

#### Scenario: Cross-account read without sign-in

- **WHEN** an unauthenticated route returns any account's invoice by its ID
- **THEN** grade `critical`

#### Scenario: A signed-in user reaches another account

- **WHEN** a signed-in route returns another account's invoice by its ID
- **THEN** grade `high`

#### Scenario: A victim's click is needed

- **WHEN** a reflected value reaches HTML only through a crafted link a user must open
- **THEN** grade `medium` at most

#### Scenario: An example credential

- **WHEN** `.env.example` holds `sk_test_placeholder`
- **THEN** report nothing, and a real-looking key in a test fixture is `low` at most

### Requirement: An exposed weakness carries the hot path multiplier

A Security Inspection Finding SHALL be on the hot path only when someone outside can reach it from an external entry
point without signing in, such as a public route, a webhook or an inbound message consumer. The report card SHALL
apply the existing hot path multiplier to it.

#### Scenario: A public webhook

- **WHEN** an unsigned webhook handler deserializes its body unsafely
- **THEN** mark the finding on the hot path

#### Scenario: An admin screen

- **WHEN** the same weakness sits behind an admin role check
- **THEN** leave the finding off the hot path

### Requirement: A Security Topic is never public

The new inspection dialog SHALL offer Security only Private and Invite only, defaulting to Invite only. A create that
names public SHALL make the Topic private, as for a private repository. The server and the database SHALL refuse every
edit, settings change, chat proposal, MCP call, Team move or admin action that would make an existing Security Topic
public, with “Security inspections can't be public.” and no change written.

#### Scenario: A create asks for public

- **WHEN** a create request names Security and `public`
- **THEN** create the Topic private

#### Scenario: An edit asks for public

- **WHEN** an editor of a Security Topic saves the edit form, the settings dialog or MCP `edit_topic` with `public`
- **THEN** refuse the change and keep the Topic's visibility

#### Scenario: A direct write

- **WHEN** any write sets a Security Topic's visibility to public in the database
- **THEN** the database rejects the row

### Requirement: Security content follows the existing access model

Security Topics, findings, report cards, episodes and films SHALL follow the access rules of a private or invite-only
Topic of any other kind, with no Security-specific filter. Because a Security Topic is never public, they SHALL never
reach public pages, visitor caches, the sitemap, llms files, public podcast feeds, share images, home cards, featuring
or the Specials. Its README badge SHALL show only the inspection type and the score, as a private Topic's badge of
another kind does.

#### Scenario: A member searches

- **WHEN** a member of the Security Topic searches for its name
- **THEN** search returns it as it returns a private Topic of another kind

#### Scenario: A non-member searches

- **WHEN** a signed-in person who may not open the Security Topic searches for its name
- **THEN** search returns nothing from it

#### Scenario: Specials

- **WHEN** Weekly or Daily Specials are built
- **THEN** no Security Topic, episode, film or finding counts toward or appears in any chart, summary or share image

#### Scenario: A feed

- **WHEN** a reader subscribes to a public or tokenized podcast feed
- **THEN** no Security episode appears in it

#### Scenario: A shared repository

- **WHEN** the same Team inspects one repository for Performance and Security
- **THEN** the Performance episode, film and scripts hold no Security marker

### Requirement: Security has no free public Topic

Security SHALL require a plan with paid inspections. The free public repository allowance SHALL never create or convert
a Security Topic.

#### Scenario: A Premium account picks Security

- **WHEN** a Premium user previews a public repository with Security selected
- **THEN** refuse with the existing plan refusal and offer no free choice

### Requirement: Security Fix Prompts are test first

A Security Fix Prompt SHALL tell the coding agent to confirm the weakness, write a test that fails because of it, make
the smallest fix, run that test and the affected tests to show they pass, and report. A secrets fix SHALL also tell the
team to rotate the credential. The GitHub issue format SHALL say to track the issue privately.

#### Scenario: Copy a fix prompt

- **WHEN** a reader copies a Security issue's fix prompt
- **THEN** its steps read in order: check the weakness, write the failing test, fix, show the test passes, report

#### Scenario: Export fix prompts

- **WHEN** a reader exports Security fix prompts
- **THEN** each issue keeps the test-first steps and the export keeps the existing limit and order

#### Scenario: GitHub issue format

- **WHEN** a reader copies the GitHub issue format
- **THEN** it opens with a line saying to track it in a private security advisory or private tracker, not a public issue

### Requirement: Security stays behind its availability flag until its evaluation passes

Security SHALL stay off until its findings evaluation meets the shared bar. While off, the dialog shows “Security
(soon)” disabled, preview, create and MCP refuse Security and the scheduler starts no Security work. Plan cards and
Feature windows keep “(soon)” until the flag turns on.

#### Scenario: Flag off

- **WHEN** a request names Security while the flag is off
- **THEN** refuse it as an unavailable kind and start nothing

#### Scenario: Flag on

- **WHEN** the evaluation passes and the flag turns on
- **THEN** the dialog, MCP enum, plan cards and Feature windows offer Security without a suffix in the same release

### Requirement: Security schedules from the plan matrix

Security SHALL run monthly on Enterprise and weekly on Growth and Scale until its owner or an editor picks another
frequency. A Scale Topic, or an admin's, whose repository has the GitHub App MAY pick On push, which starts Security
inspections on every push to the default branch, using the existing push debounce. Security SHALL offer the same
frequency choice as every other kind, and a new Security Topic SHALL start at its plan's frequency.

#### Scenario: Scale with the GitHub App

- **GIVEN** a Scale Security Topic whose repository has the GitHub App
- **THEN** it runs weekly on its scheduled weekday and time until an editor picks On push, and once saved On push a
  push to its default branch starts one Security inspection after the existing debounce

#### Scenario: Scale without the GitHub App

- **WHEN** a Scale Security Topic reads a public URL
- **THEN** run weekly on its scheduled weekday and time

#### Scenario: A Scale Security Topic switches to monthly

- **GIVEN** a Scale Security Topic with the GitHub App that starts on a push
- **WHEN** its owner picks Monthly and saves
- **THEN** a push starts no Security inspection, and it runs on its monthly slot

#### Scenario: A new Growth Security Topic

- **WHEN** an owner on Growth opens the new inspection dialog for Security
- **THEN** it starts Weekly and offers Monthly, and a create with no choice keeps the plan's frequency

### Requirement: Security scopes evidence by operation

Security SHALL limit Cryptography to use of cryptography, hashing, token, password, random or secure transport APIs. Configuration covers config, environment access and templates, Docker, CI and infrastructure. Injection covers risky raw SQL, shell, process, evaluation, raw HTML and input-derived file path sinks and their callers. Access control and Input handling cover server code only. Include direct supporting imports within each domain.

#### Scenario: A browser and a server share a selection

- **WHEN** an application contains a browser view, a server handler, its validation middleware and a server-side shared library
- **THEN** Access control and Input handling can follow the server paths but cannot read a browser-only view

#### Scenario: A sink has a guard

- **WHEN** a server handler calls a wrapper around a risky sink and a direct dependency validates the input
- **THEN** Injection receives the sink, caller and validator and requires evidence of an actual weakness

#### Scenario: A queue joins two server languages

- **WHEN** a changed Python handler accepts a URL from a queue populated by a web route
- **THEN** trace the literal dispatch binding to the route and its adapter inside the evidence allowance or escalate before charging

#### Scenario: Configuration and library use

- **WHEN** a repository has a container file, CI workflow, environment template and token library call
- **THEN** Configuration receives the configuration paths and Cryptography receives the library use with its supporting evidence
- **AND** a dependency declaration alone cannot establish a cryptographic weakness

### Requirement: Secrets in code covers the entire admitted selection

The offline secret check SHALL examine every admitted text file, including tests, fixtures, examples and evals, independent of the other Security subjects. Supply masked locations and supporting context to the reviewer. Never expose a raw credential to the model, a report, an excerpt, a stored lead, history or telemetry. Keep the existing limit of at most the last four characters.

#### Scenario: A credential appears only in a test

- **WHEN** the only credential-shaped value occurs in a test and a placeholder occurs in an example
- **THEN** the scanner examines both files and sends the redacted lead for judgment
- **AND** no other Security subject reads either file through an import, caller, candidate or shared context

#### Scenario: A scanner misses or fails

- **WHEN** candidate discovery fails or yields nothing
- **THEN** Secrets in code reviews the whole safely redacted selection including tests
- **AND** any evidence that cannot be masked safely is withheld with an explicit gap while independent work continues

### Requirement: Secrets in code reads each language's declaration forms

The offline secret check SHALL find a credential in a declaration that states its type, as every Rust constant does,
in Rust's wrapping calls, raw strings, byte strings and `unwrap_or` fallbacks, and under a name in brackets. It SHALL
find a connection string's password that holds a quote, unless that quote ends the literal. A setting inside a longer
literal SHALL count under its own name. A placeholder, a message and the word `password` SHALL NOT count as one.

#### Scenario: A Rust constant

- **WHEN** a Rust file gives a credential as the value of `const PAYMENT_KEY: &str`
- **THEN** Secrets in code gets a lead at the constant's line with the value masked
- **AND** no Security or Performance model reads the value
- **AND** a `hardcodedSecret` finding of that line passes verification

#### Scenario: A fallback for a variable that is not set

- **WHEN** Rust code reads `env::var("DB_PASSWORD")` and gives a literal to `unwrap_or` or `unwrap_or_else`
- **THEN** the literal counts as a credential

#### Scenario: A name in brackets

- **WHEN** Python code writes `app.config["SECRET_KEY"] = "…"` with a credential
- **THEN** the value counts as a credential

#### Scenario: A path or a regular expression in a raw string

- **WHEN** code writes `let key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion"`
- **THEN** the check gives no lead, although `let password = r"hunter\2!"` gives one

#### Scenario: A message about a password

- **WHEN** code writes `errors["password"] = "Password is required"`
- **THEN** the check gives no lead and the message stays readable, because the sentence names a password

#### Scenario: A passphrase

- **WHEN** code writes `const PASSWORD = "Correct horse battery staple"`
- **THEN** the value counts as a credential, although it starts like a sentence

#### Scenario: A setting inside a longer literal

- **WHEN** code gives `const SETTINGS: &str` the value `host=db password='…' port=5432`
- **THEN** the password counts as a credential, although `SETTINGS` names none

#### Scenario: A credential with an escaped quote

- **WHEN** a string of JSON in the code gives a password that holds an escaped quote
- **THEN** the views mask the password as the file writes it, backslashes included

#### Scenario: A password that holds a quote

- **WHEN** a connection string's password holds a quote that does not end the literal, as a Rust raw string allows
- **THEN** the whole password is masked, although an apostrophe comes before the connection string in the literal
- **AND** code between two quoted parts of a connection string stays readable

#### Scenario: A constant that names a form field

- **WHEN** a Rust file declares `const PASSWORD_FIELD: &str = "password"` and a function named `verify_password`
- **THEN** a Security or Performance model reads every `password` in the code
- **AND** a finding in `verify_password` can pass verification

#### Scenario: A placeholder in a format string

- **WHEN** Rust code builds `format!("postgres://{user}:{password}@{host}/app")`
- **THEN** the check gives no lead and the line stays readable

#### Scenario: A variable in a shell script

- **WHEN** a script writes `PASSWORD=$DB_PASSWORD` or sends `$DB_PASSWORD` in a string of JSON
- **THEN** the check gives no lead and the script stays readable

### Requirement: Secrets in code reads the settings of Java and Kotlin repositories

Secrets in code SHALL find a password, key or token under a dotted or dashed name in a `.properties` or YAML file, in
an element or a named property of an XML file and in a Groovy setting with no equals sign. The value SHALL hold a
digit. A reference, an encrypted value and a placeholder with no default SHALL stay readable. A Security or
Performance prompt, a report and a film of a finding SHALL show the value masked.

#### Scenario: A password in each form

- **WHEN** a repository commits `spring.datasource.password=Tr0ub4dor` in `application.properties`,
  `key-store-password: Tr0ub4dor` in `application.yml`, `<db.password>Tr0ub4dor</db.password>` in `pom.xml`,
  `password 'Tr0ub4dor'` in `build.gradle` and `setPassword("Tr0ub4dor")` in a Java class
- **THEN** the secret check points at each line
- **AND** no Security or Performance prompt holds the value

#### Scenario: Values that are no secret

- **WHEN** a properties file holds `login.password=Passwort`, `db.password=${DB_PASSWORD}` and
  `db.password=ENC(nrmZtkF7T0kjG)`, and a Gradle script holds `password = nexusPassword`
- **THEN** the secret check finds no value in them and a model reads each line as written

#### Scenario: A report of a setting

- **WHEN** Carl reports a hardcoded secret at the password line of `application.properties`
- **THEN** verification accepts the line as one that holds a credential
- **AND** the stored finding and a film of it show the value masked

### Requirement: Secrets in code reads a password in a call, an argument or a pair

In every language Secrets in code SHALL find a password, key or token as the last argument of a call that sets it or
logs a user in, as the value after its quoted name or after an arrow, in a pair such as `password=…` inside a longer
text, and as the default of a placeholder. The value SHALL hold a digit and no space. A call named after another action
and a pair in source code outside a string SHALL NOT count.

#### Scenario: A password in a call

- **WHEN** code writes `setPassword("Tr0ub4dor")`, `withPassword("Tr0ub4dor")`, `SetBasicAuth("app", "Tr0ub4dor")` or
  `DriverManager.getConnection(url, "app", "Tr0ub4dor")`
- **THEN** the secret check points at each line and no Security or Performance prompt holds the value

#### Scenario: A password after its name

- **WHEN** code writes `put("password", "Tr0ub4dor")`, `"password" => "Tr0ub4dor"`, `"password" to "Tr0ub4dor"` or
  `getenv("DB_PASSWORD", "Tr0ub4dor")`
- **THEN** each value counts as a credential, in a language that the reader takes as lines too

#### Scenario: A connection string or a placeholder's default

- **WHEN** a file holds `jdbc:postgresql://db/app?user=app&password=Tr0ub4dor` or `${DB_PASSWORD:-Tr0ub4dor}`
- **THEN** the value counts as a credential and the rest of the text stays readable

#### Scenario: A text that is no password

- **WHEN** code writes `resetPassword("user-1234")`, `t("password", "Enter your password")`, `password=:password` in a
  query or a validation rule such as `"password" => "required|min:8"`
- **THEN** the check gives no lead and the text stays readable

### Requirement: Secrets in code reads the settings of PHP repositories

Secrets in code SHALL find a password, key or token in a PHP array, constant, property and `define` call, and as the
default of `env` and `getenv`. It SHALL find Laravel's application key and the salts of WordPress and Drupal. A read of
an environment variable with no default, a placeholder, a validation rule and a text into which PHP fills a variable
SHALL stay readable. A Security or Performance prompt, a report and a film of a finding SHALL show the value masked.

#### Scenario: A password in each form

- **WHEN** a repository commits `'password' => env('DB_PASSWORD', 'Tr0ub4dor')`,
  `define('DB_PASSWORD', 'Tr0ub4dor');`, `const DB_PASSWORD = 'Tr0ub4dor';` and
  `private string $password = 'Tr0ub4dor';`
- **THEN** the secret check points at each line
- **AND** no Security or Performance prompt holds the value

#### Scenario: Laravel's application key

- **WHEN** a committed file holds `APP_KEY=base64:` and 44 more characters of a key
- **THEN** the secret check points at the line and no prompt holds the key
- **AND** an empty `APP_KEY=` in `.env.example` gives no lead

#### Scenario: Keys and salts

- **WHEN** code writes a random value of 16 or more characters under `'key'` or in `$settings['hash_salt']`, and
  `define('NONCE_SALT', '…')` with a site's own salt
- **THEN** the secret check points at each line
- **AND** the text that WordPress ships in place of a salt gives no lead

#### Scenario: A secret after a very long text

- **WHEN** a file of any language holds a text of 190,000 characters and a password in a setting after it
- **THEN** the secret check points at the password's line

#### Scenario: Values that are no secret

- **WHEN** code writes `'password' => env('DB_PASSWORD')`, `'password' => 'required|min:8'`,
  `define('DB_PASSWORD', getenv('DB_PASSWORD'))`, `'password' => Hash::make($password)` and
  `$cacheKey = "orders.{$cook->id}.latest"`
- **THEN** the secret check finds no value in them and a model reads each line as written

#### Scenario: A password that only looks like a variable

- **WHEN** code writes `$dbPassword = '$uperPassword'` in single quotes or `$password = "kettle::Pass9"`, and a YAML or
  Python file writes such a value
- **THEN** the secret check points at each line, because PHP fills nothing into these texts
- **AND** `"mysql://$user:$dbPassword@$host/shop"` in double quotes gives no lead

### Requirement: Secrets in code reads the settings of .NET repositories

Secrets in code SHALL find a password, key or token in a connection string, in an `appsettings` file, in a named setting
of a `.config`, `.props` or project file, and in every form of a C# string. The value SHALL hold a digit where the form
alone does not prove a credential. A reference to a variable and a placeholder SHALL stay readable. A Security or
Performance prompt, a report and a film of a finding SHALL show the value masked.

#### Scenario: A password in each form

- **WHEN** a repository commits `"Default": "Server=db;User Id=app;Password=Tr0ub4dor"` in `appsettings.json`, `<add
  key="ApiKey" value="k3y-4f9a2c-7b1d8e6f" />` in `web.config`, `<ClearTextPassword>` settings in `nuget.config` and
  `new NetworkCredential("app", "Tr0ub4dor")` in a class
- **THEN** the secret check points at each line
- **AND** no Security or Performance prompt holds the value

#### Scenario: Forms of a C# string

- **WHEN** code assigns a key to `ApiKey` as `"…"`, `@"…"`, `$"…"` or `"""…"""`
- **THEN** the secret check points at each line

#### Scenario: Values that are no secret

- **WHEN** a file holds `Password=${DB_PASSWORD}`, `%NUGET_TOKEN%`, `$(ApiKey)`, `configuration["Payments:ApiKey"]` or a
  public key token of an assembly
- **THEN** the secret check finds no value in them and a model reads each line as written

### Requirement: Component code receives the existing Security checks

Security SHALL apply the existing script checks to executable component code, including bound template
expressions, and verify the reachable path and the relevant control before reporting an issue. Literal
markup, comments and style text SHALL NOT be treated as executable operations.

#### Scenario: A directive renders markup

- **WHEN** a Vue `v-html` binding or Svelte `{@html}` expression sends a value to raw HTML rendering
- **THEN** the existing `rawHtml` check can cite the binding and the originating expression
- **AND** ordinary escaped interpolation, a safe literal or effective sanitization yields no verified issue

#### Scenario: A control changes

- **WHEN** a component uses a shared input check and only the check's TypeScript file changes
- **THEN** the incremental read reaches the consuming component and verifies the control against the pinned code
- **AND** a shadowed helper name supplies no evidence about the imported function

### Requirement: Secrets in code covers the original component

Secrets in code SHALL scan the complete admitted component, including line-only regions, tests and stories.
Other Security subjects SHALL use production evidence only. Secret values and private registry addresses
SHALL stay masked in excerpts, model inputs, logs, links and delivered material.

#### Scenario: A story and a damaged block

- **WHEN** a story has a matching credential declaration and a component's unreadable script block has another
- **THEN** the secrets check can locate both declarations on their original lines without disclosing the values
- **AND** the story supplies no other Security subject with an operation

#### Scenario: An environment reference and a private setting

- **WHEN** the component references an environment variable and its config names a credentialed private registry
- **THEN** the variable reference alone yields no credential finding and the private setting is masked

### Requirement: Secrets in code reads the settings of Ruby repositories

Secrets in code SHALL find a password, key or token in a Ruby hash, a keyword argument, a constant, an instance
variable, a `config` assignment and the default of `ENV.fetch` and of `ENV[…] ||`. It SHALL find the secret key base of
Rails in `config/secrets.yml` and in an initializer. A read of an environment variable or of Rails' credentials with no
default, a placeholder and a text into which Ruby fills a value SHALL stay readable.

#### Scenario: A password in each form

- **WHEN** a repository commits `password: "Tr0ub4dor"`, `:password => "Tr0ub4dor"`, `DB_PASSWORD = "Tr0ub4dor"`,
  `config.smtp_password = "Tr0ub4dor"`, `ENV.fetch("DB_PASSWORD", "Tr0ub4dor")` and
  `ENV["DB_PASSWORD"] || "Tr0ub4dor"`
- **THEN** the secret check points at each line
- **AND** no Security or Performance prompt holds the value

#### Scenario: Rails' secret key base

- **WHEN** `config/secrets.yml` holds 128 hexadecimal characters under `secret_key_base` for `production`, or an
  initializer assigns them to `config.secret_key_base`
- **THEN** the secret check points at the line and no prompt holds the key
- **AND** `<%= ENV["SECRET_KEY_BASE"] %>` in its place gives no lead

#### Scenario: A key in a call, a fallback or a comparison

- **WHEN** code gives a key as a literal to `JWT.encode`, `OpenSSL::HMAC.hexdigest`,
  `ActiveSupport::MessageVerifier.new`, `Aws::Credentials.new`, `provider :github, id,`, `basic_auth "orders",` or
  `config.pepper =`, after `ENV["API_KEY"].presence ||`, in the block of `api_key { … }`, or compares it with
  `params[:token]`
- **THEN** the secret check points at each line and no Security or Performance prompt holds the key

#### Scenario: The credentials of a private gem server

- **WHEN** a workflow, a Dockerfile or a script sets `BUNDLE_GEMS__ACME__EXAMPLE=orders:Tr0ub4dor` or runs
  `bundle config gems.acme.example orders:Tr0ub4dor`
- **THEN** the secret check points at the line and no prompt holds the credential
- **AND** `BUNDLE_BUILD__PG=--with-pg-config=/usr/bin/pg_config` and `BUNDLE_LOCAL__FLEET=/srv/fleet` give no lead

#### Scenario: Values that are no secret

- **WHEN** code writes `password: ENV["DB_PASSWORD"]`, `password: ENV.fetch("DB_PASSWORD")`,
  `token: Rails.application.credentials.api_token`, `validates :password, length: { minimum: 8 }`,
  `password: "#{prefix}-#{suffix}"` and `has_secure_password`
- **THEN** the secret check finds no value in them and a model reads each line as written

#### Scenario: A test password

- **WHEN** a spec or a factory writes `password: "password123"`
- **THEN** the rule for secrets in test files applies

### Requirement: A secret of one or two words is masked only in its own file

A model SHALL read a secret value masked in every file of the selection. A value of one or two words with at most 15
characters, or a number of at most nine digits, SHALL be masked only in the file that sets it, and only as a whole word.
A report and a film SHALL follow the same rule. A text that names such a value as a password SHALL show it masked. A
finding whose symbol holds such a word SHALL NOT be refused for that.

#### Scenario: A word as a password

- **WHEN** a seed file sets `password: "library"` and another file declares `belongs_to :library`
- **THEN** a model reads the password masked in the seed file and `:library` as written in the other one

#### Scenario: A password with a digit

- **WHEN** a test sets `password: "Tr0ub4dor"` and a script holds `Tr0ub4dor` with no name beside it
- **THEN** the value is masked in both files

#### Scenario: A finding about a word

- **WHEN** a finding cites the seed file and says `sets the password "library", so any library page opens`
- **THEN** the stored text masks the quoted word and keeps the word in `library page`
- **AND** a finding in the method `create_library_admin` passes verification

### Requirement: A value that names or describes something is no secret

In every language Secrets in code SHALL leave a value readable if it is the name of a column, a class or a feature, a
storage key, a path, the type of a column, the rules of a field, a query, a tag of a page or a text for people, although
its own name holds `key`, `token` or `password`. In a file of translations only a value of 16 or more characters with a
digit SHALL count. A key that a person typed as words SHALL still count.

#### Scenario: Names under a secret's name

- **WHEN** code writes `$primaryKey = 'schoolYearTermID'`, `FEATURE_PORTAL_PASSWORD = 'portal_password'`,
  `CACHE_KEY = 'library:loans:by-day:v1.1:'` or `TOKEN_FILTER = " WHERE token = "`
- **THEN** the secret check finds no value in them and a model reads each line as written

#### Scenario: A translation

- **WHEN** `config/locales/de.yml` holds `password: Passwort`
- **THEN** the secret check finds no value in it
- **AND** a key such as `MAPS_API_KEY = "a8Fq2LpX9vRtZ3mWkQ7c"` in a folder of translations still counts
- **AND** `password: "Tr0ub4dor"` in `app/services/translations/deepl_client.rb` counts, because that file is code

#### Scenario: A key that a person typed

- **WHEN** a settings file holds `"Key": "This is my very long secret key"` or code writes
  `SigningKey = "MySecretSigningKeyOfTheClinic"`
- **THEN** the value counts as a credential

### Requirement: A transfer shows Security to the recipient alone

While a Security Inspection is offered, its report card, its number of issues and its findings SHALL reach only its
present readers and the recipient, once signed in with a verified address. After the takeover the old owner and every
earlier follower SHALL have no access to it.

#### Scenario: A forwarded offer

- **WHEN** somebody else opens the forwarded address, signed in or not
- **THEN** they learn that a Security Inspection is part of the offer, and nothing about its result
