# Spec Delta

## ADDED Requirements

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
