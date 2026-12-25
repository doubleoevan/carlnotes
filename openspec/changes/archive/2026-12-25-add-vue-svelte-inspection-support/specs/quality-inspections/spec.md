# Spec Delta

## ADDED Requirements

### Requirement: Quality accounts for component entry points and template uses

Quality SHALL consider framework entry points, component registrations, template uses, re-exports and
auto-imports in the whole pinned selection before proposing an unused file, export or package. Unresolved
or incomplete component evidence SHALL prevent an unsupported removal claim. Quality SHALL retain its
ordinary review of other code.

#### Scenario: Used only in the template

- **WHEN** the only use of an imported component, event handler or package API is in a template
- **THEN** the corresponding declaration and dependency count as used
- **AND** an unrelated, provably unused dependency remains eligible for review

#### Scenario: Framework discovery

- **WHEN** a Nuxt page or SvelteKit route is reached by convention and renders a child through an index
- **THEN** neither entry nor child is treated as unreachable because a script lacks an explicit import

#### Scenario: An incomplete view of consumers

- **WHEN** a changed manifest has unchanged template consumers or a dynamic component could select one of
  several exports
- **THEN** consult the whole pinned evidence and make no removal claim based on the ambiguous or omitted use
- **AND** code outside the permitted selection is never loaded

### Requirement: Component structure checks retain script boundaries

Quality SHALL apply its structure and duplication rules to component code using original source spans.
It SHALL keep tests and stories as supporting evidence and verify both sides of a comparison.

#### Scenario: A long method in a short script beside a large template

- **WHEN** one component has a method that meets the existing structure threshold and another has a short
  method followed by hundreds of lines of markup
- **THEN** `functionStructure` cites only the qualifying method and never counts surrounding markup as its body

#### Scenario: A duplicated setup

- **WHEN** the same setup logic occurs in component tests and stories
- **THEN** the usual duplication checks can examine both pieces of evidence at their original lines
- **AND** common framework boilerplate alone does not justify a finding
