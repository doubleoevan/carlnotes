# Spec Delta

## ADDED Requirements

### Requirement: A nested file finds the package of a parent workspace

An npm import SHALL belong to the nearest `package.json` above its file that declares the package. A folder with its own
lockfile SHALL be the last one asked, and an unreadable `package.json` SHALL end the search. Without a declaration the
import SHALL stay unbound, whatever a lockfile holds. The finding SHALL keep the workspace of its file and SHALL name
the `package.json` that declares the package. Other ecosystems SHALL keep their rules.

#### Scenario: The parent declares it

- **WHEN** `server/deployments/aws/index.ts` imports `hono`, its own `package.json` doesn't declare it and
  `server/package.json` does
- **THEN** the use has the version installed for `server`, Tech Stack counts it, and the finding names
  `server/package.json`

#### Scenario: Several declarations

- **WHEN** the file's own `package.json` and one or two above it declare different versions
- **THEN** the nearest one wins

#### Scenario: The search ends

- **WHEN** a nested folder has its own lockfile or a `package.json` that can't be read, and only a folder above declares
  the package
- **THEN** the package is unknown for that file, and no version is guessed from a similar name or a transitive package

#### Scenario: A type alone

- **WHEN** a nested file imports only a type of the parent's package
- **THEN** no runtime use is added

#### Scenario: Declarations next to each file

- **WHEN** a repository declares each package in the `package.json` nearest to its imports
- **THEN** its result is the same as before

### Requirement: A workspace uses the nearest lockfile above it

An npm workspace SHALL take its installed versions from the nearest lockfile in its own folder or above it, and the
Node and Bun versions that the `package.json` beside that lockfile allows SHALL count for it. A picked folder SHALL
bring each `package.json` up to that lockfile, the lockfile, and the root's `package.json`. A `package.json` or a
lockfile that can't be read SHALL end the search.

#### Scenario: A lockfile between workspace and root

- **WHEN** `server/package-lock.json` covers `server/deployments/aws` and the root has no lockfile
- **THEN** the packages of `server/deployments/aws` have their installed versions

#### Scenario: A picked nested folder

- **WHEN** an Inspection reads only `server/deployments/aws`
- **THEN** the packages that `server/package.json` declares are bound with their versions, and no file of `server` is
  read for findings

#### Scenario: A lockfile that can't be read

- **WHEN** a workspace's own lockfile is too large or can't be fetched, and a folder above has another one
- **THEN** the workspace's versions are unknown, the report says so, and none is taken from the folder above

### Requirement: A project's main package can own the bare tags

A repository can tag its main npm package with bare versions and its other packages by name. If a package in a folder
has no tag with its own name, a bare version tag SHALL count as its tag only if the `package.json` in that folder at the
tag of the newest release names this package and that version. A changelog heading SHALL be read with its version inside
`<small>`.

#### Scenario: Vite

- **WHEN** Vite's repository tags `v8.4.6` for Vite and `create-vite@9.4.2` for another package
- **THEN** Tech Stack shows the notes of every Vite version between the installed one and the newest

#### Scenario: A bare tag of another package

- **WHEN** the `package.json` at the bare tag names another package or another version, or can't be read
- **THEN** the package gets no notes from bare tags, and the report says what is missing

### Requirement: Large npm packages can be read

Tech Stack and the Skills SHALL read the npm record of a package up to 100 MB.

#### Scenario: A package with thousands of versions

- **WHEN** a repository uses `vite`, `prisma` or `drizzle-orm`, whose records hold 39, 44 and 65 MB
- **THEN** Tech Stack finds their releases as for any other package
