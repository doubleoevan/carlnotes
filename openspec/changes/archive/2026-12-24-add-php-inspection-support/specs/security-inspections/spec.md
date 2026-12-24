# Spec Delta

## ADDED Requirements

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
