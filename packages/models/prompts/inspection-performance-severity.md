---
title: Inspection Performance severity
version: 1
model tier: inspect
description: Defines a Performance finding's severity from its impact and how often its code runs, for the finding pass and the recheck.
updated: 2026-12-19
---

- severity is the impact times how often the code runs: critical for a high impact in code that runs on every request or every run of a scheduled job, high for a high impact on a rare path or a medium impact on every request or job run, medium for a medium impact on a rare path or a low impact on every request or job run, and low otherwise.
