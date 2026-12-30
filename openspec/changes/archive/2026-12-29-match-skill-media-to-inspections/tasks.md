## 1. Correct the shared display rules

- [x] 1.1 Omit the empty Skill section on both platforms and preserve all published details.
- [x] 1.2 Match the Inspection image and video placements, including the small result and calendar exclusions.
- [x] 1.3 Update the examples, QA notes and reader documentation.
- [x] 1.4 Open the existing Skill form directly on Topic and episode pages and title the menu and form Edit skill.

## 2. Verify both states

- [x] 2.1 Exercise unpublished, empty and published sections and the compact, result, full and video displays.
- [x] 2.2 Check the rendered fix, run the release checks and audit the final names.
  - The final preflight passed with 12,645 application tests, 140 MCP tests and the browser test. Both clients use the same edit path and display rules. Chrome verified the two image densities locally. Physical device checks remain open.

## 3. Credit the public Topic before publishing

- [x] 3.1 Generate a single credit from the assigned Topic ID without changing the writer version.
- [x] 3.2 Check all folder bytes independently and reject link substitutions. Update the public README and the deployment guide.
- [x] 3.3 Compare the two outputs, check the writer version and rerun the affected checks.
- [x] 3.4 Generate the description, usage lines, index, citations and length-based split deterministically in both repositories.
- [x] 3.5 Install Hono and Zod into separate small projects and score three blind reviews with and without each Skill.
- [x] 3.6 Verify multi-major folders in sequential batches. Check all releases and remove each batch before starting the next.
  - The 47-entry Hono and 12-entry Zod builds installed byte for byte. Hono used a 64-line index and two detail files. Zod used 125 lines.
  - Across three reviews per condition, Opus 5.6 flagged 12 of 18 Hono sites without the Skill, including tentative warnings, and diagnosed all 18 with it. Zod scored 18 of 18 both ways. Neither aided review set flagged an unaffected control. The 12 reviews cost $0.905966.
  - The live Hono candidate replay exercised 15 releases. It proved 59 entries, rejected six and left none unrun. GitHub must repeat the proofs on every proposed revision and its merged commit.
- [x] 3.7 Compare release corrections with the checked operations before proposing a folder. Recheck the full revision list if a change arrives during publication.
  - Six Hono candidates describe a correction. Keep those out independently of whether their programs pass. The release filter leaves the separate API removal in place.
- [x] 3.8 Check prototype removals on classes with required constructor arguments. Require the exact missing-property diagnostic when construction fails. Zod proved 35 of 37 candidates and rejected two. The separate controls proved the two method removals and rejected removal of a retained method.
