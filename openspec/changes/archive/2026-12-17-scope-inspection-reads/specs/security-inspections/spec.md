# Spec Delta

## ADDED Requirements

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
