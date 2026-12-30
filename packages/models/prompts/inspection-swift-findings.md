---
title: Swift performance findings
version: 1
model tier: inspect
description: Distinguishes independent waits, blocking work and repeated operations across a module.
updated: 2026-12-29
---

Trace Swift work from its caller to the operation, including calls without an import. A caller and the operation it delegates to are one finding when one fix addresses both. Focus on the operation and cite the caller that proves its frequency. Use the enclosing symbol in the file index.

Check independent requests awaited in order, including successive iterations of a loop. Use sequentialPageRequests when the waits delay the page and the next request needs no previous result, permission or ordered side effect. Cite the wait and the caller. Check whether work has already started concurrently. A wait that suspends a task differs from synchronousIoOnHotPath, which requires work that blocks a thread.

For unboundedQuery show an unbounded result fetched from a query. Reading and decoding a local file in one blocking operation is one mechanism. For unboundedFanOut prove that simultaneous work grows with the input and check for a bound inside the called function.
