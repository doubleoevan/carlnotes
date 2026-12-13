# Proposal

## Why

The home's Your topics section showed every topic while either Topics or Inspections was kept in the Filters menu,
because the server pages it. A user who turns Topics off still saw their topics that run Scans there, while the Topics
page now filters the same list.

## What Changes

- The home's Your topics page read takes an optional `topicKind`, and the api filters the page and its count by it.
- With one topic kind kept, the home reads Your topics' first page of that kind apart from the home read, and every
  later page of that kind. Until the first page lands, the home's first page shows with the cards of the other kind
  left out.
- The section hides while the kept kind has none of the user's topics, and still hides while both kinds are left out.
- No new ui. The mobile app sends no kind and reads every topic.

## Impact

- `packages/contracts/routeShapes.ts` has `yourTopicsQuery`, which the route contract and the api validate with.
- `apps/api/home/homeRoute.ts` filters Your topics by the kind, with a test.
- `packages/client/homeClient.ts` and `packages/core/lib/homeFaces.ts` send the kind.
- `apps/web/src/pages/HomePage.tsx` reads the kept kind from the search bar store.
