# Spec Delta

## ADDED Requirements

### Requirement: Ruby structure leads use length and nesting

Code Quality SHALL report a structure lead for a Ruby method that passes the existing length or nesting limit, for a
Ruby file over the existing line limit and for a Ruby file that declares three or more classes or modules that other
files can use. A module that only holds other declarations SHALL NOT count toward that limit. An import cycle between
Ruby files SHALL be no lead.

#### Scenario: A long method and a deeply nested method

- **WHEN** a Ruby method runs past 80 lines and another nests 4 levels deep
- **THEN** each gets a `functionStructure` lead with its name, path and lines
- **AND** a `do` block inside a method counts toward the length and the nesting of that method, and a block in braces
  only toward its length

#### Scenario: Calls that only describe

- **WHEN** a routes file, a schema file, a rake file or a spec nests blocks 6 levels deep
- **THEN** none of them gets a `functionStructure` lead, because no method holds the blocks

#### Scenario: A file with many types

- **WHEN** one Ruby file declares three classes inside `module Billing`, and another declares one class and nine methods
- **THEN** the first file gets a `fileStructure` lead and the second one gets none
- **AND** a class of errors with no body, such as `class RateError < StandardError; end`, does not count

#### Scenario: Two models that name each other

- **WHEN** `rental.rb` has a relation to `Customer` and `customer.rb` has a relation to `Rental`
- **THEN** Quality reports no import cycle for them, because Rails loads a class only when code uses it

### Requirement: Cleanup makes no reachability claim about Ruby

Code Quality SHALL NOT report a Ruby file, class, module, method or gem as unreachable or unused from static callers
alone. Rails calls actions, callbacks, helpers, policies, serializers and components by name, and the map does not see
it. A Ruby file SHALL NOT switch reachability off for the other languages of the selection.

#### Scenario: Code that Rails finds by a name

- **WHEN** no selected file names `RentalPolicy`, the action `index`, the helper `rental_price`, a concern, a rake task
  or a migration
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for any of them

#### Scenario: A gem that no file uses

- **WHEN** a Gemfile lists a gem and no selected file uses one of its constants
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: Module boundaries and duplication

- **WHEN** a Ruby file of one engine uses a class of another engine, and two Ruby methods repeat one block
- **THEN** Quality still reviews the boundary from the resolved reference and the duplication as in other languages
- **AND** the `require` lines at the top of two Ruby files are no duplication

### Requirement: A guide is read beside its Gemfile

Agent readiness SHALL read a `Gemfile` and a `Rakefile` with the guides of a repository, because a documented setup or
test command is checked against them. The architecture read of every Inspection kind SHALL get the text of the same
files, with the address of a private gem server as a placeholder.

#### Scenario: The guide of a Rails application

- **WHEN** a repository holds `AGENTS.md`, `README.md`, a `Gemfile` and a `Rakefile`
- **THEN** Agent readiness reads the guides and both files
