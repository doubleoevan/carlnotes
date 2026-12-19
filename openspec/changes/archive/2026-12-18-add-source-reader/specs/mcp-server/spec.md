# Spec Delta

## ADDED Requirements

### Requirement: create_inspection offers Tech Stack for Go modules

create_inspection SHALL treat a Go module as eligible for Tech Stack under the same rule as the apps. Its result for
an unsupported selection SHALL name both supported manifests.

#### Scenario: A Go module previews for Tech Stack

- **WHEN** the caller previews a Tech Stack Inspection of a repository with a `go.mod` and Go source
- **THEN** the result holds an estimate and a confirmation

#### Scenario: An unsupported selection

- **WHEN** the selection holds only Python source
- **THEN** the result says Tech Stack needs a `package.json` with JavaScript or TypeScript or a `go.mod` with Go
- **AND** it holds no confirmation and nothing is charged

## MODIFIED Requirements

### Requirement: create_inspection previews the repository before it creates anything

Without a valid confirmation create_inspection SHALL create, reserve and charge nothing. Return owner, repository,
workspace sizes, requested and selected bytes, current limit, omissions and estimated cents for what fits. An eligible
preview SHALL include a signed confirmation for the selected scope and price.

#### Scenario: A small repository previews with a confirmation

- **GIVEN** a user on the Enterprise plan with no inspection Topic
- **WHEN** their client calls `create_inspection` with a public repository of 2,900,000 inspectable bytes and no
  `module_paths`
- **THEN** the result lists the repository's modules with their sizes, a total of 2,900,000 bytes against the
  inspection size limit, an estimate of 3880 cents and a confirmation
- **AND** no Topic, Inspection Repository or Inspection exists, and nothing is reserved or charged

### Requirement: create_inspection accepts optional module paths at all sizes

Both MCP routes SHALL describe and offer an Inspection of the files that fit. With no module_paths consider all eligible
files. With valid paths consider those workspaces alone. Use the same ordering, byte limit, price and explicit
confirmation rules as the apps. Describe issues and coverage without assurance claims.

#### Scenario: No workspace selected

- **WHEN** the caller requests an eligible repository over the size limit
- **THEN** return the bounded selection and confirmation and explain omitted scope without demanding module_paths

#### Scenario: A pick fits

- **WHEN** the caller selects one or more workspaces within the limit
- **THEN** price those workspaces only and persist their paths upon confirmation

#### Scenario: A pick exceeds the limit

- **WHEN** the selected workspaces together exceed the size limit
- **THEN** offer the files that fit within those workspaces, matching both apps

#### Scenario: An unknown path

- **WHEN** the caller names an undetected module
- **THEN** list available choices and withhold confirmation

#### Scenario: A stale quote

- **WHEN** selection, commit or cost changes before confirmation
- **THEN** offer a new preview and charge nothing
