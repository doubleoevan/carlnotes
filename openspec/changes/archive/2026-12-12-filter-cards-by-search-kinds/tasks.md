# Tasks

## 1. Kinds the pages can read

- [x] 1.1 Move the search bar's own kinds from `SearchBar` state into `apps/web/src/stores/searchBarStore.ts`, with
  listeners of their own so a keystroke never re-renders a page, and verify the search page still reads its url kinds
- [x] 1.2 Add `toShownCardSections` and `toShownTopicCards` to `packages/core/lib/searchResultKindCards.ts` with unit
  tests

## 2. Card sections

- [x] 2.1 Add `isHidden` to the shared cards section, which hides a section and keeps it mounted so its page and its
  read-ahead pages stay
- [x] 2.2 Filter the home page's card sections by the kinds, hide Your topics only while both topic kinds are left out,
  and give image priority to the first section that shows a card
- [x] 2.3 Add an optional kinds prop to the shared `ProfileSections` and `TeamSections` that defaults to every kind, and
  pass the store's kinds from the web wrappers
- [x] 2.4 Verify in the browser that turning Topics, Inspections, Podcasts, and Posts off and on hides and restores the
  matching sections on the home page, a profile page, and a team page, and that a section keeps its page
