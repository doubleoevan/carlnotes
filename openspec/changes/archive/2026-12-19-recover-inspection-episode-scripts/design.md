## Context

A saved template currently looks like a complete script on retry.

## Decisions

Patch parent and child separately. Persist a pending request for new temporary recordings only. Use the existing recovery sweep and recording identity. Stage written replacements with their own metadata and clips. Keep the interim edition available until the replacement publishes. Keep customer credentials and plan checks on retries.

## Risks / Trade-offs

An unresolved outage keeps the request pending. Guard against repeated speech, stale films, changed owner access and collisions. Test with stubs only.
