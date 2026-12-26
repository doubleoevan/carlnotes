# Spec Delta

## ADDED Requirements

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
