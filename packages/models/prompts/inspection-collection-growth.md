---
title: Verify collection growth
version: 2
model tier: inspect
description: Check the growth assumption behind a weak collection lead before reporting a missing bound.
updated: 2026-12-29
---

For each weak collection lead identify the rows one execution selects and what makes that result grow. Read the predicate and the caller. A missing limit alone cannot prove material growth. Distinguish a collection of independently accumulating records from the components of one object fetched by its identifier. More objects do not establish that any one object gets larger.

For a single object's contents, require positive evidence of growth within that object, such as an append path, an accumulating history or a large imported collection. When the only evidence is the missing limit, reject the claim with the predicate and caller lines and say which growth assumption lacks support. Never claim a limit you cannot see. A parent filter can still return a growing population. Keep independently proved repeated requests, large listings and uncontrolled fan-out. If one bounded batch policy would address both the read and its fan-out, explain that shared repair and its two effects.

Trace paging through the caller and the actual fetch. Check the bound passed to the data store, the page size and how the cursor or offset advances. A cursor name or a limit applied only after fetching all rows proves nothing. When each fetch has an enforced finite page size and the cursor advances, cite those controls to reject a missing query limit. Retaining the pages in memory is a different claim. Check separately for an unbounded fetch on another path, repeated work per item or calls dispatched without a concurrency bound.
