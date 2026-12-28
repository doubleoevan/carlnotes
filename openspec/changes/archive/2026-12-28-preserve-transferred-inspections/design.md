# Design

## Context

GitHub keeps a repository’s numeric ID when it moves. The installation ID can change. Several inspection Topics can share one installation. The old cleanup treated the loss of App access as proof that the repository was no longer public.

## Goals / Non-Goals

Keep public results readable and protect private reports. Reuse the webhook signature check, delivery records, sweep, email template and shared controls. Leave production data and historical snapshots alone.

## Decisions

- When a signed removal arrives, stop using the App credentials and ignore pushes from that installation. Queue the public check in the same transaction. A previously public Topic keeps its visibility, results, snapshots, badge and saved schedule while the check is pending. Retry timeouts, rate limits and other temporary failures on the next sweep. A signed deletion or switch to private closes access at once. Never use the public reader for a repository stored as private.
- Look up the GitHub repository by ID. Compare the returned owner with the stored GitHub owner, ignoring case. A new owner means a transfer even if the removal arrived first. A rename under the same owner does not count as a transfer. A signed archive keeps the existing archive pause if the repository is public.
- Ignore repeated deliveries and events for an old installation. Discard a check if reconnect changed the grant generation while the read was in progress. Ignore a signed suspension older than the current grant, allowing a second for GitHub’s timestamp precision. A new delivery ID for the same installation without a reliable event time could be a fresh removal. Treat it as one and check public access. Neither a repository edit time nor an unsigned header can establish when access changed.
- After a move, save the new owner and name. Use the public reader and keep the saved schedule. For On push, use the plan’s regular schedule and tell the owner once per affected Topic how to reconnect. Show the move to the owner on a calendar schedule too. If the owner removed access without a transfer, stop all new runs until the owner reconnects in CarlNotes.
- Save the Topic’s visibility the first time a pause makes it private. Use the confirmed reason on the page and in the email. A public 404 alone cannot tell us whether GitHub made the repository private or deleted it. Leave private details out of the email. A private repository’s owner can find the Topic in their list and see its name, the reason and Connect GitHub. Keep reports, cached copies, badges and tools under the same access rules.
- Match a verified selection by CarlNotes owner and GitHub repository ID. Update the grant generation and reconnect transferred Topics. Clear only a pause caused by lost access. Keep previously private code protected. Check again can clear an unavailable pause on a public repository. Refresh public copies when visibility changes. A Security Topic never becomes public. If a previous setting is missing, keep the Topic private until the owner chooses a permitted setting.
- Remember whether a recovered public repository previously used the App so Connect GitHub can restore On push after Check again. Keep the owner’s schedule pause separate. Discard old push times and skip scheduled times and retries missed during the pause. Use the next scheduled time after recovery, including the existing time zone, moves and skips. Recovery itself starts no Inspection.
- Test on disposable PostgreSQL with Drizzle migrations and local substitutes for external services. Do not migrate shared databases or change existing production records.

## Risks / Trade-offs

A public result can stay visible while GitHub is unable to confirm access. A signed deletion or switch to private closes it immediately. Reconnecting cannot recreate deleted snapshots. The owner must review sharing on older Topics.
