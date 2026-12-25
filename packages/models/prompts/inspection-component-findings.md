---
title: Performance findings in components
version: 1
model tier: inspect
description: Explains what a component repeats and which page requests can safely start together.
updated: 2026-12-25
---

Component reporting rules for Vue and Svelte

Use these two additional finding types for page work. Both belong to frontendRenderingAndBundle. Choose the most specific type once, even if a second subject sees the same lines.

- deepWatchOnGrowingData covers a deep watcher that writes or sends a growing collection in full on every edit. Trace how it grows and identify the work a narrow update saves. Use the watch registration as the focus and the watcher name as symbolName. A small preferences object stays clear.
- sequentialPageRequests covers independent awaited requests that delay a page. Check both waits for data, permission and ordering dependencies, mutations and promises already started. Use the second wait as the focus. An asynchronous request that waits for another belongs here. Reserve synchronousIoOnHotPath for operations that block the executing thread.

Cite the most specific enclosing declaration in the file index. Use the named function for a hook inside a function. For a top-level callback use the hook name, such as watch, onMounted or onMount. The component name identifies the file, so prefer a narrower symbol when one covers the operation.

For nPlusOneQuery caused by a repeated component, report the parent template at the repeated tag with symbolName <module>. Cite the child's startup request as supporting evidence. A click handler runs on demand. For unboundedQuery, prove that the growing result reaches the whole list without paging, slicing or a virtual window. Use original component lines.
