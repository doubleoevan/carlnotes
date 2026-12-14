# Spec Delta

## MODIFIED Requirements

### Requirement: A file is inspectable by its module, its size, and its extension

A file SHALL belong to a picked module or the whole selected repository and contain at most 200,000 bytes. Keep approved source, config and schema extensions and a `README` at the repository or selected module root. Quality also admits its scoped rulebook and other text source languages. Performance SHALL also admit the deployment and infrastructure paths below. All existing exclusions still apply.

#### Scenario: A large source file is left out

- **WHEN** a source file is 250,000 bytes
- **THEN** it is not inspectable

#### Scenario: An image is left out

- **WHEN** an image has no listed extension and matches no allowed name or path
- **THEN** it is not inspectable

#### Scenario: A README at a module's root is kept

- **WHEN** a picked repository module has a `README` at its root
- **THEN** the `README` is inspectable

#### Scenario: A file outside the picked modules is left out

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** a source file is at `packages/web/src/cart.ts`
- **THEN** it is not inspectable

#### Scenario: A Performance selection contains deployment files

- **WHEN** a selected service contains `Dockerfile`, `Dockerfile.worker`, `api.Dockerfile`, `Procfile`, `Procfile.production`, `main.tf` and `worker.tf.json`
- **THEN** Performance includes those files in both its measured size and its snapshot
- **AND** unrelated extensionless files, Terraform state and local environment files stay out

## ADDED Requirements

### Requirement: Performance reads deployment and worker definitions at the pinned commit

Performance SHALL select Dockerfiles, Procfiles, continuous integration and release workflows, Northflank, Kubernetes, Fly, Render and Terraform definitions together with worker and queue setup. The estimate, module picker, pin, snapshot and change comparison SHALL use the same path and size rules. The Inspection SHALL read files as data without executing repository code or contacting the deployment platform.

#### Scenario: Supported definitions use familiar extensions

- **WHEN** the selection contains `.github/workflows/release.yml`, `.gitlab-ci.yml`, `infra/northflank/release-main.json`, `k8s/worker.yaml`, `fly.toml`, `render.yaml`, worker source and queue config
- **THEN** each eligible path contributes once to the measured size and appears once in the snapshot
- **AND** the finder can follow a release command through the process entry point to queue registration

#### Scenario: File exclusions win

- **WHEN** a Dockerfile sits under a test or generated folder, a Terraform file exceeds the byte limit, or a release file belongs to an unselected root module
- **THEN** none enters the measured selection, the snapshot or the finder’s evidence
- **AND** Performance retains the existing dependency, build, lockfile, minified file and archive link exclusions

#### Scenario: A pinned commit has a snapshot under the previous rules

- **WHEN** an eligible Performance Inspection reads that commit under the wider policy
- **THEN** it uses a fresh selection and cannot reuse the previous snapshot
- **AND** another inspection kind keeps its own selection, cache identity and existing files
