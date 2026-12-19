## ADDED Requirements

### Requirement: A findings eval on another default keeps the badge result

`bun run eval:inspection-findings` without `--inspection-model` SHALL record the model it ran on. A run whose model is
not the evaluated default, as on a development server, SHALL save its result under that model's name, so
`evals/results/inspection-findings.json` keeps the evaluated default's result.

#### Scenario: A development run saves under its model's name

- **GIVEN** a server whose `DEFAULT_INSPECTION_MODEL` is `anthropicStandard`
- **WHEN** the findings eval runs without `--inspection-model`
- **THEN** its result names `anthropicStandard` as its model and saves as
  `evals/results/inspection-findings-anthropic-standard.json`
- **AND** `evals/results/inspection-findings.json` is unchanged
