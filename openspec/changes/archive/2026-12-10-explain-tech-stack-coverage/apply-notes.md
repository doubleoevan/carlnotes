# Tech Stack coverage checks

## CarlNotes inspection on December 10, 2026

The [public inspection](https://carlnotes.com/topics/adffd339-c6bd-4de7-8ce7-8cf4b96c9ace/carlnotes-tech-stack-inspection) completed in 20 minutes and 36 seconds at commit `44197cc`. It read 584,255 lines and stayed within budget. It saved four deprecations. Three came from project dependencies, `@opentelemetry/sdk-trace-node`, `@terrastruct/d2` and `@react-email/components`. The fourth, `left-pad`, came from the Quality eval fixture.

The old report stored one flag for incomplete coverage. It has no per-package record. A replay of selected package checks with the same date cutoff reproduced the following gaps. Upstream metadata can change, so the table cannot establish every cause of the original warning.

| Package | What the replay found |
| --- | --- |
| `vite` | The npm metadata exceeded the 32 MB response limit. |
| `expo`, `@react-email/components` | The first lookup reached the 300-release limit. The reader retained 241 and 50 release notes respectively. |
| `@babel/parser` | The reader reached the same release limit and couldn’t read the changelog at the published commit or tag. |
| `react`, `@terrastruct/d2` | The reader couldn’t confirm which package owned the unscoped release tags or read the changelog at the published commit or tag. |
| `zod` | The upstream root manifest didn’t establish which package owned the unscoped release tags. |
| `@types/react` | The reader couldn’t read the changelog at the published commit or tag. |

## What changes on the next inspection

The reader skips eval fixture projects. A missing package or optional metadata file leaves the other checks running. Cancellation and loss of repository access still stop the read. The report lists incomplete checks by package or file and keeps verified findings. Each open or reopened deprecation counts once toward Stack health and the overall score.

The encrypted package publication holds the new details. No migration or prompt publication is required for this change. Past inspections retain the scores and evidence recorded when they ran.

## Verification

- A local calculation using the three real low-severity deprecations and the original 584,255 lines produced 99.61% for both Stack health and overall. The next inspection may read a different number of lines or find different issues.
- The Tech Stack evaluation found all 10 planted issues and passed all 20 checks. The full evaluation passed 59 of 60 checks and met its threshold. Performance missed `build_stock_report` in `inventory-service`. The final evaluation cost $5.31.
- The database smoke test saved and read back package details on a disposable database with the repository migrations. Shared dev lacks the existing `scheduled_frequency` column. This test made no schema changes to shared dev.
- The same report opened in Chrome at 390 pixels wide and the iPhone simulator. Both showed the sample score of 96.28%, two open issues, the package name, the file path and separate reasons.
