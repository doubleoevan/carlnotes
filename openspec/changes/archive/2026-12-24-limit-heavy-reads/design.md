# Design

## Context

See `proposal.md` for why. The api and the web pages run in replicas that share one process between all requests. The
scan sweep is a job that starts every fifteen minutes, holds a lease, and has the memory of a small service. Postgres is
Neon behind a connection pooler, so each query in a loop costs a round trip.

Released versions of the mobile app read the same routes. Their contracts are frozen in `contracts/`.

## Goals / Non-Goals

**Goals:**

- Make the cost of a request follow the page it shows, and the cost of a sweep follow the work that is due.
- Keep every page, table, email, and tool result the same for the person who reads it.
- Keep released app versions working without an update.

**Non-Goals:**

- No new service, queue product, or cache product.
- No change to which Topics scan, which repositories an Inspection reads, or what a person pays.
- The admin Inspection weeks page gets no index of its own. Only an admin opens it, and the table is small.

## Decisions

### 1. Pages are numbered, with the total beside them

The tables show page numbers and a total today, so the api takes a page number, a sort column, and a direction, and
returns the rows with the count. A cursor would be cheaper for a deep page but could not show the same controls. Each
order ends with the row's id, so two pages never share a row. Empty cells sort last in both directions, as the tables
already did in the browser.

The first page comes with the page read, and the table keeps that page on screen while another loads. A row changed in
the table reloads the page it is on.

### 2. A person's estimate runs on the inspections worker, in slots of its own

An estimate reads up to 50 MB of source and parses it. In the api that work competes with every page. The worker already
estimates large selections, so it now estimates all of them. The `inspection-previews` queue has two slots a replica
that finding passes never take.

The size that picks the queue is the size the repository had at its last read. A poll therefore never lists the
repository's files. The sweep keeps reading small selections itself, one at a time, because it is a job and no page
waits for it.

### 3. Slow work is polled, and only by clients that ask to poll

A request that holds a connection for 90 seconds ties up a replica and fails behind a proxy timeout. The web and mobile
apps send `X-Pending-Wait: poll` and get a 202 after a few seconds. Their last request sends `final` and gets the
fallback. The header keeps released apps working: without it the request waits as before. The work's id comes from the
person and the input, so a second request joins the same work.

### 4. The sweep reads what is due from a stored time

`next_inspection_check_at` is null for a repository that no sweep has checked, and null counts as due. This makes the
migration safe before the code runs. A check stores the next time only if the stored time is still the one it read, so a
push during a check is not lost.

The alternative, computing the next time in SQL from the schedule, would repeat the schedule rules that
`packages/contracts` owns.

### 5. A Topic's page version replaces a list of pages to delete

A clear needed the id of every podcast episode and Topic Post of the Topic. The version is part of each copy's key, so
one write makes every old copy unreachable, and the copies end with their lifetime.

### 6. Emails that a response does not need go out after it

A report's email and other work that the response does not use run after the response. The api tracks that work and
waits for it when a deploy stops the replica. The sweep's reminder covers a report whose email fails.

Notifications emails use Resend's batch call under an idempotency key. A rejected batch is sent one message at a time,
so one bad address cannot stop 99 emails.

### 7. Shared queries, not copies

The admin console and the team pages read the same grouped totals from `apps/api/userAndTeamTotals.ts`. The sorted
tables share `apps/api/tableSorts.ts` on the api and `packages/core/hooks/useSortedTablePage.ts` in the apps.

## Risks / Trade-offs

- **A crash between a batch's stored day and its send loses up to 100 notifications emails for that day.** The day is
  stored first so that two sweeps never send twice. A sent marker for each batch would close the gap and is not worth a
  table today.
- **A page can repeat or skip a row if rows change between two page reads.** The tables had this with a reload before.
- **The estimate needs an inspection replica.** If none runs, a person gets the default quote of the Inspection's kind.

## Migration Plan

1. Run the `CREATE INDEX CONCURRENTLY` statements in `apps/docs/deployment.md` before the push.
2. Push. The release runs the migration, then deploys the services.
3. After the rollout, run the one `UPDATE` in the same guide, so checks that the old code changed during the rollout
   count as due.

A rollback needs no step. The old code does not read the column.
