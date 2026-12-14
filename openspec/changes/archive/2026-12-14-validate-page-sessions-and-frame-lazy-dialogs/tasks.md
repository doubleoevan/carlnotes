# Tasks

## 1. Page rate limit

- [x] 1.1 Add `isSignedInRequest` in `apps/api/signedInRequest.ts`, reading the session once per request through
  `auth.api.getSession` without a refresh
- [x] 1.2 Move the page render limiter to `apps/api/pageRenderRateLimit.ts` and skip only a valid session or an
  untrusted address
- [x] 1.3 Count and shed a render whose cookie names no valid session in `uiServer.ts`
- [x] 1.4 Test no cookie, a forged cookie, and an expired cookie against the visitor limit, a valid session's pass, and
  the render shed of a cookie that names no session
- [x] 1.5 Give the topic widget's route a page render limiter with no session skip
- [x] 1.6 Record in the deployment and runtime architecture docs that the origin limits guard the edge's cookie bypass

## 2. Lazy dialogs

- [x] 2.1 Add `LazyDialogFrame` and `InlineLazyDialogFrame` in `apps/web/src/components/common/LazyDialogFrame.tsx`
  over the Nightshift dialog, and render the frame from `lazyDialog`
- [x] 2.2 Keep the share options' load in place in `ShareTopic.tsx`
- [x] 2.3 Open the loaded dialog after the frame gives focus back, so closing it returns focus to the opener
- [x] 2.4 Test the loading and failed states, Cancel, and Try again, and add the frame's stories
