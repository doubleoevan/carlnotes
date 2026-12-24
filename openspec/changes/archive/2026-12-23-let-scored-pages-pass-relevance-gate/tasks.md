# Tasks

## 1. Keep the filtered row of a deferred page

- [x] 1.1 Delete a page's filtered row in `fetchAndScoreResource` as its paid work starts, and drop the one delete for
  every page in `reviewScan`
- [x] 1.2 Test that a Scan with room for one page deletes that page's row first and leaves the deferred page's row
- [x] 1.3 Say in `packages/pipeline/AGENTS.md` when a row is deleted and that a deferred page keeps it

## 2. Say in the spec what the code does

- [x] 2.1 Name the Resources that pass the relevance gate whatever they measure, and the ones that rank first
- [x] 2.2 Test that the Topic's Findings and the url Sources' own pages rank ahead of closer new matches

## 3. Check it against the dev database

- [x] 3.1 Run a Scan with no room for a filtered page, then a Scan with room, and check that the page keeps its row,
  passes the gate and reaches the feed
- [x] 3.2 Run the review smoke
