# Spec Delta

## MODIFIED Requirements

### Requirement: Thin loaders write prompts by stripping frontmatter and interpolating variables

Each prompt SHALL be served registry-first: the builder fetches the prompt's `production` version from Langfuse by name (in-memory cache, bounded fetch timeout) and SHALL fall back to the bundled markdown file when keys are absent, the fetch fails, or the fetch times out — a Scan can never fail or hang on the registry. The builder then writes the model-ready prompt from whichever text arrived: it strips the frontmatter block and every template comment (`<!-- … -->`), and replaces each `{{variable}}` with its runtime value, returning the text along with the registry prompt object when one served. Langfuse's own `compile` SHALL never be called — `writePrompt` is the sole interpolator. A full assessment SHALL include the explanation instructions. A shared link safety check SHALL use its own template. The builder SHALL fall back to the bundled full assessment when the registry still serves the older tier markers.


#### Scenario: A written prompt contains values, not placeholders or frontmatter

- **WHEN** a builder writes its prompt with runtime values
- **THEN** the returned text contains the interpolated values and contains neither `{{` placeholders, frontmatter, nor template comments

#### Scenario: Untrusted values are delimited and trusted ones are not

- **WHEN** a builder writes a prompt carrying both a fetched-content value and the scan date
- **THEN** the content renders inside per-call nonce delimiters and the date renders bare, having been passed through the explicit trusted map

#### Scenario: A link check omits Finding instructions

- **WHEN** the builder writes a link safety check
- **THEN** it includes the safety instructions without asking for a reader explanation

#### Scenario: The premium-tier span is gated by tier

- **WHEN** a rollback restores the previous release and its paired prompt version
- **THEN** the old first pass omits the marked span and the old full pass includes it
- **AND** the current release never interpolates that historical template

#### Scenario: An older registry template carries tier markers

- **WHEN** the registry still serves the previous tiered Resource prompt
- **THEN** the builder selects the bundled full assessment and records no link to the obsolete version

#### Scenario: Registry failure serves the bundled prompt

- **WHEN** Langfuse keys are absent, or the registry fetch fails or times out
- **THEN** the builder writes the prompt from the bundled markdown, byte-identical to a registry-less build, and the pipeline proceeds

#### Scenario: Every prompt builder writes non-empty

- **WHEN** the scan smoke test runs each prompt builder with sample inputs
- **THEN** each returns a non-empty prompt, proving the template loaded and interpolated

#### Scenario: A single pass writes a complete note

- **WHEN** the only assessment is a full review
- **THEN** its prompt includes the safety judgment, the same relevance standard and the complete explanation request exactly once, whether served from the registry or the bundled template
