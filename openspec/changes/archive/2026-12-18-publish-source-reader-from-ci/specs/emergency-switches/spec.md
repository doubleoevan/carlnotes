# Spec Delta

## MODIFIED Requirements

### Requirement: The runbook has a Rollback part

The Rollback part SHALL say that a request-serving service is rolled back by deploying the previous build to that
service alone, that the worker is never rolled back past a `patched` workflow change, that a migration adds in one
release and removes in a later one, that setting the `RELEASE_FREEZE` repository variable to `true` freezes deploys,
that a docs commit also deploys, and that every deploy purges the edge.

#### Scenario: An operator rolls one service back

- **WHEN** a release breaks page renders and the operator opens the Rollback part
- **THEN** it gives the steps to deploy the previous build to that service alone, and says the schema stays at the
  new release's

#### Scenario: The worker stays past a patch

- **WHEN** the operator considers rolling the worker back past a release that added a `patched` change
- **THEN** the Rollback part says not to, because workflows that recorded the patch would no longer replay

#### Scenario: A deploy freeze is one step

- **WHEN** the owner wants no deploy during the wave
- **THEN** the Rollback part names the `gh` command that sets `RELEASE_FREEZE` and the one that deletes it
