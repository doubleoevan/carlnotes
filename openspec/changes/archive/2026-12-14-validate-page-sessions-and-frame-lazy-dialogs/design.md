# Design

## Context

`pageRenderRateLimiter` in `rateLimit.ts` and the visitor render limit in `uiServer.ts` both used
`getSessionCookie(request)`, which only checks that a cookie with a session cookie's name is present. The page routes run
no session middleware, so nothing on them read the session. `lazyDialog` in `apps/web/src/lib/` returned `null` while a
dialog's code loaded and a bare button row if the load failed.

## Decisions

### One session check, through the api's own session lookup

`isSignedInRequest(request)` in `apps/api/signedInRequest.ts` returns false at once without a session cookie. With
one it calls `auth.api.getSession` with `disableRefresh`, the lookup the api's session middleware uses, which reads Redis
first and Postgres on a miss and returns nothing for an expired or forged token. `memoizeInRequest` keeps one lookup
per request, so the page limiter and the render limit share it. The lookup has one second. A failure or a timeout is
reported in the `page-render` stage by its error's name alone, because a failed query's message holds the token, and
counts as a visitor, so a page still renders while the session store fails.

The topic widget renders as a visitor whatever the request brings, so its route mounts `topicWidgetRateLimiter`, the
same count without the session skip. A valid session there would otherwise buy unlimited visitor renders.

Rejected: verifying the cookie's signature alone. It would catch a forged cookie but not an expired or revoked one.

### The page limiter leaves `rateLimit.ts`

`rateLimit.ts` is a leaf that `usernames.ts` imports, and `auth.ts` imports `usernames.ts`. Importing the session check
there made a cycle that Biome rejects, and a static import would reach `toolCallerRateLimiter` before it exists. The page
limiter moves to `pageRenderRateLimit.ts`, which imports `rateLimit.ts`'s window, key, and store, and nothing imports it
but `index.ts`.

### The edge bypass stays

The Cloudflare rule still bypasses the cache on any session cookie, so a signed-in page is never served from a visitor's
copy. The origin limits are now the guard against a cookie that names no session, which the deployment guide records.

### The dialog frame is a `lazyDialog` option

`lazyDialog(load, { Frame })` renders `Frame` with `isFailed`, `onClose`, and `onRetry` until the dialog loads.
`LazyDialogFrame`, the default, builds the open Nightshift `Dialog` with `CoffeeLoading` while loading, and with
`DialogTitle`, `DialogDescription`, and a `DialogFooter` of Cancel and Try again if the load failed. The share options
load inside a popover or dialog that is already open, so `ShareTopic` passes `InlineLazyDialogFrame`, which keeps the
in-place button row. Once the code loads, the frame closes first and the dialog opens a tick later. Radix gives focus back to
the opener a tick after a dialog unmounts, and the dialog primitive returns focus on close to the element that had it
when it opened, so a dialog opened in the same render would hold an element of the closed frame. The frame's stories show both states. The unit tests pass a frame of their own, because Radix's
portal renders nothing under the test harness's late document.

## Risks

- A signed-in page request now reads its session once. It is a Redis read in the common case.
- A failed session read makes a signed-in user a visitor for that request, limited to 120 page renders a minute.
- A signed but signed-out cookie still costs a Redis miss and an indexed Postgres read per page request before the
  limit counts it, as every `/api` request already does. The one-second limit bounds the wait.
