# Proposal

## Why

Enterprise owners already see “Security inspections (soon)” on every plan card. The plan matrix, the dialog preview, the
push trigger and the Takeaway privacy rules are ready, but no Security read exists. A Security inspection gives a team
a defensive review of its own code, with a test-first fix for each weakness. It never publishes what it finds.

## What Changes

- Add `security` as the fourth executable inspection kind, called the Security inspection in copy. It reuses the
  dialog, the GitHub App and private repositories, snapshots, incremental reads, the Repository map, Codebase
  Takeaways, Inspection Findings and their statuses, the report card, prepared fix guidance, Fix Prompts and Export fix
  prompt, podcast episodes, films, feeds, own model keys, the plan matrix and the access model. There are no new
  flows for users.
- Review code defensively across six subjects: Injection, Access control, Secrets in code, Unsafe input handling,
  Weak cryptography and Risky configuration. Each Inspection Finding names a file and symbol, explains the weakness
  and passes the shared accuracy pass. No finding includes a working exploit.
- Grade with the existing score formula and a Security severity rubric. Security uses `critical`, and the existing hot
  path multiplier applies to a weakness that someone outside can reach without signing in.
- Make Fix Prompts test first. A coding agent writes a test that shows the weakness, fixes the code and shows that the
  test passes.
- Keep every Security Topic private or invite only. The dialog offers only those two. A create that names public makes
  the Topic private, as a private repository already does. The API, MCP tools, admin console and a database constraint
  refuse any later change that would make a Security Topic public. Security Topics otherwise follow the existing access
  model for private and invite-only Topics, so their findings, episodes and films never reach public pages, public
  feeds or the Specials. A Security Topic's README badge shows the inspection type and the score, as a private Topic's
  badge of another kind does. Security Takeaways stay with Security Topics, so they never reach another
  kind's episode or film. Security has no free public Topic.
- Allow only Claude Opus for every Security call that reads code or findings: the finding pass, the architecture read,
  accuracy checks, rechecks, ranking, titles, field notes, fix guidance and the podcast episode script. Opus is the
  default and only platform choice. Own keys work on Anthropic, Bedrock and Vertex, never OpenAI. The server rejects any
  other model, including an admin's recommendation and a customer key's selected model.
- Schedule from the existing plan matrix: monthly on Enterprise, weekly on Growth, and on every push to the default
  branch on Scale (weekly without the GitHub App). The “(soon)” suffix comes off the plan cards and Feature windows in
  the release that turns Security on.
- Add Security fixtures to the findings evaluation at the shared bar, with planted weaknesses and safe look-alikes.
  Keep Security behind its availability flag until the evaluation passes.
- Add Security to the Health Code Inspection docs page and the Plans and limits page.

## Capabilities

### New Capabilities

- `security-inspections`: the Security review's scope, its six subjects and finding types, the evidence each finding
  needs, the severity rubric, the never-public rule and the test-first Fix Prompt.

### Modified Capabilities

- `repository-inspections`: the dialog offers Security behind its flag. A Security Topic is created private or invite
  only, a public create becomes private and every later visibility write refuses public.
- `inspection-model-access`: Security resolves every model role to the Opus allowlist, for platform and own-key
  payers, and refuses OpenAI keys and other models.
- `repository-memories`: Security reads permitted Takeaways and publishes security Takeaways that only Security Topics
  read.
- `inspection-findings`: Security verification, the exposed flag and ranking reuse the shared pass.
- `inspection-report-cards`: the six Security subjects and the Security severity limits on the existing formula.
- `fix-prompts`: the `testFirst` shape and the private disclosure line in the GitHub issue format.
- `inspection-podcast-episodes`: Security episodes and films describe fixes without exploit detail, and code stills
  redact secret values.
- `domain-schema`: the inspection kind enum holds `security`, and a check constraint refuses a public Security Topic.
- `subscription-billing`: Security plan card lines and Feature windows lose “(soon)” when Security turns on.
- `eval-harness`: an independently scored Security suite at the shared bar.
- `mcp-server`: the inspection tools accept Security behind its flag, and `edit_topic` refuses to make a Security
  Topic public.
- `docs-site`: Security on the Health Code Inspection and Plans and limits pages.
- `inspection-badges`: the README badge labels Security `security` and serves every Topic visibility while the
  repository grant is valid.

## Impact

The change adds `security` to the inspection kind enum, a database constraint on Topic visibility, Security prompts
and LiteLLM aliases, a Security model allowlist in the model and grant resolvers, the `testFirst` Fix Prompt shape and
its recommendation rows, evaluation fixtures, plan copy and docs. Shared contracts, the reader and worker, the API and
MCP, and both apps change only where a kind is configured. Other kinds' behavior, prices and Stripe stay the same.
