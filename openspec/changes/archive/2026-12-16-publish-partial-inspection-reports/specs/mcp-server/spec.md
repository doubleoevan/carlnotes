# Spec Delta

## ADDED Requirements

### Requirement: create_inspection accepts optional module paths at all sizes

Both MCP routes SHALL describe and offer an Inspection of the files that fit. With no module_paths consider all eligible files. With valid paths consider those workspaces alone. Use the same ordering, byte limit, price and explicit confirmation rules as the apps. Describe issues and coverage without assurance claims.

#### Scenario: No workspace selected

- **WHEN** the caller requests a 60 MB eligible repository
- **THEN** return the bounded selection and confirmation and explain omitted scope without demanding module_paths

#### Scenario: A pick fits

- **WHEN** the caller selects one or more workspaces within the limit
- **THEN** price those workspaces only and persist their paths upon confirmation

#### Scenario: A pick exceeds the limit

- **WHEN** the selected workspaces together exceed 50 MB
- **THEN** offer the files that fit within those workspaces, matching both apps

#### Scenario: An unknown path

- **WHEN** the caller names an undetected module
- **THEN** list available choices and withhold confirmation

#### Scenario: A stale quote

- **WHEN** selection, commit or cost changes before confirmation
- **THEN** offer a new preview and charge nothing

### Requirement: create_inspection applies the same admission rules as the apps

A `create_inspection` call that the web's create would refuse SHALL return a result that names the reason, on the
first call and with no confirmation, and SHALL write nothing. A refusal for `inspection:create`, which is asked
before the repository is read, SHALL link the plans page on carlnotes.com and SHALL start no purchase. The repository
limit SHALL be a refusal of its own once the repository is known, and its result SHALL link no plans page.

#### Scenario: The user's plan has no inspections

- **WHEN** a user on the Premium plan, whose `repositoryLimit` is 0, calls `create_inspection`
- **THEN** the result says inspections need the Enterprise plan, links the plans page, and holds no confirmation
- **AND** GitHub is not read

#### Scenario: Manual inspections are paused by the cutoff

- **GIVEN** a user on the Enterprise plan past the `manualInspections` cutoff, at which the `creation` trigger
  counts as manual
- **WHEN** their client calls `create_inspection` with a public repository
- **THEN** the result says manual inspections are paused until the 1st, which the web's create returns as a 402,
  and it holds no confirmation

#### Scenario: The remaining budget does not cover the first Inspection

- **GIVEN** a user on the Enterprise plan with no inspection Topic and no open reservation, whose spend of 19650
  cents of a 25000 cent monthly budget is under the `manualInspections` cutoff and leaves 5350 cents, and an
  inspection estimate of 5400 cents
- **WHEN** their client calls `create_inspection`
- **THEN** the result says the budget is 50 cents short of the first Inspection, which the web's create returns as a
  402, and it holds no confirmation

#### Scenario: A media pause permits the preview

- **GIVEN** an admin's recording pause or topic video pause is on, or the speech model is empty
- **WHEN** a client calls `create_inspection`
- **THEN** the eligible preview offers confirmation without waiting for media

#### Scenario: The repository limit is reached

- **GIVEN** a non-admin user on the Enterprise plan, who passes `inspection:create`, and whose inspection Topics
  already name one repository
- **WHEN** their client calls `create_inspection` with another repository
- **THEN** the result says the plan's limit of 1 repository is reached and links no plans page, it holds no
  confirmation, and nothing is created

#### Scenario: A private repository and one that does not exist are refused alike

- **WHEN** the client calls `create_inspection` with the url of a private repository, or with a GitHub url whose
  owner and name match no repository, both of which the repository reader reads as not found
- **THEN** the result says GitHub shows no public repository at that url, it holds no module and no confirmation,
  and nothing is created

#### Scenario: A tree over 1 GB can contain readable files

- **WHEN** the client calls `create_inspection` with a public repository whose files total over 1 GB
- **THEN** an eligible readable selection gets its bounded estimate and confirmation

#### Scenario: A repository the user already inspects is refused

- **GIVEN** a user who owns a Performance inspection Topic for a repository
- **WHEN** their client calls `create_inspection` with that repository and `performance`
- **THEN** the result names the Topic they already have, and nothing is created

#### Scenario: An archived repository is refused

- **WHEN** the client calls `create_inspection` with an archived public repository
- **THEN** the result says an archived repository cannot be inspected, and nothing is created

#### Scenario: A url that is not a GitHub repository is refused

- **WHEN** the client calls `create_inspection` with a url on another host
- **THEN** the result says the url is not a GitHub repository, and no request is sent to that host

## MODIFIED Requirements

### Requirement: create_inspection previews the repository before it creates anything

Without a valid confirmation, create_inspection SHALL create, reserve and charge nothing. Return owner, repository, workspace sizes, requested and selected bytes, current limit, omissions and estimated cents for what fits. An eligible preview SHALL include a signed confirmation for the selected scope and price.

#### Scenario: A small repository previews with a confirmation

- **GIVEN** a user on the Enterprise plan with no inspection Topic
- **WHEN** their client calls `create_inspection` with a public repository of 2,900,000 inspectable bytes and no
  `module_paths`
- **THEN** the result lists the repository's modules with their sizes, a total of 2,900,000 bytes against 50,000,000,
  an estimate of 3880 cents, and a confirmation
- **AND** no Topic, Inspection Repository, or Inspection exists, and nothing is reserved or charged

## REMOVED Requirements

### Requirement: create_inspection takes module paths at any size and needs them only over the limit

**Reason**: A size-only refusal prevents a useful partial read.

**Migration**: Use “create_inspection accepts optional module paths at all sizes”.

### Requirement: create_inspection names the reason it refuses

**Reason**: A media pause or large tree alone no longer warrants a refusal.

**Migration**: Use “create_inspection applies the same admission rules as the apps”.
