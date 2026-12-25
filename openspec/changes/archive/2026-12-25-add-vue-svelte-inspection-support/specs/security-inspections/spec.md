# Spec Delta

## ADDED Requirements

### Requirement: Component code receives the existing Security checks

Security SHALL apply the existing script checks to executable component code, including bound template
expressions, and verify the reachable path and the relevant control before reporting an issue. Literal
markup, comments and style text SHALL NOT be treated as executable operations.

#### Scenario: A directive renders markup

- **WHEN** a Vue `v-html` binding or Svelte `{@html}` expression sends a value to raw HTML rendering
- **THEN** the existing `rawHtml` check can cite the binding and the originating expression
- **AND** ordinary escaped interpolation, a safe literal or effective sanitization yields no verified issue

#### Scenario: A control changes

- **WHEN** a component uses a shared input check and only the check's TypeScript file changes
- **THEN** the incremental read reaches the consuming component and verifies the control against the pinned code
- **AND** a shadowed helper name supplies no evidence about the imported function

### Requirement: Secrets in code covers the original component

Secrets in code SHALL scan the complete admitted component, including line-only regions, tests and stories.
Other Security subjects SHALL use production evidence only. Secret values and private registry addresses
SHALL stay masked in excerpts, model inputs, logs, links and delivered material.

#### Scenario: A story and a damaged block

- **WHEN** a story has a matching credential declaration and a component's unreadable script block has another
- **THEN** the secrets check can locate both declarations on their original lines without disclosing the values
- **AND** the story supplies no other Security subject with an operation

#### Scenario: An environment reference and a private setting

- **WHEN** the component references an environment variable and its config names a credentialed private registry
- **THEN** the variable reference alone yields no credential finding and the private setting is masked
