# Proposal

## Why

Before launch we need to know which actions people take, where those actions fail and which stages make them wait. Inspections have costs and total times but no comparable source reading baseline for the planned Rust reader.

## What Changes

- Inventory the shipped routes, controls, MCP tools, deliveries, workflows and schedules in one table. Publish the maintained copy in the engineering docs and make coverage and action tests part of shipping a feature.
- Close gaps in the existing PostHog contracts and senders. Separate a request, a visible result and a completed action, and report failures even when work finishes in the background. Match web and mobile actions.
- Add production browser errors, release source maps and traces into the API. Verify private opaque maps locally and upload only from a token-equipped release build. Enable structured Sentry Logs on servers and workers. Restrict analytics, errors, spans, logs and measurements to approved fields and values.
- Trace each Temporal execution independently with stage spans across queues. Sample every Inspection and retain current sampling elsewhere. Cover scheduled jobs with cron check-ins.
- Save numeric stage durations and source reading measurements on the Inspection, including partial results after failure. Show per-kind averages in the admin console's existing Inspection weeks.
- Benchmark the production snapshot and source reader from Bun on a local tree or a public GitHub repository. Report inspectable size, per-MB costs and medians. Scale the prepared files from 25 MB to the first reader limit. Print Markdown and JSON without models or persistent writes.

## Capabilities

### New Capabilities

- `inspection-source-metrics` defines the source reader boundary, numeric measurements, stage timing, failure accounting and reproducible benchmark.

### Modified Capabilities

- `monitoring-analytics` defines the action inventory, event populations, delivery outcomes, field restrictions, browser reporting, release uploads, structured logs and cron coverage.
- `performance-telemetry` defines browser to API trace continuity, independent Temporal traces, stage measurements and operational metrics.
- `admin-console` adds per-measurement averages and sample counts to the existing Inspection weeks.

## Impact

The change spans contracts, core, both clients, Hono, server monitoring, email and push delivery, the pipeline, Temporal workers, Drizzle and Neon, the Vite release build, scheduled CI, scripts and docs. It adds a browser SDK and build tooling for the existing Sentry account. Deploy additive nullable storage before worker writes. Keep old clients and workflow histories readable.

No customer controls, permissions, billing decisions, models, scoring rules or vendors change. Keep web vitals in PostHog. Do not implement the Rust reader or create new product actions to produce telemetry. Measure successful Fix Prompt copies and the existing text export on both web and mobile.
