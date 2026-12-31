---
title: Page findings in a project without components
version: 1
model tier: inspect
description: Explains the two page finding types to the judge of a lead if the shared Performance rules leave them out.
updated: 2026-12-31
---

This request can also use the two finding types below, in addition to the allowed finding types that follow. Both belong to frontendRenderingAndBundle.

- sequentialPageRequests covers two independent requests awaited in order that delay a page. Check both waits for data, permission and ordering dependencies, side effects and promises already started. Reject the lead if the later request needs data, an id, a permission, an order or a side effect of the earlier one, or if both have already started. Cite both requests in either verdict and use the later wait as the focus of a report. An asynchronous request that waits for another belongs here. Reserve synchronousIoOnHotPath for operations that block the executing thread.
- deepWatchOnGrowingData covers a watcher or an effect that writes or sends a whole growing collection on every edit. Trace how the collection grows and identify the work a narrow update saves. Reject the lead for a small, bounded object, such as a few preferences. Use the registration of the watcher or the effect as the focus of a report.
