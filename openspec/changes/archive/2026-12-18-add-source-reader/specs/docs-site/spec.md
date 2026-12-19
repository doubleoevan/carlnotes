# Spec Delta

## ADDED Requirements

### Requirement: The Health Code Inspection page lists language support

The guide SHALL list TypeScript, JavaScript and Go as fully supported and SHALL say that every other inspectable
language is read-only. It SHALL say in customer language what each level covers: symbols and imports, static checks,
verification by symbol and Tech Stack.

#### Scenario: A reader has a Go service

- **WHEN** a reader checks whether Go is supported
- **THEN** the page lists Go with full support and says Tech Stack reads `go.mod`

#### Scenario: A reader has a Python service

- **WHEN** a reader checks whether Python is supported
- **THEN** the page says Python files are read and can have findings
- **AND** it says Tech Stack does not cover Python

### Requirement: Docs pages state the current inspection size limit

Every docs page that states the inspection size limit SHALL state the value of `INSPECTION_SIZE_LIMIT_BYTES` in
megabytes.

#### Scenario: The limit changes

- **WHEN** the limit changes
- **THEN** the Health Code Inspection guide and the Add to AI guide state the new value
- **AND** a test fails if either page states another value

## MODIFIED Requirements

### Requirement: The Health Code Inspection page explains the module picker

The guide SHALL explain optional workspaces, sizes, switches, Everything else and the running total against the current
size limit. Explain how Carl chooses files that fit, estimates only that scope and lists omissions.

#### Scenario: A reader's repository is over the size limit

- **WHEN** a reader previews more eligible files than the size limit holds
- **THEN** the guide explains that the reader can proceed with what fits or narrow the workspace selection

#### Scenario: A reader wants to inspect part of a repository

- **WHEN** a reader looks for how to inspect fewer workspaces
- **THEN** the page says that any repository's workspaces can be switched on and that the estimate follows what is
  picked

#### Scenario: A reader is on another plan

- **WHEN** a reader on the free, Plus or Premium plan reads the page
- **THEN** it says that the Enterprise plan includes one repository for inspections and links the plans and limits page

#### Scenario: A smaller selection

- **WHEN** the chosen workspaces fit
- **THEN** explain that the size limit excludes none of their eligible files
