# Spec Delta

## ADDED Requirements

### Requirement: A subject with many leads keeps the strongest

If a Performance or Security subject has more than 100 candidates, the finder's prompt SHALL hold 100 of them. For
Performance the ones in files that a route reaches SHALL come first, then `loopQuery`. For Security the ones with
request data SHALL come first, and the checks SHALL take turns. Each file SHALL show its first candidate of a check
before another shows its second. Up to 100 candidates SHALL keep the reader's order. All Performance candidates SHALL
count for incremental planning.

#### Scenario: More than 100 candidates

- **GIVEN** the database subject has 400 candidates, and 150 of them are in one file that no route reaches
- **WHEN** the finder starts the subject
- **THEN** its prompt holds 100 candidates, and those in files that a route reaches come first
- **AND** no file shows a second candidate of a check before each equal file shows its first

#### Scenario: More than 100 Security candidates

- **GIVEN** the injection subject has 300 `rawHtml` candidates and 80 `rawQuery` candidates, 5 of them with request data
- **WHEN** the finder starts the subject
- **THEN** its prompt holds 50 candidates of each check
- **AND** the 5 with request data are the first `rawQuery` candidates

#### Scenario: Files full of secrets

- **GIVEN** three files hold 1,000 secret-shaped values each, and a fourth file holds one
- **WHEN** the finder starts the secrets subject
- **THEN** its prompt lists the value of the fourth file

#### Scenario: Up to 100 candidates

- **WHEN** a subject has 100 candidates
- **THEN** its prompt lists all of them in the order of their paths and lines

### Requirement: A lead names the query that a called method runs

If a candidate marks a call whose query is in the called method, the finder's prompt SHALL name the path and the line of
the query. It SHALL name them only if the session can read that file and the pass read that line. A candidate with no
such query SHALL hold neither field.

#### Scenario: A query that the session can read

- **WHEN** a loop in `InvoiceReport.php` calls `find` of `CustomerRepository.php`, and the session can read both files
- **THEN** the lead has the line of the call and names `CustomerRepository.php` with the line of the query

#### Scenario: A query outside the session

- **WHEN** the session cannot read the file with the query
- **THEN** the lead keeps its own path and line and names no query

### Requirement: Cited PHP lines are checked with PHP's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare declaration, in PHP as in the other languages. A line that starts with `#[` SHALL count as an attribute
and never as a comment. A cited line SHALL count as a worker if its text registers one or if the source reader found one
there.

#### Scenario: A worker behind an attribute

- **WHEN** a finding cites a release instruction and the line `#[AsMessageHandler]` of a Messenger handler
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `public function handle(OrderMailer $mailer): void`, with or without a comment after it
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A method under each form of its name

- **WHEN** reports name one method as `App\Services\OrderService::total`, `OrderService->total` and `total`
- **THEN** each report finds the method, and all of them are one stored finding

#### Scenario: A comment as the focus

- **WHEN** a report focuses on `# send the reminder` or `// send the reminder`
- **THEN** the report is refused, because the line holds no code

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `use`, `public` or another word of
  PHP's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line
