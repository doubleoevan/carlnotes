# Proposal

## Why

Two reviews found two gaps.

The page render limit and the visitor render limit skip any request that brings a session cookie. They check that a
cookie is present, never that it names a session. A scraper that sends `better-auth.session_token=x` skips the limit of
120 page renders a minute per address and is never counted or shed by the render concurrency limit. The edge's cache
rule bypasses the cache on the same cookie, so every such request reaches the origin unbounded.

A dialog that loads on intent renders nothing while its code loads. If the load fails it renders a bare Cancel and Try
again row in the page, outside any dialog, with no title or line that says what failed.

## What Changes

- A request counts as signed in only if its session cookie names a valid session. `signedInRequest.ts` reads the
  session once per request through Better Auth's own session lookup, without refreshing it, and only if a session cookie
  is present.
- The page render limit moves to its own module, `pageRenderRateLimit.ts`, and skips only a valid session or an
  untrusted address. A missing, malformed, expired, or forged cookie gets the visitor limit.
- The visitor render limit in `uiServer.ts` counts and sheds a render whose cookie names no valid session like any
  visitor's.
- The edge's bypass on any session cookie stays. The deployment and runtime architecture docs say the origin limits are
  now the guard.
- A dialog that loads on intent shows the Nightshift dialog with the loading state while its code loads, and the dialog
  with "That didn't load", Cancel, and Try again if the load fails. `LazyDialogFrame` holds both states. The share
  options, which load inside a popover or dialog that is already open, keep their in-place state.

## Capabilities

### Modified Capabilities

- `request-capacity`: the page render limit and the visitor render limit skip only a valid session.
- `page-load`: a dialog that loads on intent shows its loading and failed states in the dialog frame.

## Impact

- `apps/api/signedInRequest.ts`, `pageRenderRateLimit.ts`, `rateLimit.ts`, `uiServer.ts`, `index.ts`, and their tests.
- `apps/web/src/lib/lazyDialog.tsx`, `apps/web/src/components/common/LazyDialogFrame.tsx` with its stories,
  `apps/web/src/components/share/ShareTopic.tsx`.
- A signed-in page request reads its session once, from Redis first. A request without a session cookie reads nothing.
- No migration, no contract change. The mobile app has no lazy dialog helper.
