# Spec Delta

## ADDED Requirements

### Requirement: PHP structure leads use length and nesting

Code Quality SHALL report a structure lead for a PHP function or method that passes the existing length or nesting
limit, for a PHP file over the existing line limit and for a PHP file that declares three or more classes, interfaces,
traits or enums that other files can use. The functions of one file SHALL NOT count toward that limit. An import cycle
between PHP files SHALL be no lead.

#### Scenario: A long method and a deeply nested function

- **WHEN** a PHP method runs past 80 lines and a PHP function nests 4 levels deep
- **THEN** each gets a `functionStructure` lead with its name, path and lines
- **AND** a closure inside a method counts toward the length and the nesting of that method

#### Scenario: A file with many types

- **WHEN** one PHP file declares three classes and another declares one class and nine functions
- **THEN** the first file gets a `fileStructure` lead and the second one gets none

#### Scenario: Two models that name each other

- **WHEN** `Order.php` has a relation to `Customer` and `Customer.php` has a relation to `Order`
- **THEN** Quality reports no import cycle for them, because PHP loads a class only when code uses it

### Requirement: Cleanup makes no reachability claim about PHP

Code Quality SHALL NOT report a PHP file, class, function or Composer package as unreachable or unused from static
callers alone. A framework loads PHP code by configuration, container, route text, attribute, template or package
discovery, and the map does not see it. A PHP file SHALL NOT switch reachability off for the other languages of the
selection.

#### Scenario: A controller that only a route text names

- **WHEN** `routes/web.php` writes `Route::get('/orders', 'OrderController@index')`, a Blade file uses a helper
  function and `config/app.php` lists a provider
- **THEN** Quality reports no `noStaticCallers` and no `unusedExport` lead for the controller, the helper or the
  provider

#### Scenario: A class with no caller

- **WHEN** no selected file names a public class of `app/Services`
- **THEN** Quality reports no static lead that calls the class unused

#### Scenario: A package that no file uses

- **WHEN** `composer.json` requires a package and no selected file uses one of its classes
- **THEN** Quality reports no `declaredDependency` lead for it

#### Scenario: A changing require beside scripts

- **WHEN** a mixed selection holds a PHP file that writes `require $path` and unused TypeScript exports
- **THEN** the TypeScript files keep their reachability leads

#### Scenario: Module boundaries and duplication

- **WHEN** a PHP file of one Composer project uses a class of another project, and two PHP functions repeat one block
- **THEN** Quality still reviews the boundary from the resolved reference and the duplication as today
- **AND** the `use` statements at the top of two PHP files are no duplication

### Requirement: A guide is read beside its Composer file

Agent readiness SHALL read `composer.json` with the guides of a repository, because a documented build or test command
is checked against its scripts. The architecture read of every Inspection kind SHALL get the text of the same file.

#### Scenario: The guide of a Laravel application

- **WHEN** a repository holds `AGENTS.md`, `README.md` and a `composer.json` with a `test` script
- **THEN** Agent readiness reads the guides and `composer.json`
