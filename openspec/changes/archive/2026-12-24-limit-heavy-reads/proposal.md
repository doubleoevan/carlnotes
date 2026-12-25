# Proposal

## Why

Some reads and writes in CarlNotes grow with the data instead of with the page a person looks at. An admin table loads
every user. A room list loads every member of every team. A sweep reads every scheduled repository every fifteen
minutes. An estimate of an Inspection parses a repository inside the api process that serves every page.

An inspection of this repository listed 79 of these places. A check of each one against the code found 58 that hold and
21 that main had already fixed. This change fixes the 58 and keeps what people see the same.

## What Changes

- **Tables read one page.** The Activity and Admin tables, the open reports, an Inspection week, and the rank dialogs
  read a page of 50 or 100 rows, sorted by the database. A table with more rows than one page asks the api for the next
  page and for each other order.
- **Lists that people scroll have a first page.** The room list holds every team's own room, the 50 newest topic rooms,
  and any older room with an unseen mention. It names 50 members of a team and counts the rest.
- **The api parses no repository.** The inspections worker estimates every read that a person asks for. Small selections
  have a queue of their own, so an estimate never waits for a finding pass.
- **The web and mobile apps poll slow work.** An estimate and a link's page screen return a pending response after a few
  seconds, and the app asks again. An app version that does not poll still waits.
- **A confirmed estimate is not read twice.** The start of an Inspection uses the estimate that the person just
  confirmed.
- **The sweep reads only what is due.** Each Inspection Repository stores its next check. The sweep checks 50 a run,
  four at a time, and reads budgets and cutoffs once a page of owners.
- **Emails go out in batches and after responses.** Notifications emails go out 100 a call. A report's email goes out
  after the response, and a deploy waits for the work that a response left running.
- **Caches hold less and clear in one step.** A clear by Topic gives the Topic a new page version instead of deleting
  each page's copy. A podcast feed is stored compressed. A purge sends at most 30 tags a request, which is Cloudflare's
  limit.
- **The sitemap is an index.** Each kind of page has sitemaps of 5,000 pages, each cached on its own.
- **The sweep deletes expired sessions.** It deletes 1,000 a run.

One migration adds a nullable column and its indexes. No released api contract breaks: each new field and input is
optional. The unused routes `GET /api/admin/console/users` and `GET /api/admin/console/teams` are removed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `repository-inspections`: estimates run on the inspections worker, a confirmed estimate is reused, each repository
  stores its next check, and a stop returns once it is stored.
- `deploy-mechanics`: the inspections queue group hosts the `inspection-previews` queue.
- `domain-schema`: an Inspection Repository keeps `next_inspection_check_at`.
- `scheduled-scans`, `monthly-budget-cutoffs`, `source-screening`: the sweep's batched budget and cutoff reads and its
  limits.
- `request-capacity`: clients poll slow work.
- `activity-page`, `admin-console`, `content-reporting`, `public-profiles`, `profile-featuring`, `mcp-server`: tables
  and lists read by page, and a report's email sent after the response.
- `team-chat`: the first page of rooms, members, and shared files.
- `topic-post-links`, `invite-links`: the polled page screen and the limit on invited addresses.
- `page-reads`, `edge-caching`, `podcast-feeds`, `static-serving`, `seo`: page versions, purge requests of 30 tags,
  compressed feeds, and the sitemap index.
- `account-closing`, `stored-object-deletion`: purge requests of 30 tags and the objects of a team that a close deletes.
- `notifications-email`: batches, retries, and one message at a time after a rejected batch.
- `user-auth`: the sweep deletes expired sessions.

## Impact

- **Database:** migration `0243_next_inspection_check` adds one nullable column and indexes. `apps/docs/deployment.md`
  has the statements to run before the push and the one to run after the rollout.
- **Worker:** the `inspections` queue group hosts one more queue. It needs no new service and no new setting.
- **Api contracts:** new optional fields and inputs in the room list, the Activity read, the admin console, and
  `read_activity`. The frozen contracts of released app versions still pass.
- **Admin totals:** the cost total rounds each kind of spend to cents before it adds them, so it can differ by a cent
  from before.
