# Proposal for 68.108

**Publish partial Health Code Inspection reports**

## Why

Carl should give people every verified issue they can fix, even when part of a Health Code Inspection stops early. On December 16, three failed checkpoint uploads in about 287 writes left a $32.07 Performance inspection of CarlNotes with no report after 26 minutes.

## What Changes

- Publish what Carl verified across Performance, Code Quality, Tech Stack and Security. Retry transient errors, skip failed work and explain gaps in the existing coverage and Inspection log. A successful read can find zero issues. Every Inspection that spends model money produces a report. Only an Inspection with no spend and nothing to show can fail.
- Save the report before recording. A stopped Inspection or a lost workflow publishes recoverable work. A podcast failure, a day-long pause or a film failure affects only media. Send one email with the published episode, or send immediately when recording is skipped, paused, fails or reaches its deadline.
- Offer the files that fit the existing size limit, prioritizing manifests and rulebooks, then production source, then supporting files in deterministic groups. Estimate and reserve for that selection, list omissions and keep workspace choices optional on web, mobile and MCP.
- Save each reported issue privately in Postgres in the same transaction as its step’s charge. Publish from those records and return bounded references to private Postgres pages. Later stages require no R2 evidence. Publish partial with recorded spend by the reaper deadline even if settlement is unknown. Reuse finished steps exactly once across retries, resumes and eligible reruns.
- Use shared backoff with jitter for external calls. Cover app-wide object storage, every Inspection query and step write, GitHub, package registries and model calls. Give Postgres and storage about 60 seconds within the activity deadline. Respect rate limits and Retry-After.
- Pause spending on repeated provider, LiteLLM or owner-key failures. Wait on durable timers for up to one hour, resume unfinished work on recovery or publish partial results on expiry. Use the next real step after each wait when the route lacks a free health check. Keep Budget stops distinct.
- Save only the newest checkpoint in the background at most every 30 seconds. Await the final save and flush on worker shutdown within the grace period.
- Let an owner resume a failed or error-interrupted read at the same Topic, kind, commit and selection. Full in the Inspect dialog also resumes, including matching pre-change checkpoints with a failed Inspection ID. Carry spend forward. Completed reads, Budget stops and user stops start fresh.
- Keep the overall score, README badge and trend from the last complete read through every partial report. Leave them unavailable until the first complete read.
- Measure retries by boundary, outage waits, coverage gaps and checkpoint performance. Report failed activity attempts and structured worker logs to Sentry. Send one terminal event per failure or error-partial outcome with reason, kind and dollars spent.
- Guard workflow changes with `inspection-partial-reports` for replay. Test a recorded pre-change history. Offer controlled storage, Postgres and model fault injection in tests and development. Refuse worker startup in production when configured.
- Teach all reporting, durability, retry and spend rules in the inspections guide and domain vocabulary. Use “Carl” in customer copy and role names in code. Keep “Audit log” as the customer-facing name of the Inspection log. Use “inspection note” for a Binder entry. Use “audit” only in that list name, including accessible labels, email, docs and MCP descriptions. Never call an Inspection, a finding or a report an audit, a certification or a guarantee.

## Capabilities

### New Capabilities

- `object-storage-retries` defines bounded retries, safe replay and private diagnostics for remote operations in the shared store.

### Modified Capabilities

- `social-sharing` names the share action **Add Widget** on web and mobile.
- `topic-widgets` titles the shared dialog **Inspection Widget** for inspection Topics and **Topic Widget** otherwise. **Follow** sits at the top right beside CarlNotes at every width, with the topic name aligned to the top of its image and the description wrapping underneath.
- `repository-inspections` defines selection, start gates, snapshot recovery, stopping and report publication.
- `inspection-findings` preserves verified results through stage failures and resumes paid work safely.
- `inspection-read-planning` keeps partial reads out of the complete baseline.
- `inspection-upgrades` isolates registry, package and workspace failures.
- `inspection-report-cards` distinguishes incomplete coverage from a clean result.
- `inspection-source-metrics` measures checkpoint saves, lag and partial reasons.
- `domain-schema` separates coverage, progress, costs and media from report status.
- `spend-reservations` ties holds to charged work and independent media completion.
- `stale-work-reaper` recovers publishable work and handles stalled recordings independently.
- `inspection-podcast-episodes` records from a published report when possible.
- `emergency-switches` limits media pauses to media.
- `email-delivery` sends one report with or without an episode and revises pause notices.
- `status-reads` refreshes the report at publication and tracks later media separately.
- `scan-history` and `repository-memories` use the Inspection log and keep the Binder beside it.
- `mcp-server` previews and confirms the same bounded read as the apps.
- `monitoring-analytics` preserves safe errors, worker logs and separate report and media outcomes.
- `docs-site` explains partial results, size, retries and media availability.
- `inspection-model-access` pauses spending during sustained outages and preserves payer boundaries.
- `deploy-mechanics` protects in-flight workflows and limits fault injection to tests and development.

## Impact

The change crosses the Inspection worker and sweep, pipeline, Drizzle schema, shared object store, monitoring, contracts, API, email templates, MCP and shared web and mobile components. Keep released clients readable and existing workflows replayable. Test every stage for every kind, including combined 5% failure rates at each of the three injected boundaries, checkpoint loss and recovery after a worker exits.
