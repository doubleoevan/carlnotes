# Spec Delta

## ADDED Requirements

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
