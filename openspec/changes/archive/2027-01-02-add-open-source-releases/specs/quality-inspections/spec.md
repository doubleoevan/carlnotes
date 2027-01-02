# Spec Delta

## ADDED Requirements

### Requirement: A nested import counts as use of the parent's package

Cleanup SHALL count an import of a nested workspace as use of the package that a parent `package.json` declares, also
when it imports only a type.

#### Scenario: Only nested files use it

- **WHEN** `server/package.json` declares `hono` and only files of a nested workspace import it
- **THEN** Cleanup does not suggest to remove it

#### Scenario: Nobody uses it

- **WHEN** no file in or below the declaring workspace imports the package
- **THEN** Cleanup suggests it as before
