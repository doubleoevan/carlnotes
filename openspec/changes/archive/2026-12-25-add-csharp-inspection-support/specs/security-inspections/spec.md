# Spec Delta

## ADDED Requirements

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
