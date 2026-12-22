## MODIFIED Requirements

### Requirement: Dependency, build, lock, minified, and generated files are not inspectable

Exclude dependency stores, build output, caches, generated files, minified files, test snapshots and lockfiles from ordinary source by path alone. Apply the same folder exclusions to stored package evidence. Tech Stack SHALL admit eligible locks only as bounded dependency metadata. The exclusions cover `node_modules`, `vendor`, `dist`, `build`, `out`, `target`, `coverage`, `.git`, `__pycache__`, generated folders and names, and migration JSON.

#### Scenario: A vendored dependency is left out

- **WHEN** a source file is under a `vendor` folder
- **THEN** it is not inspectable

#### Scenario: A lockfile is left out

- **WHEN** a file is a package manager's lockfile
- **THEN** it is excluded from ordinary source and only an eligible Tech Stack read can use its metadata

#### Scenario: Generated code is left out by its name

- **WHEN** a source file is named `routeTree.gen.ts` or `orders_pb2.py`
- **THEN** it is not inspectable

#### Scenario: A generated folder is left out

- **WHEN** a source file is under a `__generated__` folder
- **THEN** it is not inspectable

#### Scenario: A migration snapshot is left out

- **WHEN** a file is `packages/db/migrations/meta/0042_snapshot.json`
- **THEN** it is not inspectable, while `packages/db/migrations/0042_orders.sql` beside it is

#### Scenario: A first line that says generated leaves nothing out

- **GIVEN** a source file at `src/schema.ts` whose first line says that it is generated
- **WHEN** the inspectable files are listed
- **THEN** the file is inspectable, because its path matches no generated rule

#### Scenario: Generated names are determined by path

- **WHEN** a name contains `.gen.`, `.generated.`, `_pb2.` or `.pb.`, or a parent is `generated` or `__generated__`
- **THEN** the file remains excluded regardless of its content

#### Scenario: A virtual environment nested in a workspace

- **WHEN** a folder at any depth is `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `.tox`, `.nox`, `.mypy_cache`, `.pytest_cache`, `.ruff_cache`, `build`, `dist` or ends in `.egg-info`
- **THEN** every kind excludes its files before measurement, selection and evidence lookup
- **AND** similar names such as `environment` and `env.py` remain eligible

### Requirement: Quality reads selected tests for duplicated fixtures and setup

Quality SHALL admit selected tests for duplication and setup. Security SHALL use them only for Secrets in code. Performance and Tech Stack SHALL exclude test code. Tech Stack SHALL retain eligible test dependency manifests, lock metadata and configuration. Recognize `test`, `tests` and `__tests__` folders, `.test.` and `.spec.` names, and the Python test conventions.

#### Scenario: A test beside its source

- **WHEN** a file is named `cart.test.ts`
- **THEN** Performance and Tech Stack omit it, while Quality and the Security secret scan can inspect it

#### Scenario: A tests folder

- **WHEN** a source file is under a `tests` folder
- **THEN** it follows the same per-kind test rule

#### Scenario: Python tests with their own dependencies

- **WHEN** a workspace includes `tests/helpers.py`, `test_cart.py`, `cart_test.py`, `conftest.py` and `tests/requirements.txt`
- **THEN** all four Python files follow the test policy, even when a production module imports one
- **AND** Tech Stack retains the requirements file and excludes test calls

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack requires selected source with its governing declaration at preview, creation and pin. Accept JS or TS with `package.json`, Go with `go.mod` and Python with a supported project or requirements manifest. Unsupported choices SHALL grant no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains Python source without a governing dependency manifest
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

#### Scenario: A Python workspace

- **WHEN** selected production Python source belongs to a readable `pyproject.toml`, requirements file or Pipfile project
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** neither an unrelated sibling manifest nor a lock alone qualifies a workspace
