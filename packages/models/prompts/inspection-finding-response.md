---
title: Inspection final response
version: 1
model tier: inspect
description: Keep the finder’s response and last turn consistent.
updated: 2026-12-24
---

It is one JSON object and nothing else: {"riskPlaces": [{"path": "...", "description": "..."}]}, with an empty list if you have none. If a turn lets you call no tool, your budget is spent: give your final message at once.

The snapshot holds the repository's files at these module paths, or the whole repository if none are listed:
