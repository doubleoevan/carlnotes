## ADDED Requirements

### Requirement: Swift package declarations and pins are inert evidence
Tech Stack SHALL read bounded Swift manifests, package locks, Xcode package and product references, Podfiles and pod locks as data. It SHALL distinguish direct dependencies from transitive pins, constraints from installed versions and branches or revisions from releases. It SHALL never run build files or resolve dependencies by executing project code.

#### Scenario: A project and a package share a repository
- **WHEN** matching Xcode and package declarations have a compatible exact pin
- **THEN** preserve both declaration locations and use only the matching identity, target and version
- **AND** a same-named fork, incompatible pin, branch or bare revision supplies no installed release

#### Scenario: A computed declaration
- **WHEN** a manifest constructs a dependency at run time or a Podfile includes executable hooks
- **THEN** retain supported literal declarations, report unresolved items and execute nothing

### Requirement: Swift release evidence identifies actual uses
A supported action SHALL tie a declaration to release tags, relevant release notes or changelog evidence, and affected uses proved by target, product or equally unambiguous metadata. Pod evidence SHALL require verified public source metadata for the pod and version. An unsupported association SHALL yield a coverage note. Every finding SHALL expose a Fix Prompt.

#### Scenario: A product exports a differently named module
- **WHEN** verified upstream target and product data connect an import and bound call to a release change
- **THEN** the Fix Prompt names the package, versions, declaration, source, relevant calls and action
- **AND** similar spellings, a shadowed declaration and a sibling product alone prove no use

#### Scenario: A pod has no verified source
- **WHEN** a lock lists a subspec but metadata does not verify its public repository and release
- **THEN** explain the coverage gap and retain every independent package action

### Requirement: Swift lookups preserve private identities
For a private selection every outbound request that identifies a dependency SHALL require independent prior public evidence for that exact coordinate and any disclosed pin. Neither credentials nor unproved repository locations SHALL leave the system. That constraint SHALL hold on redirects, retries, pagination, cache misses and model requests.

#### Scenario: A private fork on a public host
- **WHEN** a public package and a private fork share their last path segment
- **THEN** no probe, lookup or request names the private fork and the report records the gap safely

#### Scenario: Public package in a private app
- **WHEN** the exact owner and repository appear in `swift-package-modules.json`
- **THEN** the record authorizes public lookup and a unique exported module can establish ownership
- **AND** an unknown coordinate without other independent proof gets a note and zero requests

#### Scenario: Permission changes
- **WHEN** previously valid proof expires between pages or a response proposes a different unproved repository
- **THEN** no request to the new or unproved location occurs

### Requirement: A Swift source outage preserves the report
Transient tag, release, changelog and metadata reads SHALL use existing bounded retries and respect cancellation and rate limits. Persistent failures SHALL reduce only attributable coverage. The report SHALL keep verified work and state what is missing.

#### Scenario: One source stays rate limited
- **WHEN** one repository keeps returning a rate limit and another returns valid release evidence
- **THEN** the latter still yields its finding and Fix Prompt, and delivery reports the first source's gap without a duplicate charge
