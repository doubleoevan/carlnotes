# Design

## Context

Each read in this change was measured before and after with the connection pool stubbed or on a throwaway Postgres.
The 0.1.0 mobile app's routes are frozen, so every response keeps the fields its snapshot in `contracts/0.1.0.json`
reads, and a query flag the app sends stays accepted.

## Goals / Non-Goals

**Goals:**

- Bound every read in the proposal by the page a reader sees, or by a fixed limit that logs when it is reached.
- Keep every response the 0.1.0 app reads readable.
- Move the account close's slow work out of the request, with no deletion lost on a failure.

**Non-Goals:**

- Limiting a team's members in the room list. The tooltip shows every visible member, and the list now holds each
  member once.
- Paging the `emailed` and `lastEmail` follower sorts below a whole-topic email read. Those sorts read every send by
  design.

## Decisions

- **Keyset over offset where nothing sorts.** Note comments, MCP notes, and the role picker page by a `(time, id)` or
  `id` cursor, so a page costs the same at any depth. The follower table keeps offset paging because it sorts by nine
  columns and jumps to any page, which a per-page cursor cannot serve. Its totals come from one aggregate, read with
  the default order's first page.
- **A team chat limit that warns.** The turn reads 100 topics and 1,000 Sources, owned topics first, and logs one
  warning without content when a read finds more rows than its limit. A hard error would break a large team's chat.
  Silent truncation would hide the limit.
- **Feed caching by size.** A feed's cost is its XML, not its row count, so the cache limit is 256 KiB of XML.
- **Read ahead on intent.** A page button reads its page on pointer enter, focus, or touch. Mounting no longer reads
  every linked page, which saved up to 12 reads per home load.
- **A durable account close.** The request does what must hold at once (the mark, the sign-out, the credential
  deletes, billing, and the Apple and RevenueCat calls) and starts `closeAccountWorkflow` with the id
  `account-close-<userId>`, so a second close joins the first. The start runs under the account's job lease, and a
  start of an account already closing runs every step again, because each cancels nothing twice. The workflow deletes owned topics four at a time as
  heartbeating activities with three attempts, keeps the cache tags across attempts in the heartbeat, then purges
  100 tags at a time, rebuilds the Dashboards once, and deletes the row. A failure is reported and clears the mark.
- **The screen sweep's fairness.** `screen_started_at` records each start, and the sweep orders by it, nulls first. A
  transport failure stops the loop and records nothing after it, so those Sources come first next time.
- **Every page read pages.** An unpaged read was the unbounded one, so the topic, team, and profile reads hold one page
  of each long list whatever the request asks, in the fields the snapshot already reads. Each page reads its rows with
  `count(*) over ()` and a featured count over the whole list, so the page, its total, and the rank dialogs' counts
  come from one query.
- **Sorting within the page.** A topic table past one server page sorts the page on screen and drops its footer
  totals. A server sort for each column is the upgrade if a list often passes 50 rows.
- **One admin gate.** `toAllowedUserId(context, capability)` returns the user id or the 401 or 403 response. Routes
  whose rejection differs (a 404, or a self read) keep their own check.

## Risks / Trade-offs

- A closing account's email stays taken until the workflow deletes the row, seconds to minutes after the 202. A
  signup with that address in between is rejected.
- The sent invites sort runs in SQL with `lower(value collate "und-x-icu")`. Values equal at the base level that
  differ by an accent or a ligature now order by that difference before sent time. ICU on Neon is assumed, and the
  read was checked on Postgres 16 with ICU 72.
- The follower table's `emailed` and `lastEmail` sorts still read every send of the topic.
- A table past 50 rows sorts only the page on screen, and the edit team dialog lists a team's first 50 topics. Its
  saves send the changed topics alone, so no topic past the first 50 is dropped.
- A browser without JavaScript sees the page read's 50 table rows, the later ones rendered hidden for it.
