# Design

## Release decision

Only new Topics default to Opus 5.6. Existing Topics keep their selected models and read baselines. Keep GPT-6.2 Astra and Sol, including stored Codex recommendations. The 6.3 trial failed two checks that affect findings. No candidate provider qualified. Do not purchase further evaluations.

A repeat read carries the model used to price it in its stored and signed quote. If the Topic changes model before the start locks the row, require a fresh preview before reserving funds. Old cached quotes expire under their original key.

## Context

The owner wants Claude Opus 5.6 to find issues and Claude Fable 5.2 to review the evidence. The [proposal](proposal.md) separates that decision from qualifying five other readers. A reader can pass its fixture checks without earning the right to become the default.

Three boundaries matter. A Topic saves the reader. The Inspection binds an execution to a model and payer. A physical call records the serving deployment, usage and cost. A retry can change the last of these without changing the other two.

## Goals / Non-Goals

**Goals**

- Keep the choice, quote, model calls, receipts and disclosures consistent through creation, scheduled starts, retries and upgrades.
- Spend only on changed evidence and candidate fixtures. Prove the behavior on the same LiteLLM build as production.
- Preserve the original four wire values and protect installed clients when new readers ship.

**Non-goals**

No customer keys for Google Gemini, xAI or Fireworks AI. No wider Security access, new dialog, consent step, model SDK, shared proxy restart or real-repository Inspection. Keep chat, moderation, speech and independent writing routes separate.

## Decisions

### 1. Require evidence for the exact reader and judge

The version 19 comparison counts 39 planted source issues and 97 labels per mode. The labels include the ten Tech Stack actions and ten controls. Each mode and the independent suites must pass their own integrity checks. Keep Security on Opus. Preserve the matched Fable comparisons and verify the ordinary default independently.

| Evidence | Full read | Incremental read | What it establishes |
| --- | --- | --- | --- |
| [December 17 full](../../../../evals/results/scoped-reads/inspection-findings-anthropic-standard-full.json) and [incremental](../../../../evals/results/scoped-reads/inspection-findings-anthropic-standard-incremental.json), revision `8527302b` | 36/39 issues, 94/97 labels | 32/39 issues, 90/97 labels | The reported deployment was Opus 5.5. Both missed. |
| December 23 Java result in `logs/jvm-inspection-evals.sqlite.json` | 39/39 and 97/97 | 39/39 and 97/97 | All 24 suites finished. The read-only sibling ledger settled 766 charges for $49.847394. |
| December 24 PHP result in `logs/php-inspection-evals.sqlite.json` | 39/39 and 97/97 | 39/39 and 97/97 | All 24 suites finished. The read-only sibling ledger settled 621 charges for $39.549597. |

