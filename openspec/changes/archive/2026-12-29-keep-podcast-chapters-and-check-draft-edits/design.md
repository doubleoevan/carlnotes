# Design

## Context

The last script check discards a chapter on a failed comparison and can keep the original cover text. The chat stream only checks claims about an existing Topic.

## Goals / Non-Goals

Preserve valid dialogue, constrain extra work and keep the episode summary accurate. Preserve the Topic check's narrow scope. Leave existing recordings, Dashboard prompts, grades and thresholds unchanged.

## Decisions

- Share a segment draft loop between the worker and eval. Give the existing writer a single planned Finding and a bounded source excerpt inside a data fence. Bill each returned draft. Recheck the Finding, quote limits and copied runs before accepting a rewrite.
- Keep a clean earlier chapter when available. Otherwise remove sentences touching a copied run and recheck joins. Carry the count of omissions to the script save. Derive missing coverage text from surviving chapter titles, including after a recording failure.
- Reuse the sentence buffer and list handling for the draft. Read successful tools in order, and distinguish the fields they wrote from suggestions or proposals. Use the same ordering in the eval.

## Risks / Trade-offs

A retry costs time and money. Limit it to one per affected chapter. Keep copied text out of exceptions and diagnostics. A wrong correction can mislead readers, so test genuine replies alongside false claims. A compact title may have to shorten a long chapter name.
