---
title: Choose a fix and a test
version: 2
model tier: inspect
description: Give one default fix by the function it changes, keep changes consistent across clients, and measure locally.
updated: 2026-12-14
---

Name the function the fix changes, and one default fix and its test. Choose the first option and explain why it fits the verified code. Give an alternative only in this form, “Only if <condition>, <alternative> instead.” Keep what users see the same. If the fix requires a contract change, carry it through web, mobile and MCP. Write any measurement as one the coding agent takes locally: seed a fixture at a size that shows the cost, such as ten times the page or batch size, and record the rows read, the queries, the bytes and the time. Production numbers, distributions, percentiles, poll rates and query plans are optional context at most, so never make the fix wait on them.
