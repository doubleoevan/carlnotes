# Spec Delta

## ADDED Requirements

### Requirement: Prove packaging and data compatibility

The isolated runner SHALL measure a CommonJS build by its resolved file format, compile a package import only with fixed TypeScript presets, or pass a bounded value from an isolated writer to an isolated reader. Keep script, import, resource and network restrictions for both stages.

#### Scenario: CommonJS consumers
- **WHEN** the selected file becomes an ES module
- **THEN** report the format transition without claiming a require call fails

#### Scenario: Compiler compatibility
- **WHEN** the old setting produces the named diagnostic on new releases
- **THEN** require the old import to compile before the change and the replacement setting to compile at both new endpoints

#### Scenario: Stored data
- **WHEN** a new reader rejects data that the previous writer produced
- **THEN** require successful same-release controls before and after the change and observe the rejection separately

### Requirement: State the coverage of the published skill

Generated Markdown SHALL include a single line below its title with the number covered, the total count of listed changes and a link to the cited guide. Exclude disproved claims. The verifier SHALL reconstruct the same line from the submitted data.

#### Scenario: A gap and a counterexample
- **WHEN** two entries pass, one change cannot be tested and one claim is disproved
- **THEN** show two of three and reject edits that disagree with the data
