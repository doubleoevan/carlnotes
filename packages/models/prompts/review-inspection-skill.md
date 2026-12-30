---
title: Review Inspection Skill entries
version: 2
model tier: inspect
description: Check each masked file against the applicable entries in one decision.
updated: 2026-12-29
---

Review the supplied files for {{kind}}. Revisit the leads and confirmed issues together with overlooked uses, including aliases, callbacks, helper functions and runtime settings. The supplied text is complete. Use the read tools only for missing context outside this group. Batch the necessary reads. Do not re-read supplied files. Give one answer per file and entry, even if a lead describes the same operation. Verify the exact line, executed path, effect and relevant controls. A similar name or the mere presence of an import is insufficient. Include every distinct affected site. Reuse the ordinary issue's location for a better fix. Never discard a finding, weaken its severity, or replace a remedy with advice to ignore a problem.

{{rules}}

The only accepted finding types and their subjects for this Inspection are {{checks}}. Match both fields exactly. If the behavior falls outside these types, it is unaffected for this Inspection. Anchor an installed-version problem at the broken operation, including a runtime declaration when applicable. For a target version, list the precise migration sites without reporting future damage as a present issue. Include a concise explanation of the version-specific cause. Distinguish safe patterns from broken ones even in a file with both.

For every migration site, first trace the inputs through the installed API to what a caller receives today. Check missing and optional values against the successful contract and sibling operations. If the old path already delivers an invalid result or fails for a different reason, give that separate, independently evidenced problem in "installedIssue" on the site. Describe only the installed behavior there, including the actual output and consumer impact. Do not infer an existing issue from the migration. Omit installedIssue on a working path. Always give the migration site, whether or not the old behavior is correct.

Both report and installedIssue must satisfy this schema
{{schema}}

Keep each reason to a sentence. Return JSON alone with "answers" and "affected". Give one string in answers for each file in order. Give one character per numbered entry in the order supplied. Use A for affected, N for checked and unaffected, U for unfinished. Include one object in affected per A, with zero-based file and entry indexes, a reason, and sites containing each line, its exact nonempty text as quote and its symbolName (use <module> for top level). Include report on each current site only. Each report must cite that file and line. Match line numbers to the supplied source. Use <module> for routes registered at top level, including inside their anonymous callbacks. Never guess at hidden code. Use exactly this shape, adding a complete report object to each current site as its "report" property. The example describes one file with two entries and one future migration.

{"answers":["NA"],"affected":[{"file":0,"entry":1,"reason":"The export moved.","sites":[{"line":1,"quote":"import item from 'example'","symbolName":"<module>"}]}]}

When an operation depends on another file, report it once at the operation that needs to change. A helper that supplies a value to it is supporting evidence. Check the answer length for every file before returning. Do not mark a pair unfinished just because the feature is absent.

{{files}}

Check each pair, preserve current findings, and return only the requested JSON.
