# Spec Delta

## ADDED Requirements

### Requirement: The package registries Source returns the chosen packages

A Source of kind `package_registries` SHALL return one Resource for each package that the rules choose: the maker's
page, the title and the page's text, together with the package, its version and its score. It SHALL call no model. Only
the server SHALL create such a Source. Source pickers, suggestions, the chat and MCP SHALL neither offer nor accept the
kind.

#### Scenario: Open Source Releases is scanned

- **WHEN** its Scan ingests its one Source
- **THEN** the Source returns the chosen packages in their order, and the Scan searches the web for nothing

#### Scenario: The same answers twice

- **WHEN** two Scans read the same answers of the registries on one day
- **THEN** both return the same packages in the same order, and no Finding is added, removed or reviewed again

#### Scenario: A person sends the kind

- **WHEN** a client, a chat or an MCP call sends a Source of this kind for any Topic
- **THEN** the save is refused

#### Scenario: One registry does not answer

- **WHEN** one of the nine registries is down
- **THEN** the Source returns the packages of the others, records which one did not answer, and the Scan completes
