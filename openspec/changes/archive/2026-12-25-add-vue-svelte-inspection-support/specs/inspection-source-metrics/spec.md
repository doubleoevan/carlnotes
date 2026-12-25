# Spec Delta

## ADDED Requirements

### Requirement: Scaled Vue and Svelte reads preserve the current headroom

The offline benchmark SHALL exercise Vue and Svelte separately and together with every fully supported
language for every kind at the current size limit. It SHALL preserve the workload, cold repeats, peak and
time measurements and limits of the earlier language runs. A missing measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader while keeping the size limit.

#### Scenario: Each workload at the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the Nuxt fixture, the SvelteKit fixture
  or the mixed tree in a production-sized container
- **THEN** report actual bytes, files, lines, symbols, imports, calls, candidates, elapsed times and peaks for
  the binary, each reader process tree, snapshot child, applicable static checks and container
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree
  below 384 MiB and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves component work

- **WHEN** scaled copies use matching component names, aliases, routes and workspace imports
- **THEN** every project keeps complete components, valid script and template boundaries and its own bindings
- **AND** check representative symbols, template calls, original lines, candidates and eligible package uses
  against the unscaled tree
- **AND** lost files, cross-project matches, unexpected line fallbacks and partial reads cannot pass

#### Scenario: Only one slot or kind misses

- **WHEN** one repeat exceeds a limit or loses a required measurement while the median meets the limit
- **THEN** save the individual observations, identify the limiting or unmeasured process and require complete
  measurements at the original size before claiming headroom
