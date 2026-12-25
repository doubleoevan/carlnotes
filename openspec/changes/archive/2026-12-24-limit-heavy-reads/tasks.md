# Tasks

## 1. Tables and lists read by page

- [x] 1.1 Page, sort, and count the Activity, Admin, open reports, and Inspection week tables in SQL. Verify each sort
      with rows that hold empty cells, and that two pages never share a row.
- [x] 1.2 Read later pages in the shared table hook on web and mobile, keep the last page while the next loads, and
      offer "Try again". Verify with the table stories.
- [x] 1.3 List the first page of rooms with every team's own room and every unseen mention, and load older rooms as the
      menu scrolls. Verify with `rooms.test.ts` and the room list smoke.
- [x] 1.4 Read the rank dialogs' choices by page. Verify that a move past the first page saves the same order.
- [x] 1.5 Take a `table` input in `read_activity`. Verify with `activityTool.test.ts`.

## 2. Inspections

- [x] 2.1 Estimate a person's read on the `inspection-previews` queue. Verify that the api reads no source file.
- [x] 2.2 Poll the estimate from web and mobile. Verify the pending, final, and no-header responses.
- [x] 2.3 Store a person's estimate for the start that confirms it. Verify that another person, commit, or selection
      gets its own.
- [x] 2.4 Store each repository's next check, and read only the due ones. Verify that a push during a check is kept.
- [x] 2.5 Return a stop once it is stored. Verify that a late failure is reported.

## 3. The sweep and emails

- [x] 3.1 Read a page of owners' budgets and cutoffs in one request each. Verify that a failed read is reported once and
      the page scans.
- [x] 3.2 Send notifications emails in batches. Verify the retry, the rejected message, and the deleted day.
- [x] 3.3 Send a report's email after the response, and limit the reminders of one sweep. Verify that a deploy waits for
      the work.
- [x] 3.4 Delete expired sessions. Verify that a current session stays.

## 4. Caches and public documents

- [x] 4.1 Give a cleared Topic a new page version. Verify that no old copy of its pages is served.
- [x] 4.2 Send at most 30 tags a purge request, and store feeds compressed. Verify both limits with a test on each side.
- [x] 4.3 Serve the sitemap index and its sitemaps. Verify the page count of each, the 404, and `robots.txt`.

## 5. Shared code, guides, and checks

- [x] 5.1 Share the grouped totals, the table orders, and the poll helper. Verify with `bun run check`.
- [x] 5.2 Update the module guides, the deployment guide, and telemetry coverage. Verify each path they name.
- [x] 5.3 Run the integration suites against a real Postgres. Verify that they end without a failure.

## Workflow follow-up

- Run `/ship` up to the manual review. The owner reviews, commits, pushes, and archives.
- The owner runs the index statements before the push and the one `UPDATE` after the rollout.
