# Proposal

## Why

A Scan ends by deleting the Findings past its Topic's limit. A deleted Finding can no longer prove that its Source was
public, so its chapter's pictures lose their approval. If that chapter's film is rendering at that moment, the attempt
fails its publication check, as it should. Every retry then fails too, because it insists on each picture in the
chapter's saved plan, and the film is marked failed for good.

## What Changes

- A retry plans a chapter again from the pictures approved now if a picture in its saved plan is missing. It makes no
  second vision request.
- That chapter shows what a first attempt would show now: the pictures it still has, or the podcast card and the film's
  own image.
- The publication check stays as it is, and a removed picture is still never published.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-video-rendering`: the scene plan requirement says that a retry plans a chapter again if its approved pictures
  changed, in place of failing.

## Impact

`resolveSavedVideoScenePlan` in `packages/pipeline/topicVideo/videoScenePlan.ts` returns the expected plan where it
threw an error, and loses the `isRetry` parameter that only the error used. The render version and the stored plan
format stay the same, so no film is rendered again.
