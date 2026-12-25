# Spec Delta

## ADDED Requirements

### Requirement: Component selection agrees across reads

The shared selection policy SHALL admit Vue and Svelte source and its eligible resolver inputs, and exclude
`.nuxt/`, `.output/` and `.svelte-kit/` at any depth for every kind. The same rules SHALL govern measurement,
the quote, the pin, the source archive, rechecks and expanded paths. Each affected kind SHALL receive its next
file rules version without changing the size limit.

#### Scenario: Framework output inside a selected workspace

- **WHEN** a selected workspace has `app/Cart.vue`, `src/Cart.svelte`, a generated manifest and a route in
  each excluded directory
- **THEN** all four kinds admit the production components and exclude every generated path before counting bytes
- **AND** `output.svelte`, `.output-data/` and `my.nuxt/` do not match these folder rules

#### Scenario: Module selection

- **WHEN** a picked package has both components and ordinary scripts and an alias points into an unselected sibling
- **THEN** the eligible files contribute their original blob sizes once each
- **AND** the sibling's code never enters the read or a later expansion

#### Scenario: A preview predates the change

- **WHEN** an owner presents a confirmation for the earlier selection rules
- **THEN** it requires a new estimate before spend and an existing pinned selection remains intact

### Requirement: Component tests and stories follow the kind's test policy

Component tests, specs and stories SHALL count as test code, including companion scripts. Quality SHALL keep
these files behind production code. Security SHALL keep them for Secrets in code only. Performance and Tech
Stack SHALL omit their code. Tech Stack SHALL still keep eligible test-only package manifests, locks and
tool configuration.

#### Scenario: Companion files

- **WHEN** a workspace contains `Row.test.vue`, `Row.spec.svelte`, `Row.story.vue`, `Row.stories.svelte`,
  `Row.stories.ts`, `Row.svelte.test.js` and components under test or story folders
- **THEN** each path follows the same test policy during selection, prioritization and subject assignment
- **AND** `StoryCard.vue`, `src/history/Row.svelte` and `state.svelte.ts` remain production source

#### Scenario: A test-only package

- **WHEN** a test workspace has a dependency declaration, lockfile, test configuration and a story calling that package
- **THEN** Tech Stack receives the eligible metadata and no call site from the story

### Requirement: Components reach the subjects that inspect their operations

Each admitted component SHALL reach the relevant subject for its template and script operations. A missing
edge or incomplete scanner SHALL NOT remove a file from its eligible subject. A script that happens to be in
a framework project SHALL still be assessed by its operations.

#### Scenario: Components outside conventional frontend folders

- **WHEN** a component outside `pages/` renders a list, invokes a model client and calls a server handler
- **THEN** the component reaches frontend rendering and the applicable operation subjects
- **AND** a server utility with no page code receives no rendering work from its folder alone

#### Scenario: A component is the only source file

- **WHEN** a project contains a package manifest and a production Vue or Svelte component
- **THEN** its npm workspace qualifies for Tech Stack and its source is available to every applicable kind
