---
title: Verify the effect of an authentication failure
version: 1
model tier: inspect
description: Check the observable result at a trust boundary before reporting an authentication failure.
updated: 2026-12-29
---

Trace authentication through the decision that grants access, validates identity or discloses protected information. Name the consequence a caller can observe. A failed or missing identity check, a usable bypass, or a reliably distinguishable response can establish it. Check responses, errors, redirects, session state and side effects.

For a timing claim, distinguish a measured or demonstrably observable signal from a guess about latency. Different amounts of internal work alone do not prove a reliable distinction at the caller. Look for a repeatable observation, an explicit delay or another proven difference. When the only difference is speculative, reject that claim with citations to the branches and what the caller receives. Keep separate proven issues in token generation, authorization and controls.
