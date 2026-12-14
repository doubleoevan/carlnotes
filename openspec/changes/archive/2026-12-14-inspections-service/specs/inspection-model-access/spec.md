## ADDED Requirements

### Requirement: Every kind that offers GPT-6.2 Astra completes on it

Performance, Quality, and Tech Stack SHALL complete their finding passes on GPT-6.2 Astra, the platform's premium OpenAI
model. The inspection findings eval SHALL run those kinds' fixtures on a chosen platform model and SHALL record how each
pass ended, so a refusal shows by name. The podcast episode's chapter calls SHALL send a strict output schema whose
optional keys are required and nullable, and SHALL parse a null key as absent.

#### Scenario: The eval runs the premium OpenAI model

- **WHEN** the inspection findings eval runs its Performance, Quality, and Tech Stack fixtures on `openaiPremium`
- **THEN** every pass ends without a refusal, every model call names `gpt-6.2-astra`, and the result is saved apart
  from the default model's result

#### Scenario: The podcast episode's script on an OpenAI route

- **GIVEN** an Inspection on GPT-6.2 Astra whose chapter draft has a turn's optional `style`
- **WHEN** its podcast episode's chapter call is sent
- **THEN** the schema is strict with every key required, OpenAI accepts it, and a turn sent with a null style has
  no style in the draft

#### Scenario: A refusal ends the pass by name

- **GIVEN** a finding pass on GPT-6.2 Astra whose turn the model refuses
- **WHEN** the pass reads the turn
- **THEN** the session ends as a refusal, and no refused text is stored as an Inspection Finding

### Requirement: OpenAI inspection calls are charged at OpenAI's long-context prices past 272K input tokens

Every `litellm-config.yaml` route on an OpenAI inspection model SHALL name OpenAI's long-context prices: $16, $0.80,
$20, and $60 a million input, cached, cache write, and output tokens for GPT-6.2 Astra, and $4, $0.20, $5, and $15 for
GPT-6.2 Sol. A platform call whose prompt, with its cache reads and writes, passes 272,000 tokens SHALL be charged
every token at those prices in its cost, its pass's spend, and its owner's monthly spend.

#### Scenario: A route without long-context prices charges one set

- **GIVEN** a route whose model info names no long-context price
- **WHEN** a call on it of any size is recorded
- **THEN** every token is at the route's one set of prices

#### Scenario: A long call is charged at the long-context prices

- **GIVEN** a GPT-6.2 Astra finder call with 20,000 uncached input tokens, 280,000 cache read tokens, and 2,000 output
  tokens
- **WHEN** its cost is recorded
- **THEN** it is $0.664, every token at the long-context prices, where the short-context prices would charge $0.352

#### Scenario: A call at the threshold keeps the short-context prices

- **GIVEN** a GPT-6.2 Sol finder call whose uncached input, cache reads, and cache writes add up to 272,000 tokens
- **WHEN** its cost is recorded
- **THEN** every token is at the short-context prices

#### Scenario: A Claude call has no long-context price

- **GIVEN** a Claude Fable 5.2 finder call with a 300,000 token prompt
- **WHEN** its cost is recorded
- **THEN** every token is at the route's one set of prices

### Requirement: An OpenAI model's default estimate prices the bytes past 272K tokens at its long-context ratio

The default estimate for an OpenAI model SHALL price the inspectable bytes up to 1,088,000, 272,000 tokens at four
bytes a token, at the model's short-context ratio against Claude Fable 5.2, and the bytes past them at its
long-context ratio: 2 for GPT-6.2 Astra and 0.5 for GPT-6.2 Sol. A Claude model's long-context ratio SHALL equal its
short-context ratio.

#### Scenario: A large read's estimate prices its long context

- **GIVEN** a Performance Topic with no succeeded Inspection whose pick holds 2,000,000 inspectable bytes
- **WHEN** an owner chooses GPT-6.2 Astra
- **THEN** the estimate is 4,395 cents: 900 cents, 1,088,000 bytes at 1,200 cents a megabyte, and 912,000 bytes at
  twice that, where Claude Fable 5.2 shows 3,300 cents

#### Scenario: The configuration and the estimate share the threshold

- **WHEN** a route on an `openai/` inspection model lacks a long-context price, or names a threshold other than 272K
- **THEN** the configuration test fails
