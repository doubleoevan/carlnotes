# Proposal

## Why

Topic chat can miss an older fact when its Finding falls outside the eight closest results. Scan review gives every Resource the same background, so a high-ranked unrelated Topic Memory can displace the one that explains a change.

## What Changes

- Retrieve relevant, visible Topic Memories alongside Findings and recent Scan summaries for ordinary private Topic chat on Scan Topics.
- Offer read-only `searchTopicMemories` for deeper questions, with dated evidence, bounded pages and explicit history. Keep Topic edits separate.
- Select background independently for each Resource before the prompt cutoff. Reuse batch vectors and send the same selection to each scoring tier.
- Exclude private rating notes and annotations from these reads. Resolve corrections through accessible evidence. Preserve script behavior.
- Verify claim-specific citations, distinguish first and latest observations and stop affected delivery on revocation.
- Measure feedback effects, budget losses, multi-step costs and 100 to 10,000 row workloads.
- Compare production retrieval, writing and review against the same isolated examples with the existing eval safeguards.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-chat` covers automatic retrieval, search, citations, tool handling and Chat Turn limits.
- `topic-memories` covers authorized selection, private feedback boundaries and per-Resource Scan review.
- `eval-harness` covers paired retrieval, tool and scoring checks.

## Impact

The API binds access and accounts for spend. Drizzle reads existing Topic Memories and Findings. The pipeline ranks and formats them for versioned model prompts. Extend eval registrations, tests, guides and aggregate telemetry. Keep public contracts, storage, retention, other chat modes, MCP, discovery, Inspection analysis and Skill Topic publication unchanged.
