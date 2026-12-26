# Spec Delta

## MODIFIED Requirements

### Requirement: A subject with many leads keeps the strongest

If a Performance or Security subject has more than 100 candidates, the finder's prompt SHALL hold 100 of them. For
Performance the ones in files that a route reaches SHALL come first, then `loopQuery`. For Security the ones in
production code SHALL come before those in tests, then the ones with request data, and the checks SHALL take turns.
Among equal ones each file SHALL show its first candidate of a check before another shows its second. Up to 100
candidates SHALL keep the reader's order. All Performance candidates SHALL count for incremental planning.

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

#### Scenario: Security candidates in tests

- **GIVEN** the injection subject has 100 candidates in tests, all with request data, and 2 in production code
- **WHEN** the finder starts the subject
- **THEN** its prompt starts with the 2 candidates in production code

## ADDED Requirements

### Requirement: Cited Ruby lines are checked with Ruby's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare declaration, in Ruby as in the other languages. A line that starts with `#` SHALL count as a comment. A
class line that registers a worker SHALL count as a worker. A Ruby method SHALL be found under each form of its name.

#### Scenario: A worker in a class line

- **WHEN** a finding cites a release instruction and the line `class ReceiptJob < ApplicationJob` or
  `include Sidekiq::Job`
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `def index`, `module Billing`, `private` or `end`
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A method under each form of its name

- **WHEN** reports name one method as `Billing::InvoiceTotals#total`, `InvoiceTotals.total`, `#total` and `total`
- **THEN** each report finds the method, and all of them are one stored finding

#### Scenario: A line of a template

- **WHEN** a report focuses on `<%= rental.customer.name %>` in line 6 of an ERB template
- **THEN** the report is accepted, because the line holds a call
- **AND** a line with only `<% end %>` or `<%# note %>` is refused

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `end`, `do`, `module` or another word
  of Ruby's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line
