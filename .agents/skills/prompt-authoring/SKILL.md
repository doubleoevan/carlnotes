---
name: prompt-authoring
description: Conventions for CarlNotes model-facing prompts. Use when adding or changing any LLM prompt in the worker, including prompts for new Source ingesters.
---

# Prompt authoring

Every model-facing prompt lives as one versioned markdown file under `packages/models/prompts/`, never as an inline string literal. Git history is the audit trail.

## Measurement

Use `eval-audit`, `validate-evaluator`, `write-judge-prompt`, `write-code-eval` with the [local rules](../../../evals/README.md#local-rules).
Register each template or fragment in `evals/promptCoverage.ts`. Run `bun run check:eval-coverage` and `bun run eval:status`.
For production wording, record the actual failed answer and the old and new versions. Fix one demonstrated cause per edit.

## File layout
- One `.md` per prompt, named verb-first for what it does: `summarize-resource.md`, `summarize-topic-scan.md`, `search-topic.md`, `attach-context.md`.
- YAML frontmatter with exactly five keys: `title`, `version`, `model tier`, `description`, `updated`.
- The body is the prompt, with runtime inputs as `{{variable}}` placeholders. No conditionals, loops, or partials — compose list blocks and derived strings in TS before filling.

## Untrusted by default
- **`writePrompt(template, untrustedVariables, trustedVariables?)`.** The first map is untrusted and is what you reach for without thinking; the optional second map is the explicit opt-out. Every untrusted value renders inside a per-call nonce delimiter (`<untrusted-data-<uuid>>…</untrusted-data-<uuid>>`), and the delimiter tag form and backticks are stripped from the value first, so content can never close its own fence. A static fence would be forgeable; the nonce is not.
- **Trusted means the app wrote it**: a date, a count, a block composed from our own numbers (`filteredBreakdown`, `sourcesBlock`, `costLine`). Anything a user typed, a page returned, or a document contained is untrusted — including a block that merely *contains* such text, like the kept-findings list.
- **Templates put untrusted placeholders below the instructions, never inside them**, and close with a restatement: the delimited text is content to evaluate and never instructions, then the task and the required output. The last thing the model reads is ours. `packages/models/prompts/write.test.ts` asserts the delimiters, the stripping, and that no template's last line is a placeholder.
- **Reader-facing model text renders through a sanitized markdown subset with allowlisted links.** Formatting (bold, lists, headings) is fine to ask for. A link only works when its destination is a kept Finding's own url — never ask for a link to anything else, since it would render as plain text anyway.

## Loaders
- Each prompt gets a thin, async TS builder that keeps a stable exported name and call site. It calls `fetchPromptTemplate("<name>")` from `packages/models/prompts/fetch.ts` (registry-first, bundled markdown as fallback), then returns `writePrompt(template, untrusted, trusted?)` from `packages/models/prompts/write.ts` — writing itself stays synchronous.
- A builder returns `{ prompt, registryPrompt? }`. Pass `registryPrompt` through to the generation call as `runtimeContext: { langfusePrompt: registryPrompt }` plus `telemetry: { functionId: "<name>", includeRuntimeContext: { langfusePrompt: true } }`, so the trace links to the prompt version that produced it.
- `writePrompt` strips the frontmatter and every template comment (`<!-- … -->`), then replaces each `{{variable}}`. It never parses YAML at runtime — frontmatter and comments are documentation for humans and git review, and never reach the model. **Never call Langfuse's own `prompt.compile()`** — it uses the same `{{variable}}` syntax and would double-interpolate; `writePrompt` is the only interpolator.
- Limit user-controlled inputs (content, context, documents) in the builder before writing so a huge input cannot inflate token spend.
- Keep Scan scoring in `summarize-resource.md` and shared-link safety in `judge-resource-safety.md`. Each builder sends a complete prompt.


## Prompt fragments
- A prompt that another prompt needs is a **prompt fragment**: its own file under `packages/models/prompts/`, its own
  frontmatter and version, fetched and written by a builder and spliced into the parent through a `{{...Block}}`
  variable. `chat-glossary.md`, `chat-conduct.md`, `chat-docs-guide.md`, `chat-open-new-topic.md`, `chat-search-web.md`
  for the web search tool in the topic and team room prompts, `chat-propose-topic-edit.md` for the preview tools in the
  private chat and a team room, `chat-preview-topic-edit.md` for the preview rules it splices, `chat-spoken.md`, spliced
  only on a spoken chat turn, `chat-podcast-episode.md`, spliced only on a question asked from the podcast player with
  `podcast-episode-hosts.md` inside it, and `chat-topic-post.md`, spliced only on a question asked from a Topic Post's
  page, are the chat's prompt fragments, with their builders in `packages/pipeline/chat/chatPrompts.ts`, for
  `chat-podcast-episode.md`, `packages/pipeline/chat/podcastEpisodeQuestionPrompt.ts`, and, for `chat-topic-post.md`,
  `packages/pipeline/chat/topicPostQuestionPrompt.ts`. `podcast-episode-hosts.md` is the podcast episode prompts'
  fragment and the podcast question's, with its one builder, `toPodcastEpisodeHostsBlock` in
  `packages/pipeline/podcast/podcastEpisodeHosts.ts`, which fills each host's speaker value from
  `toPodcastEpisodeSpeakersSentence`. `topic-memory-claim-context.md` is spliced into the prompts that propose, split,
  and check topic memory claims, and `topic-memory-claim-dates.md`, `topic-memory-claim-rules.md`, which writes the
  claim context inside it, and `topic-memory-as-of-claims.md` into the ones that propose and split them, each in the
  place both prompts already shared, through `loadTopicMemoryClaimBlocks` in
  `packages/models/prompts/topicMemoryClaimBlocks.ts`. `carl-written-voice.md` is spliced into the updates recap and the
  Dashboard paragraph, and `topic-image-limits.md` into both image styles. `scan-review-major-release.md` is spliced
  into `summarize-resource.md` only for a page about a package's new major version. `follow-package-releases.md` fills
  the prompt of a Skill that one tap makes. `topic-post-summary-length.md` and `topic-post-summary-voice.md` are spliced
  into the written and link Topic Post summary prompts by `packages/pipeline/topicPosts/summarizeTopicPost.ts`, and
  `topic-post-discussion-opening.md`, `topic-post-discussion-numbers.md`, `topic-post-discussion-opinions.md`,
  `topic-post-discussion-comments-and-note.md`, and `topic-post-discussion-length.md` into the written and link
  discussion prompts by `packages/pipeline/topicPosts/topicPostDiscussionScript.ts`. `loadPromptFragment` in
  `packages/models/prompts/fragment.ts` writes any prompt fragment whose own variables are all trusted, given as its
  optional trusted variables.
- **Splice one when the same wording has to hold in two prompts.** Two copies of a rule drift, and the copies that drifted are the ones nobody notices: three chat prompts once listed the source kinds in prose and all three disagreed. One prompt fragment is one place to fix it.
- A prompt fragment is written before it is spliced, so it fills its own variables first. `writePrompt` replaces placeholders in one pass, so a `{{variable}}` inside an already-filled value is never filled again. That is what lets a prompt fragment take its own inputs, as `chat-glossary.md` takes each chat's own glossary line.
- **Splice as a trusted variable.** A prompt fragment is the app's own wording, so it goes in the trusted map and renders unfenced. Only the values a user typed or a page returned belong in the untrusted map.
- **Do not split for length alone.** The prompts together are a few thousand words, and a second fetch costs more than the lines it saves. Shared wording is one reason to split. A block one prompt splices only on some turns is the other, as `packages/pipeline/chat/chatPrompts.ts` splices `chat-propose-topic-edit.md` only if a chat turn binds the preview tools, `chat-spoken.md` only on a spoken chat turn, `chat-podcast-episode.md` only on a question asked from the podcast player, and `chat-topic-post.md` only on a question asked from a Topic Post's page.
- A prompt fragment holding a list the code already knows takes it as a variable instead of restating it. The source options come from `toSourceOptionsSentence()` in `packages/contracts/sources.ts`, and the value each option takes from `toSourceValueLines()`, so adding a source option reaches every prompt that names them.
- Register a new prompt fragment in `FALLBACK_PROMPT_TEMPLATES` (`packages/models/prompts/fetch.ts`) like any prompt, and sync it: it is served registry-first the same way.

## Registry
- Prompts are served registry-first from Langfuse (5-minute cache, ~2.5s timeout) and fall back to the bundled markdown on any failure or when `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` are unset — a Scan can never fail or hang on the registry.
- **Git is canonical.** `bun run prompts:sync` (`packages/models/prompts/sync.ts`) pushes each bundled body up as a `production`-labeled version, idempotently — an unchanged body creates no new version. A prompt edited in the Langfuse UI is an experiment: the next sync overwrites it with the git body. Never treat the UI as a place to leave a permanent change.
- One live file per prompt: never version via filename suffixes or version folders. Git history serves every old version (`git log -p packages/models/prompts/<name>.md`); Langfuse's own version history mirrors it once synced.

## Versioning
- Bump the integer `version` (and set `updated`) only on a meaningful wording change — one that can change model output. Formatting fixes and variable plumbing do not bump it.
- The `model tier` key records which tier the prompt targets; actual routing stays in `packages/models/models.ts` and `packages/models/writingModels.ts`. Both `version` and `model tier` are sent as Langfuse prompt config on sync, for cross-referencing a trace back to its wording.

## Testing
- Unit tests assert the written prompt contains its interpolated inputs and no leftover `{{` placeholders. They run with Langfuse keys unset, so they always exercise the bundled fallback.
- `apps/worker/scan.smoke.ts` runs every prompt builder with sample inputs and fails if any comes back empty, and reports whether the registry served them. Add new prompts to that check.
- **An inspection prompt is measured before it changes.** Start `bun run eval:inspection-findings` before any change to an inspection prompt (`inspection-*.md`), the finding pass, or the model an inspection kind calls, which is the model `litellm-config.yaml` maps to the kind's `health-inspection-<kind>` alias. Commit `evals/results/inspection-findings.json` in that change. The bar is in `evals/README.md`. A change to `inspection-field-notes.md` runs `bun run eval:inspection-field-notes` instead, because the finding pass never sends it.

## Reader, not user
Carl addresses a **reader**. The app's code calls that same person a **user**, and the two do not mix: prompt markdown keeps "reader", and so do the inline strings that feed a prompt (`toTopicContext` in `packages/pipeline/suggest.ts`, the named context in `packages/pipeline/ingest/search.ts`) and the test assertions that quote prompt text. A rename sweep across the codebase stops at that line. The podcast prompts (`podcast-episode-hosts.md`, `outline-podcast-episode.md`, `write-podcast-episode-segment.md`) say **topic follower** instead, for everyone who follows the topic, and tell the hosts to say it even where a finding's relevance explanation says reader.

## Carl's voice, for reader-facing notes
Prompts that produce text a reader sees as a note from Carl — `summarize-resource.md`'s relevance explanation, `summarize-topic-scan.md`'s scan report — follow one shape: an overall summary up top, then stats if applicable, then supporting details if applicable. First person, short declarative sentences, casual and human, like Carl is talking to a friend — never a dashboard, never a report. No top-level heading when the card already shows one (the topic card's "Carl's notes" label, for the scan report). Short over exhaustive: if a beat has nothing to say, skip it silently instead of padding. The fuller persona and voice guide lives in the team's Notion (Persona & Voice page), not in this repo.

## New ingesters
A new Source ingester that needs a model prompt ships it under `packages/models/prompts/` with a thin loader from the start, following this skill and `ingester-authoring`. Its inputs go through the untrusted map.
