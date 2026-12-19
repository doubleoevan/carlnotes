# Spec Delta

## ADDED Requirements

### Requirement: The runtime image includes the source reader binary

A first Dockerfile stage SHALL build the binary from the locked crate, and the runtime stage SHALL copy only the
binary to the path the worker's setting defaults to. The build SHALL fail if the binary cannot be built.

#### Scenario: The inspection worker finds the binary

- **WHEN** an inspections replica starts from the image with no setting for the binary's path
- **THEN** a read starts the binary at the default path

#### Scenario: The crate's source stays out of the image

- **WHEN** the runtime image is built
- **THEN** it holds the binary and none of the crate's source, rules or build output

#### Scenario: The image smoke runs the binary

- **WHEN** CI runs the production image before a release
- **THEN** the smoke runs the binary inside the image and fails if it does not start

#### Scenario: A replica without the binary

- **WHEN** an inspections replica starts and the binary is missing or does not run
- **THEN** the replica reports a startup failure and polls nothing

### Requirement: The inspection worker hash covers the source reader

The inspection worker hash SHALL cover the source reader binary, so a change to the crate alone deploys the
inspection service.

#### Scenario: A crate-only change deploys the inspection service

- **WHEN** a push changes one rule file of the crate and nothing else
- **THEN** the release deploys the inspection service

#### Scenario: A push outside the closure and the crate

- **WHEN** a push changes neither the inspection closure nor the crate
- **THEN** the hash is unchanged and running passes continue
