# Proposal

## Why

The embedding model returns a slightly different vector for the same text on each call, so a page near the relevance
threshold can pass the gate in one Scan and fail it in the next. The review now lets a page through that an earlier Scan
scored against the same Topic context, but the spec still says that every page below the threshold is dropped. One gap
is left: a Scan deletes the filtered rows of all the pages it means to score, even if it reaches its page or spend limit
first. The next Scan then measures such a page like a new one and can drop it by chance.

## What Changes

- The review deletes a page's filtered row as the page's paid work starts, so a page that the Scan defers keeps its row.
- The spec names the Resources that pass the relevance gate whatever they measure, the page with a filtered row for the
  same Topic context among them.
- The spec says which Resources rank ahead of the similarity order. The code already ranks them this way.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `curation`: the relevance gate requirement names the Resources that pass it whatever they measure, the ranking
  requirement names the Resources that rank first, and the filtered row requirement says that a deferred page keeps its
  row.

## Impact

`fetchAndScoreResource` in `packages/pipeline/review/score.ts` deletes one page's filtered row before the page is
fetched, in place of the one delete for every page in `packages/pipeline/review/index.ts`. Each scored page costs one
more small database query. No route, table, stored value or copy changes.
