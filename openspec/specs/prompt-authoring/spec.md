# prompt-authoring Specification

## Purpose
TBD - created by archiving change add-versioned-prompts-scan-report. Update Purpose after archive.

## Requirements

### Requirement: Model-facing prompts live as versioned markdown files

Every model-facing prompt in the worker SHALL live as one markdown file under `packages/models/prompts/` with YAML frontmatter carrying exactly `title`, `version`, `model tier`, `description`, and `updated`, followed by a `{{variable}}`-templated body. Git history is the audit trail; the `version` integer SHALL be bumped (with `updated`) only on meaningful wording changes, not formatting or variable plumbing. The initial set is `summarize-resource.md`, `summarize-topic-scan.md`, `search-topic.md`, and `attach-context.md`.

A template SHALL place every untrusted placeholder after its instructions, never inside the instruction region, and SHALL restate the task after its last untrusted block — the delimited text is content to evaluate, never instructions, then the task and the required output. A template SHALL NOT ask for output that a plain-text surface cannot render, such as markdown links.

#### Scenario: A prompt file carries frontmatter and a templated body

- **WHEN** a prompt file under `packages/models/prompts/` is read
- **THEN** it has the five frontmatter keys and a body whose runtime inputs appear as `{{variable}}` placeholders

#### Scenario: A meaningful wording change bumps the version

- **WHEN** a prompt's wording changes in a way that can change model output
- **THEN** the frontmatter `version` is incremented and `updated` is set, while formatting-only edits leave both untouched

#### Scenario: Instructions come first and are restated last

- **WHEN** a template interpolates untrusted content
- **THEN** the placeholder appears below the instructions and app-authored restatement text follows it as the body's last content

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

### Requirement: New prompts follow the versioned-prompt pattern from the start

A new model-facing prompt — including one introduced by a new Source ingester — SHALL ship as a versioned markdown file under `packages/models/prompts/` with a thin loader, never as an inline string literal, and SHALL pass every untrusted input through the loader's untrusted map with the task restated after it. The convention SHALL be documented as the `prompt-authoring` skill (canonical at `.agents/skills/`, symlinked from `.claude/skills/`, listed in `AGENTS.md`).

#### Scenario: A new ingester ships its prompt versioned

- **WHEN** a new Source ingester needs a model prompt
- **THEN** the prompt lands as a `packages/models/prompts/*.md` file with frontmatter and a thin loader, following the documented skill

#### Scenario: A new prompt's untrusted inputs are delimited by default

- **WHEN** a new prompt interpolates any source-derived or user-derived text
- **THEN** that value goes through the untrusted map, so it is nonce-delimited without the author doing anything extra

### Requirement: Prompts sync up to the registry and git stays canonical

A sync script SHALL push each bundled prompt's body (frontmatter stripped, premium markers kept) to Langfuse as a `production`-labeled version, carrying the frontmatter `version` and model tier in the prompt config. The sync SHALL be idempotent: a byte-identical body SHALL create no new version, and a prompt missing from the registry SHALL be created. Git is the source of truth: registry UI edits are experiments that the next sync overwrites. The sync SHALL fail loudly when Langfuse keys are missing.

#### Scenario: First sync creates the prompts

- **WHEN** the sync runs against an empty Langfuse project
- **THEN** every bundled prompt appears in the registry with the `production` label

#### Scenario: An unchanged re-run creates no versions

- **WHEN** the sync runs again with no wording changes
- **THEN** no new prompt versions are created

#### Scenario: A registry UI edit is overwritten by the next sync

- **WHEN** a prompt was edited in the Langfuse UI and the sync runs with the git body differing
- **THEN** the sync creates a new `production` version from the git body, superseding the UI edit

### Requirement: Every prompt declares its measurements

Every bundled prompt and fragment SHALL have a declaration naming its covering evals or giving a specific reason for having none. Preflight SHALL check the declarations and suite names offline without loading secrets, invoking writers, reading a database or changing prompt text. The prompt-authoring guide SHALL direct contributors to the eval skills and the project's rules.

#### Scenario: A new fragment lacks an entry

- **WHEN** a contributor adds a prompt or fragment without a declaration, gives a blank reason, or names a nonexistent suite
- **THEN** preflight fails with the file name and the correction needed

#### Scenario: A shared fragment has multiple readers

- **WHEN** the fragment changes
- **THEN** its declaration identifies each affected suite, including indirect readers, and keeps the five frontmatter keys and rendered prompt unchanged by the declaration

#### Scenario: Coverage has gone stale

- **WHEN** a declaration names a removed file or an eval no longer backed by a runnable command
- **THEN** the offline check identifies it and fails

#### Scenario: The prompt has a documented gap

- **WHEN** a prompt has a justified exclusion
- **THEN** preflight accepts the declaration and measurement reports show the gap without claiming a pass

### Requirement: Dashboard and attachment notes stay within their evidence

Dashboard notes SHALL distinguish a missing ranking from a measured zero. An unranked chart SHALL be described as quiet without deriving a read count from visitors. Attachment notes SHALL retain stated identifiers, exceptions and gaps without counting records, calculating unstated totals or describing cut-off entries.

#### Scenario: No ranked item

- **WHEN** there are no public rankings for the selected period
- **THEN** the facts say so and the fallback names the quiet category without claiming zero traffic

#### Scenario: A long register

- **WHEN** a record fits intact by moving a summary boundary to a nearby line break
- **THEN** the writer reads the record together and the extracted text and limits are preserved
