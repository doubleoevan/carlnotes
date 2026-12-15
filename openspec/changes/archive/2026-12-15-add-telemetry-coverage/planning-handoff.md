# Telemetry coverage handoff

The local implementation is staged in the locked `codex/chat-01a277ea-e073` worktree based on `43a12527`. Nothing was committed, pushed or deployed to production. The local preview runs on port 5174. CodeRabbit and Gemini reviewed the telemetry changes before the admin dialog revision. No source maps were uploaded. Provider tests used local fixtures.

## Changes since approval

- The reader benchmark reports inspectable UTF-8 bytes, files, physical lines, peak resident bytes per MB and parse milliseconds per MB. Use `--runs N` for per-field medians from fresh readers on the same prepared snapshot.
- `--scaled` repeats whole input files at new paths in 25 MB steps. Each step records actual size, peak and time. The first interrupted step stays visible. If a snapshot reaches the one million path limit, the report keeps the earlier steps and shows `pathLimit` beside the unbuilt target. Only fully completed steps count toward `largestCompletedBytes`. Ordinary errors still exit nonzero.
- The production web build generates hidden maps. Local verification pairs debug IDs with sanitized browser frames and resolves opaque module IDs, lines and columns. The Docker deployment builder runs the uploader only when configured with its BuildKit secret.
- Browser, mobile and server tracing exclude endpoints that can redirect to third parties. Anonymous events strip account fields. HTTP refusals remain distinct from server failures. Push handling suppresses repeated opens and reports provider failures. Temporal recovery resumes after bounded pages instead of repeating the first page.
- Storybook now covers Search with real route context and fixture results, sign-in, signup, sharing and the admin measurements. The weekly table scrolls on narrow screens. Selecting an Inspection opens a dialog with labeled repository, module and commit links. Model Calls lists up to 50 expandable attempts per page. Closing the dialog restores focus to the Inspection name. The Specials browser test waits for all loading outlines to clear.

## Review corrections

The live workflow waits up to 500 ms for the claim. A late denial suppresses a duplicate outcome. Source reads reserve an attempt before fetching the snapshot. Measurement writes leave the product timestamp unchanged. Stage timing includes time waiting for the row lock. A search selection reports its kind and rank on both platforms. Native visit events use only the recognized device family and numeric version fields from the app.

## Local evidence

Bun 1.4.4 passed `bun run check`, including the MCP browser suite and the new offline Chrome telemetry smoke test. The built app passed all 38 browser tests after the Specials test fix. The badge recovery test passed against disposable PostgreSQL and Redis. All 204 Storybook captures passed across 51 stories at 375 and 1280 pixels in light and dark.

The 3-run fixture measured 3,140 bytes, 9 files, 89 lines, 11 ms median parse time and 25,001,984 median peak bytes. The default run finished 25,000,007 bytes and hit the memory cap at 50,000,413 bytes. A second run with two reads per step and a 125 MB limit completed five 1 MB increments and stopped on step six. These are observations on one machine. A sampled peak can miss a short-lived process or exceed the threshold before the next sample.

The configured web build verified 350 private maps. The no-key build passed. Recorded responses, in-memory transports, loopback fixtures and the local Temporal server exercised delivery, trace privacy, retry, hard termination and recovery. The test server supplied real close metadata. Its visibility pages were simulated.

See [design decisions and local evidence](design.md#implementation-choices), the [342-row coverage inventory](../../../../apps/docs/telemetry-coverage.md) and the [deployment and device checklist](tasks.md#manual-checklist-for-deployment-and-devices). The manual checklist is the remaining release work.
