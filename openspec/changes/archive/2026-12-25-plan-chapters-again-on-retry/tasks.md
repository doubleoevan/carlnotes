# Tasks

## 1. Plan the chapter again on a retry

- [x] 1.1 Return the expected plan from `resolveSavedVideoScenePlan` if the saved plan does not match it, and drop the
  `isRetry` parameter that only the error used
- [x] 1.2 Test a retry after a Scan deleted the chapter's Finding: the new plan is used and saved, and the two
  attempts together make one vision request
- [x] 1.3 Test a retry whose pictures changed during another render's planning reservation: it waits for the
  reservation, then plans the chapter again
- [x] 1.4 Say in `packages/pipeline/AGENTS.md` and `apps/docs/film-rendering.md` what a retry does about a missing
  picture

## 2. Check it with the real renderer

- [x] 2.1 Render a chapter with FFmpeg, remove its Finding and render the retry: the chapter keeps its length and shows
  only the podcast card and the film's own image
