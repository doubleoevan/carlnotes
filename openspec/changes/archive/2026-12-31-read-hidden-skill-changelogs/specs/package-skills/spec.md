## MODIFIED Requirements

### Requirement: Discover an official upgrade guide

The app SHALL use public Topic Sources, verified package metadata and existing Inspection release readers to find
package-specific migration guidance. A page names its releases if most of its sections name the release that made their
changes. A guide job SHALL read the package's changelog too if no page among the Topic's Sources names its releases.

#### Scenario: No supplied guide

- **WHEN** a public assignment supplies a package and no guide URL
- **THEN** read eligible sources and verified guide links without trusting arbitrary redirects or sibling packages

#### Scenario: A page hides the changelog

- **WHEN** the Topic's Sources lead to a migration page that lists changes without their releases
- **THEN** read the package's changelog in the same job

#### Scenario: A section names no release

- **WHEN** a section of a guide or of a Scan's page names no published release
- **THEN** send no request for it, because each of its entries would be refused

#### Scenario: A job ended without the changelog

- **WHEN** a sweep finds one of the four guide jobs that ended without the changelog of `ai`, `vite`, `@tanstack/ai` or
  `@tanstack/react-start`, and the job still has its first allowance
- **THEN** reopen the job with its receipts, its spend and $10 on top of its spend

#### Scenario: A job reopened once

- **WHEN** a sweep finds a job that has reopened before, also after its next end, a restart or a new writer version
- **THEN** leave the job as it is

#### Scenario: Another job has ended

- **WHEN** a sweep finds a finished job of another package, another writer version or a Scan
- **THEN** leave the job closed with its first allowance

#### Scenario: A worker of the previous release meets a reopened job

- **WHEN** a deploy is under way and a worker of the previous release gets the workflow of a reopened job
- **THEN** it reads nothing and changes nothing, and the next sweep starts the job for a new worker