The [release notes](../../../../evals/README.md#inspection-reader-qualification) and both saved reports agree. Both use `anthropicStandard`. The Performance and Quality reports identify Opus 5.6 and Fable 5.2, with Fable alone on judgments. Each report has five Tech Stack results. All ten list only Opus 5.6 and an empty `decisionModels` map. Package ranking uses the reader. These fixtures invoke neither guidance nor rechecks. Security reports Opus 5.6. Each mode has zero off-route calls, unsettled charges or incomplete results. The ledgers confirm totals. Their attempt tables are empty, so the model evidence comes from the signed-off suite reports.

Use PHP revision `c098c9ab` as the comparison point. Record every fixture request with the supplied offline `logs/vue-support/record-eval-requests.ts` in isolated output folders. Bind Opus explicitly. Compare sorted per-suite rows, including tool and evidence hashes, after normalizing only incidental identifiers. Compare deployed models and effort too. Reuse each unchanged suite intact. No request changed. The owner closed paid evaluations after the candidate trials.

The owner authorized review, archive, commit and a normal push to main after verification. Use the release workflow to apply the migration. Never manually migrate a shared database or start a live Inspection.

### 2. Share one released catalog across both clients and the API

Keep `anthropicStandard`, `anthropicPremium`, `openaiPremium` and `openaiStandard` for compatibility. Use `gemini4Carbon`, `grok4_7`, `grok4_6` and `glm5_3` for new models. Each name identifies a deployment. Keep customer `inspectionProviders` unchanged. Restrict candidate-only bindings to the eval harness until release.

After qualification set `DEFAULT_INSPECTION_MODEL` to `anthropicStandard` in `packages/contracts/enums.ts`. Keep production’s setting unset. Preserve explicit supported overrides and reject unknown values. Exclude the four new readers from implicit defaults. An environment override must never send code to a new provider without the owner’s choice.

Use the ordered released catalog and `isInspectionModelAllowed` in `packages/core/lib/inspectionModelOptions.ts`. Filter before rendering the existing `AiModelSelect` in both `NewInspectionDialog` adapters. Preserve the accessible Security explanation and the last eligible owner selection separately from the effective Security value. Reprice on return, including after a short refusal. Keep customer-mode behavior.

Apply the same eligibility rule to preview, create, MCP and scheduled admission. A direct ineligible Security choice returns 400. Security starts on 5.6. Its existing narrowly scoped Opus 5.5 recovery remains internal. The picker never advertises a recovery route.

The live [0.1.0 contract](../../../../contracts/0.1.0.json) restricts model values in `sendInspectionPreview` and `readInspectionRepositoryModules` responses. Keep original response enums for existing optional fields. The four released IDs are unchanged. Use Opus for a new draft. Honor the latest server response, including the fixed Fable default of older APIs that predate the default field. Keep the request enum and both response shapes unchanged. If a future provider qualifies, introduce the additive saved-reader field before allowing a new wire value. Never substitute a different reader. Keep the server authoritative on quotes, workspace saves and starts. Test old payloads and run the contract freeze check without rewriting a released snapshot.

### 3. Bind by role and preserve the provider on failure

Use `inspectionModelAliases.ts` for the deployment behind full, incremental, other Inspection and title routes. Keep the two Claude title routes as they are. Use the chosen reader for discovery, architecture and applicable package ranking. Keep `inspectionDecisionModel.ts` on Fable for platform guidance and rechecks outside Security. Those calls send cited evidence to Anthropic even when another model discovers the issue. Customer calls keep the verified grant.

Use `health-inspection-standard-full` for platform outlines and chapters after the default switch, even for a Topic explicitly on Fable. A Fable override keeps `code-inspection-model` and its configured Opus fallback. Price and charge the serving alias. Keep the OpenAI strict chapter schema and translate nullable optional keys back to absent fields.

Use `toFallbackInspectionModel` to find another released model from the same provider. Resolve that case before requesting an alias or reserving its cost, including script and legacy retry paths. An undefined argument to `toInspectionModelAliases` otherwise selects the current model. Pair Grok versions only when both ship. Keep Gemini and GLM unpaired. Preserve same-provider Claude and GPT pairs, Opus-only Security and the existing judgment rules.

Keep `toInspectionModelId` restrictive. Recognize exact public identifiers with known provider prefixes, including the one public Fireworks path. Normalize only that path to a safe public model name. Reject arbitrary account paths, credentials, URLs and private deployments. Update `inspectionModelNote` so a verified Grok fallback appears in the report. Retain returned, proxy-proven and configured identity sources separately. A configured guess alone cannot qualify a model.

### 4. Verify price schedules and effort on the pinned proxy

These are standard dollars per million tokens. Each price group lists input, cache read, cache write and output in order. Recheck the linked model cards and rates immediately before configuring routes.

| Reader and public deployment | Base | Long | Role effort |
| --- | --- | --- | --- |
| [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) · `gpt-6.3-astra` | 8 / 0.40 / 10 / 40 | 16 / 0.80 / 20 / 60 above 272,000 | high, xhigh, low for titles |
| [GPT-6.2 Sol](https://developers.openai.com/api/docs/models) · `gpt-6.2-sol` | 2 / 0.10 / 2.50 / 10 | 4 / 0.20 / 5 / 15 above 272,000 | unchanged |
| [Gemini 4 Carbon](https://ai.google.dev/gemini-api/docs/models/gemini-4-carbon) · `gemini-4-carbon` | 4 / 0.20 / 5 / 20 | one tier | high maximum, low titles |
| [Grok 4.7](https://docs.grok.com/developers/models/grok-4.7.md) · `grok-4.7` | 2 / 0.50 / 2 / 6 | 4 / 1 / 4 / 12 from 200,000 | high, xhigh, low for titles |
| [Grok 4.6](https://docs.grok.com/developers/models/grok-4.6.md) · `grok-4.6` | 2 / 0.50 / 2 / 6 | 4 / 1 / 4 / 12 from 200,000 | high, xhigh, low for titles |
| [GLM 5.3](https://fireworks.ai/models/fireworks/glm-5p3) · `accounts/fireworks/models/glm-5p3` | 1.40 / 0.26 / 1.40 / 4.40 | one tier | high |

The table includes the trial prices. The released GPT-6.2 Astra uses the same two [price tiers](https://developers.openai.com/api/docs/pricing). Keep both GPT alias groups on 6.2 and preserve all verified grants.

[Google pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-4-carbon) and [the caching schedule](https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes) specify a January 12, 2027 change. Configure the requested $5 write price now. Until that date this anticipates a surcharge the provider does not yet bill. Record the distinction when comparing receipts.

[Grok pricing](https://docs.grok.com/developers/pricing) explicitly includes 200,000, despite looser wording on the model pages. Neither Grok nor GLM lists a separate write rate. Use input price for writes. Reuse the GLM deployment behind `score-model` through separate inspection aliases. [Fireworks reasoning](https://docs.fireworks.ai/guides/reasoning) documents high at the API level. Verify it on this deployment. Never send competing reasoning controls.

Keep high for full reads and scripts. Use xhigh for incremental reads and verification when available. Use high on Gemini where xhigh is unsupported and high for GLM. Preserve existing low title effort where supported. Match the effective effort in receipts, including the current hardcoded role defaults in `models.ts`.

Run a separate loopback proxy on a free port with the exact `v1.106.4` image digest from `infra/litellm/Dockerfile`. Isolate its configuration, project, data store and keys from the running service. Point only test processes at that port. Reuse `GEMINI_API_KEY` and `FIREWORKS_API_KEY`. Wire `INSPECTION_XAI_API_KEY` like `INSPECTION_OPENAI_API_KEY` on LiteLLM. Map provider-specific authentication failures in `toInspectionKeyResponse`. Preserve unrelated virtual-key 401s. Never log secret values.

Exercise `/v1/messages` through the app’s redacting transport with an eligible repeated prefix. Require at least two tool turns, intact tool IDs and fenced results, reasoning continuity, strict valid and invalid schema cases, actual cache hits and correct usage. Verify the deployment on every step. Keep Anthropic compaction Claude-only. Fix translation in the route or shared adapter and re-test before admission. A successful single answer proves too little.

### 5. Calibrate estimates separately from actual charges

Use a per-model first long prompt size in shared contracts. OpenAI starts at 272,001 and Grok at 200,000. Count input, reads and writes once. Choose one price set for the whole physical call, including output. Check both sides of each boundary with mixed cache counts. For example, 199,999 uncached Grok tokens plus 1,000 output tokens cost $0.405998. At 200,000 with the same output the cost is $0.812.

`litellmProxy.ts` currently parses only an `above_Nk_tokens` suffix and uses a strict greater-than comparison. Normalize the parsed threshold using the exact deployed model before reserving and settling. Keep old serialized thresholds readable. Do not invent a proxy suffix or change OpenAI’s boundary. Test the proxy receipt at equality as well as application arithmetic. Reject a missing or incomplete four-price group. Check every alias in `inspectionModelAliases.test.ts`, including titles.

The [saved Fable full read](../../../../evals/results/scoped-reads/inspection-findings-anthropic-premium-full.json) includes eight Performance and Quality reports with usage. Their totals are 396 uncached input, 2,220,415 cache reads, 694,597 cache writes and 159,438 output tokens. Applying short prices to that same mix illustrates how an input-only multiplier drifts.

| Reader | Short-rate replay | Ratio to Fable |
| --- | ---: | ---: |
| Fable | $13.77 | 1.000 |
| Opus | $7.11 | 0.516 |
| Astra 6.3 | $14.21 | 1.032 |
| Sol 6.2 | $3.55 | 0.258 |
| Gemini 4 Carbon | $7.11 | 0.516 |
| Grok 4.7 | $3.46 | 0.251 |
| Grok 4.6 | $3.46 | 0.251 |
| GLM 5.3 | $2.25 | 0.164 |

These are sensitivity estimates. The aggregates omit Tech Stack and cannot recover per-call thresholds, role mix, retries or a provider’s actual cache behavior. They cannot authorize spending or set production multipliers.

Use completed, sanitized receipts with the read-only `inspections:calibrate` path, including at least one large repository. Reprice each eligible call at the candidate rate, leaving Fable decisions and independent work at their own prices. Group by kind, role, size, mode and cache mix. Compare predicted versus settled cost on held-out reads, including the existing 15% large-repository target. Record sample size and error before and after. If data is missing, state that gap without launching a live read.

Replace input-only ratios and the single byte threshold in `inspectionEstimates.ts`. Estimate each session independently when possible. Use measured size bands otherwise. Price the default script once and keep fixed costs, the 500-cent minimum, finishing reserves, customer limits, platform Budget and runaway guard. Round once. Reprice old history when its reader differs.

### 6. Admit candidates independently within one limit

Use `INSPECTION_EVAL_LEDGER=logs/expand-inspection-models.sqlite` with `INSPECTION_EVAL_LIMIT_DOLLARS=60` for this change alone. Keep prior ledgers read-only. Use the same reservation queue for probes, changed suites, predecessor reads, retries and all five candidates. Confirm the balance before each batch. Include unsettled holds and the largest additional hold in the preflight calculation. Never raise or reset the limit.

First price each candidate by suite and role using recorded attempts. Save the quotes and the expected stop before any spend. Prioritize changed default evidence, then Astra 6.3, Gemini 4 Carbon, Grok 4.7, Grok 4.6 and GLM 5.3. Skip an unavailable key and keep going. Skip an unaffordable suite and run independently affordable checks. Exclude incomplete new providers.

Use the findings harness’s explicit model binding and focused Performance, Quality and Tech Stack suites. Include the model-calls and worker-deploys controls and applicable frozen language fixtures. A full unfiltered command also includes Security. Keep Security out of candidate qualification. Use only fixtures. Preserve the ordinary badge result. Record each pass ending, actual finding model, receipt source, cost, refusals, unresolved charges and bar separately.

The [December 14 Astra results](../../../../evals/results/gpt-6-3-astra/) show one failed bar and two passes. They predate current evidence and cannot qualify the replacement. Keep Astra 6.2. A candidate with missed issues, false findings or broken fixes cannot replace the current model. Omit failed, capped and unrun candidates from owner choices, direct API admission, fallbacks and public code disclosures.

### 7. Publish the provider’s actual terms

Use the same released set for Privacy, Trust’s AI provider table, its subprocessor list, the security FAQ and the inspection guide. Explain the owner’s choice, relevant code excerpts, paths, repository context, tool results and model output. Include Anthropic’s separate judgment role, existing chat, moderation and audio uses and customer-account terms. Avoid unconditional claims about all retention and training.

| Provider | Policy evidence checked December 24, 2026 | Decision for copy |
| --- | --- | --- |
| Google Gemini | [Paid terms](https://ai.google.dev/gemini-api/terms#paid-services) and [abuse monitoring](https://aistudio.google.com/docs/usage-policies#how-we-handle-data) | Give 55 days for prompts, context and outputs. Paid content does not improve general products. The abuse policy allows training specific to enforcement. Distinguish audio from explicit Gemini code reads. |
| xAI for Grok | [API security](https://docs.grok.com/developers/faq/security) and [business terms](https://x.ai/legal/terms-of-service-enterprise) | Name xAI once if either Grok ships. The default is 30 days for requests and responses, with no training without explicit permission. The terms name SpaceX Super Intelligence LLC. Match the account’s contracting entity in the subprocessor list. |
| Fireworks AI | [Data retention controls](https://docs.fireworks.ai/accounts/data-retention) and [inference storage](https://docs.fireworks.ai/guides/security_compliance/data_handling) | Ordinary inference discards content after completion except an account-only prompt cache for up to 24 hours and applicable abuse or legal exceptions. General foundation model training is excluded. Verify optional adaptation and storage settings. Keep non-Security chat distinct from GLM code reads. |

The current FAQ also promises every provider copy expires within 30 days after deletion. Correct that answer alongside the tables. Preserve CarlNotes’ own deletion and backup periods. Replace “Kept briefly” and “Not kept” with supported terms. Verify paid service, disabled sharing, recording and optional storage settings before publishing. Update visible last-updated dates at rollout and preserve original effective dates. Add no consent flow.

## Risks / Trade-offs

- **Existing Topic changes model** — Change the default only. The current platform model stays attached to each saved Topic and new Inspection.
- **Partial qualification changes the product** → Generate eligibility from the final reviewed list. Keep missing keys, capped checks and refusals visible in the report. Remove unsupported claims from release deltas before verification.
- **Repeated billing or leaked evidence** → Preserve reservations, sanitized attempt receipts, request redaction, placeholder substitution and one charge per attempt. Test safe errors, fallbacks and recovery.
- **Mixed mobile versions** → Exercise the two frozen response schemas against old and new selections. Confirm actual web, iOS and Android rendering and compare prices with server admission.
- **Stale cost data** → Keep the measured token mix and replay report with the change. Distinguish quoted cost, provider-billed cost and protected reserves.

## Migration Plan

1. Fetch main again before generation. Keep the shared enum, estimate and schema edits small. Use the next free Drizzle migration number after reconciling concurrent language changes. Record its final filename in the handoff. Planning allocates no number.
2. Leave the proxy and both OpenAI routes unchanged. Keep the existing four wire values.
3. Generate and replay the forward migration on an isolated database. The only operations change the default of `topic_repositories.inspection_model` and add nullable `inspections.platform_model` after the local lock timeout.
4. Verify that every existing selection and baseline survives. When an owner later changes a model, refuse incompatible checkpoints and protect the new baseline from late completions.
5. Preserve all stored recommendations, including custom choices. Test the installed Codex recommendation on GPT-6.2 Astra.
6. Roll out the clients and accurate trust copy with the eligible catalog. Document PostHog actions, outcomes, errors, traces, sanitized logs and usage measurements in `apps/docs/telemetry-coverage.md`. Verify preview, refusal, creation, fallback and scheduling on each supported path.
7. For rollback, disable new selections first. Restore the previous explicit default and stable routes while honoring existing pins. Retain read support for saved choices. Reverse only proven migration-owned changes through a reviewed forward repair. Never mass-convert later owner or admin choices.

## Implementation record

The two main checks before the migration and full gate both resolved to `22a53ab63bcc92362ea2567bd6dc0f2a1d090509`. No other migration or C#, Ruby or Vue edit reached main between those points. During the final check, main advanced to `83a6affb036da5953fc9124895aea66ab68eb12c`. The worktree fast-forwarded to include its eight scan scheduling paths. None of those paths overlaps the Inspection changes, model requests, schema or migration. Main then advanced to `efaa00c2`. The calendar changes left 0245 free. The work is isolated on `codex/expand-inspection-models`.

### Default result and replay

Both saved release reports list Opus 5.6 and Fable 5.2 alone. Each reports 413 receipts across the suites with a receipt counter. The Java breakdown is 292 full and 121 incremental. PHP reports 296 and 117. All independent checks passed. There are no unknown receipts or reported 5.5 recovery calls. The older ledgers do not carry enough per-attempt metadata to reconstruct individual retry or recovery counts. The two 39/39 and 97/97 mode scores come from the version 19 comparison, separate from the independent language controls.

At the same prompt version, the reference Fable reports at `50dc9a67` show [full](../../../../evals/results/scoped-reads/inspection-findings-anthropic-premium-full.json) at 39/39 issues and 96/97 labels, with freight-gateway Security the exception, and [incremental](../../../../evals/results/scoped-reads/inspection-findings-anthropic-premium-incremental.json) at 39/39 and 97/97. The Fable reports are historical controls. Only the Opus release reports supply the default proof.

The supplied recorder, copied under `logs/trial` and bound to Opus, produced 856 equal requests for 30 suites at PHP and on the final model-facing changes. The SHA-256 of both normalized streams is `67148e85ca0ece6bfa25d94db9bd345f1044f8215637a6448a8880b3f62e188e`. The nonce control stayed equal and the conditional, candidate, role and tool-schema mutations differed. The per-suite request and label digests are in `logs/reuse.tsv`. Three additional Rust cases have no counterpart in the paired reports. They add no evidence to the 39/39 score. We spent $0 on repeat default runs. No extra reliability rounds were triggered by a changed request.

### Calibration

Four settled full reads with no partial reports were available. Three were 141,314-byte Tech Stack reads with 4, 4 and 5 model calls. Their recorded read costs were $0.32, $0.36 and $0.38. The 500-cent floor applies after pricing. One 3,261,762-byte Performance read had 477 calls, of which 426 were finder calls. They used 882 uncached input, 32,343,043 cache reads, 2,194,788 cache writes and 191,702 output tokens. The largest prompt had 165,889 tokens. Fable judgments cost $1.935528. Architecture, field notes, ranking and titles totaled $2.847620. The read settled at $40.875760. Its separate outline and 30 chapters cost $8.792896. Speech, film and non-model charges were unavailable in this receipt sample.

| Reader | Finder replay, USD | Input-only error | Revised ratio | Revised absolute error |
|---|---:|---:|---:|---:|
| Fable | 36.091625 | 0% | 1.000 | 0% |
| Opus | 21.280117 | −15.2% | 0.590 | 0.07% |
| Astra | 42.560233 | −15.2% | 1.179 | 0.02% |
| Sol | 10.640058 | −15.2% | 0.295 | 0.07% |
| Carbon | 21.280117 | −15.2% | 0.590 | 0.07% |
| Both Groks | 21.713074 | −58.4% | 0.602 | 0.07% |
| GLM | 12.326618 | −48.8% | 0.342 | 0.14% |

The rates interpolate by subject size from the eight ordinary reports above to the large receipt. Each subject gets its own tier. Where no measured prompt exists, estimate the largest prompt from the observed size ratio. Both quoted and settled traffic count cache reads and writes once. A historical platform quote adjusts known chapter and outline receipts to the current writer. Security and customer receipts keep their own rates.

The stored $32.16 estimate for the large read was 21.3% below actual. Replaying the same scope with its complete history returns $40.88, within one cent. That tests historical scaling. A second independent large Performance receipt was unavailable, so the 15% prediction target remains unverified. Launching a fresh Inspection would violate the agreed scope.

### Release and rollout

The effective model order on Performance, Quality and Tech Stack is Claude Opus 5.6, Claude Fable 5.2, GPT-6.2 Astra, GPT-6.2 Sol. Security offers Opus alone. The four candidate bindings live only in the fixture proxy overlay. None may receive owner code. Google and Fireworks retain their existing uses. No new xAI subprocessor disclosure, model-specific consent or new component is necessary. Google’s standard paid-service monitoring period is now explicit. No privileged account-level retention exceptions were verified.

Migration `0245_pin_inspection_reader_and_default_opus.sql` uses a three-second lock timeout and contains no data changes. A new Inspection saves its platform model at admission. Older rows fall back to their Topic’s saved model. Rollback restores the previous default with no data rewrite.

The structural audit moved shared rules into versioned prompt fragments. The request comparison remained identical. Production prompt synchronization is outside this handoff. Until synchronized, the registry resolver checks variables and uses the matching bundled template on drift.

### Fixture results and spend

The trial proxy used the pinned LiteLLM image on a private loopback port. Its model inventory was checked before dispatch. The proxy ran with its own storage and credentials and stopped after the last fixture. The fixture servers rejected repository access. No paid candidate ran on Security.

The $60 ledger opened empty. It contains 561 attempts, $51.304665 settled and $2.850000 held, with no refused reservations. The combined $54.154665 leaves $5.845335. Each remaining Astra quote plus the largest $2.85 dispatch hold exceeds that balance. No reservation was cleared by hand. The table includes probe and retry charges in the actuals. The initial suite plan excludes probes, which had a $1 per-call hold. The Opus replay required no paid requests.

| Reader | Plan USD | Attempts | Settled USD | Held USD | Suites |
|---|---:|---:|---:|---:|---|
| gpt-6.3-astra | 33.37 | 288 | 27.423983 | 2.850000 | 11 pass, 2 fail, 3 budget, 1 held |
| gemini-4-carbon | 23.06 | 136 | 17.858158 | 0.000000 | 12 stopped, 4 pass, 1 fail |
| grok-4.7 | 18.05 | 0 | 0.000000 | 0.000000 | 17 key |
| grok-4.6 | 18.05 | 0 | 0.000000 | 0.000000 | 17 key |
| glm-5p3 | 16.18 | 137 | 6.022524 | 0.000000 | 12 stopped, 4 pass, 1 fail |

| Fixture | Astra | Carbon | Grok 4.7 | Grok 4.6 | GLM |
|---|---|---|---|---|---|
| full/tech-stack-python | pass 5/5 | stopped | key | key | stopped |
| full/orders-api | pass 6/6 | pass 6/6 | key | key | pass 6/6 |
| full/shop-monorepo | fail 5/7 | stopped | key | key | stopped |
| full/model-calls | pass 12/12 | pass 12/12 | key | key | fail 11/12 |
| full/worker-deploys | pass 5/5 | pass 5/5 | key | key | pass 5/5 |
| full/quality-store | pass 20/20 | fail 19/20 | key | key | pass 20/20 |
| full/tech-stack | pass 20/20 | pass 20/20 | key | key | pass 20/20 |
| full/freight-gateway/performance | pass 10/10 | stopped | key | key | stopped |
| full/freight-gateway/quality | fail 12/12 | stopped | key | key | stopped |
| full/tech-stack-go | pass 13/13 | stopped | key | key | stopped |
| full/order-fulfillment | budget | stopped | key | key | stopped |
| full/tech-stack-jvm | pass 8/8 | stopped | key | key | stopped |
| full/inventory-service | held | stopped | key | key | stopped |
| full/recipe-marketplace | budget | stopped | key | key | stopped |
| full/tech-stack-php | pass 8/8 | stopped | key | key | stopped |
| full/parcel-tracker | budget | stopped | key | key | stopped |
| full/tech-stack-rust | pass 7/7 | stopped | key | key | stopped |

- **Pass** means the fixture met its own bar and its finder matched the exact public deployment. All completed runs ended `finished` with zero other-model calls on the reader. Fable 5.2 handled judgment. A result here is a full-mode fixture score. It cannot substitute for either default gate.
- **Fail** covers a score miss or another breached limit. Astra missed `hashSessionToken` and flagged the clean `loadWishlistLines` in shop-monorepo. Go Quality found every labelled unit but produced four unlabelled findings where two are allowed. Both failures affect findings. Retain the existing 6.2 deployment, labels and Codex recommendations.
- **Held** means inventory-service stopped on a SQLite error. Its unresolved Astra reservation still counts. **Budget** means the remaining plan and hold no longer fit together.
- **Stopped** means a prior required fixture failed for that model. Gemini missed `recordReturn` in quality-store. GLM missed `summarize` in model-calls. Both completed all three core kinds and both controls. Their remaining fixtures could not change admission. Two runners overlapped on Gemini model-calls. Both scored 12/12. Only one fixture counts, and all 51 attempts and $5.641634 count against spend. The overlapping run’s partial receipt check was inconclusive. The final ledger confirms the model for every settled reader call.
- **Key** means `INSPECTION_XAI_API_KEY` was unavailable. Both Grok probes and all 17 suites per version are unrun. No other credential was substituted.

Astra, Carbon and GLM returned valid ordered tool calls with fenced synthetic results and a strict final object. The second Astra probe returned a redacted thinking block. The fixture receipts recorded cached usage, while the short Astra probe itself showed no cache hit. Neither private reasoning nor input text is needed to verify identity. The Grok threshold and effort checks are configuration and arithmetic tests only.

The local supporting files are `logs/quote.json`, `logs/expand-inspection-models.sqlite`, `logs/detail.md`, `logs/probe.log`, `logs/probe2.log` and the individual fixture JSON reports. The one-file handoff includes the quote and settlement rows so it can be read without those local files.
