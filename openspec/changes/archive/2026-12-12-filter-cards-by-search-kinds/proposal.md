# Proposal

## Why

The Filters menu's Search for group only narrows the search. On the home page, a profile, and a team page the same menu
sits over card sections of topics, films, podcasts, and posts, and turning a kind off there changes nothing a reader
can see.

## What Changes

- Off the search page, the kinds the Search for group keeps also pick the cards the home page, a profile page, and a
  team page show. The search page keeps reading its kinds from its url.
- Topic cards follow Topics and Inspections: an inspection Topic's card shows while Inspections is kept, and any other
  topic's card while Topics is kept.
- Film and podcast sections follow Podcasts, and Topic Post sections follow Posts. A section whose kind is left out
  hides.
- The home's Your topics section is paged on the server, so it shows whole while either Topics or Inspections is kept,
  and hides once both are left out.
- Findings, teams, and profiles have no cards on these pages. The tables, the news, and the notes are not filtered.
- The kinds stay set as the reader moves between pages, and a reload restores every kind.
- No new ui. The mobile app and the MCP views have no Search for group and keep showing every card.

## Impact

- `apps/web/src/stores/searchBarStore.ts` holds the bar's kinds, which `SearchBar` changes and the pages read.
- `packages/core/lib/searchResultKindCards.ts` holds which topic cards a list of kinds keeps.
- `packages/core/components/ProfileSections.tsx` and `TeamSections.tsx` take the kinds as an optional prop.
- `apps/web/src/pages/HomePage.tsx` and the web `ProfileSections` and `TeamSections` read the kinds from the store.
