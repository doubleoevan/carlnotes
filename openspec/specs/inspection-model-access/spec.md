# inspection-model-access Specification

## Purpose
Let enterprise owners use a tested provider account with verifiable routing, explicit costs and recoverable failures.

## Requirements

### Requirement: Only an owner can manage provider access

The billing owner SHALL connect, change, rotate or remove Anthropic or OpenAI API keys, Bedrock roles or access keys, or Vertex service accounts. Connect SHALL test credentials with minimal synthetic calls per role before saving. Credentials SHALL never be returned, logged or passed to model text, clients, sandbox or workflow history.

#### Scenario: Provider verification matrix

- **WHEN** each of the four providers connects with valid and invalid credentials
- **THEN** show the verified account’s reachable models after one probe per role and persist no failed credential

#### Scenario: Member attempt

- **WHEN** a non-owner requests a credential or changes a model or spend limit
- **THEN** deny the operation without exposing values

#### Scenario: Audit

- **WHEN** the owner changes access or selection
- **THEN** record actor, time, action, provider and model references without secret material

### Requirement: Selection requires both access and evidence

Each built kind SHALL default to the recommended reachable model with a current passing evaluation for that provider and version. Present untested reachable models disabled as “Not tested yet”. Reject arbitrary IDs and unsupported high effort. Recheck capability and reachability after changes.

#### Scenario: No passing option

- **WHEN** OpenAI connects but no candidate passed
- **THEN** keep the connection inactive for execution and show disabled models

#### Scenario: A model disappears

- **WHEN** a provider removes an enabled version
- **THEN** flag it, block new calls and preserve its history without silent substitution

### Requirement: Every role respects the payer

Every inspection SHALL identify payer, provider, model and credential version. The system SHALL route customer calls through LiteLLM using that account’s credentials per request. Use high for full reads and scripts, xhigh for incremental, accuracy, rechecks and fix guidance. Only unsupported xhigh falls back to high. Owners cannot set effort.

#### Scenario: Provider matrix

- **WHEN** an inspection exercises each role, auxiliary call, batch and retry for each provider
- **THEN** use only that customer’s account and tested model, with the required effort

#### Scenario: Simultaneous accounts

- **WHEN** two tenants request the same model at once
- **THEN** isolate billing, credentials, caches and results

#### Scenario: Failed key

- **WHEN** a provider reports revocation, credit exhaustion or disabled access
- **THEN** preserve progress, send the safe access notice once, publish available or paid work and allow further calls only with restored access on the authorized payer

#### Scenario: Transient rate limiting

- **WHEN** the owner’s key is temporarily rate limited
- **THEN** apply bounded retries and the timed outage policy without switching credentials or payer

### Requirement: Spend stays with the responsible payer

Owners SHALL see estimated and actual model cost and set a monthly customer model limit. The system SHALL pause dispatch before exceeding the limit and keep sandbox, speech and film spend on the platform budget.

#### Scenario: Competing starts

- **WHEN** two pending inspections together exceed the available model allowance
- **THEN** reserve atomically and pause the one that cannot fit

#### Scenario: Plan switch

- **WHEN** an owner changes payer with unfinished work
- **THEN** retain all content and require confirmation of the new estimate before changing the payer

### Requirement: Security calls resolve only to allowed models

Every Security model call that reads code, findings or their derivatives SHALL resolve to a Claude Opus model. This
covers the full and incremental finding passes, the architecture read, accuracy checks, rechecks, ranking, titles,
field notes, fix guidance and the podcast episode script. A call that resolves to any other model SHALL fail before
sending any request body.

#### Scenario: Speech and the film

- **WHEN** a Security podcast episode's finished script is voiced and its film rendered
- **THEN** use the platform speech route and the film render, which read no code or findings, with a script that holds
  no secret values or exploit detail

#### Scenario: Each role on the platform payer

- **WHEN** a platform-paid Security inspection runs every role, retry and fallback
- **THEN** each role starts on Claude Opus 5.6 and only the existing Opus recovery policy can retry on 5.5
- **AND** no role uses Fable, Haiku, OpenAI or any newly offered provider

#### Scenario: Each role on an own key

- **WHEN** a customer-paid Security inspection runs every role on an Anthropic, Bedrock or Vertex account
- **THEN** each call uses that account's Opus model with Security evidence for that provider, context and version

#### Scenario: A misrouted call

- **WHEN** a Security call would resolve to a model outside the allowlist
- **THEN** throw before dispatch, record no model call and fail the step without platform fallback

### Requirement: Chat on a Security Topic stays on Claude Opus

Carl's replies on Security Topics SHALL use Claude Opus in private chat, the podcast player and Topic chat rooms.
Platform-paid turns SHALL reserve and charge at the prices of `health-inspection-security-chat`. Customer-paid turns
SHALL use the owner's tested Opus grant and rates. Neither route SHALL embed the question or Inspection Findings
or request a Suggested Reply.

#### Scenario: A question on a Security Topic

- **WHEN** a member asks Carl a question on a platform-paid Security Topic
- **THEN** the reply names `health-inspection-security-chat`, its issues rank by exact terms with no embedding call,
  and the turn's cost uses Claude Opus prices

#### Scenario: No suggested reply

- **WHEN** Carl's reply on a Security Topic ends
- **THEN** write no suggested reply and make no call for one

#### Scenario: A spoken reply

- **WHEN** a member listens to Carl's reply on a Security Topic
- **THEN** voice its finished text on the platform speech route, as a Security podcast episode's script is voiced

#### Scenario: Another inspection kind

- **WHEN** a member asks Carl a question on a platform-paid Performance Topic
- **THEN** the reply runs on `chat-model` and its question and issues are embedded as before

#### Scenario: Security on an eligible customer account

- **WHEN** a member asks about a customer-paid Security Topic on Anthropic, Bedrock or Vertex
- **THEN** the turn uses the same reachable Opus model with passing Security evidence that an Inspection would use
- **AND** the platform Security alias receives no request

#### Scenario: Security has no eligible customer model

- **WHEN** the owner uses OpenAI or the connected account has no eligible Opus model
- **THEN** refuse the turn before sending any content, even if the platform offers Opus

### Requirement: The platform offers Opus alone for Security

For Security, web and mobile SHALL show only models allowed for Security. Today the sole choice is Claude Opus 5.6. Retain the restriction text. Preview and create SHALL refuse every other choice with status 400 before writing anything or dispatching a call.

#### Scenario: An owner opens the Security select

- **WHEN** the owner picks Security on either client
- **THEN** only Claude Opus 5.6 appears and is selected
- **AND** no unavailable option is listed, even as disabled

#### Scenario: A client submits another model

- **WHEN** a Security preview or create names any model outside the Security allowlist
- **THEN** return 400 without substituting Opus, saving a Topic or making a model call

#### Scenario: A request names Fable

- **WHEN** a Security preview or create names `anthropicPremium`
- **THEN** refuse it and write nothing

#### Scenario: A request names an OpenAI model

- **WHEN** a Security preview or create names `openaiPremium` or `openaiStandard`
- **THEN** refuse it and write nothing

#### Scenario: Switching back

- **WHEN** the owner picks Security and then Performance, Quality or Tech Stack in the dialog
- **THEN** the earlier eligible choice and its estimate return even after a Security preview or refusal

### Requirement: Own keys serve Security on Anthropic, Bedrock and Vertex

A customer-paid Security inspection SHALL use the owner's selected model when it is an allowed Opus model, otherwise
the account's recommended reachable Opus model with passing Security evidence. The preview SHALL name the model. An
OpenAI connection, or an account with no such model, SHALL refuse Security with no platform fallback.

#### Scenario: An OpenAI connection

- **WHEN** an owner paying with an OpenAI key previews Security
- **THEN** refuse with “Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account.”

#### Scenario: A Fable selection on Bedrock

- **WHEN** the owner selected Fable on Bedrock and the account reaches Opus with passing Security evidence
- **THEN** the preview names Opus on that account and every Security call uses it

#### Scenario: Access lost mid-schedule

- **WHEN** a running Security inspection's own key no longer reaches its pinned Opus model
- **THEN** stop paid calls, email the reason once, retain any report due and never substitute a platform model

#### Scenario: A scheduled start without an allowed model

- **WHEN** a scheduled Security start finds no allowed model on the owner's account
- **THEN** no run starts and no platform model runs, and the next scheduled read tries again

### Requirement: The dialog turns Security off for an own key without Opus

The new inspection dialog SHALL show an own key's Security refusal as a toast, turn Security off in its kind picker
without “(soon)” until the dialog closes, and preview Performance in its place with the same repository and workspaces.

#### Scenario: Security picked on an OpenAI key

- **WHEN** an owner paying with an OpenAI key picks Security after a Performance estimate
- **THEN** the dialog toasts “Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account.”
- **AND** it lists Security as “Security” but turned off, and shows a new Performance estimate

### Requirement: Admins cannot widen the Security allowlist

The admin model inventory SHALL refuse to recommend or verify a Security execution model outside the allowlist, and no
setting, environment value or LiteLLM alias SHALL route a Security role to another model.

#### Scenario: An admin recommends a Fable evaluation

- **WHEN** an admin recommends a passing Fable execution model for Security
- **THEN** refuse the change and keep the previous recommendation

#### Scenario: An alias drift

- **WHEN** a Security LiteLLM alias names a model outside the allowlist
- **THEN** the configuration test fails, and a Security call whose alias the proxy reports as another model refuses to
  dispatch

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

- **GIVEN** a released Astra finder call with 20,000 uncached input tokens, 280,000 cache read tokens, and 2,000 output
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

### Requirement: The inspection payer determines every chat model call

For a customer-paid inspection Topic, Carl SHALL use LiteLLM with the billing owner's credentials per request and
the reachable model with current passing evidence selected for that kind. The turn SHALL keep its provider, model
and credential version across steps. This includes private, spoken, player and room turns. Room text moderation SHALL follow the Topic payer for every post. Speech, transcription and OpenAI image moderation SHALL remain on the platform.

#### Scenario: Four providers serve the owner's chosen model

- **GIVEN** a Performance, Code Quality or Tech Stack Topic on each of Anthropic, OpenAI, Bedrock and Vertex
- **WHEN** an authorized member asks by typing, speaking, using the podcast player or addressing Carl in the Topic's chat room
- **THEN** every model request for that turn except speech, transcription and image moderation goes only to that owner's tested deployment
- **AND** the member's own provider settings and the repository's visibility have no effect on routing

#### Scenario: Two owners use the same model

- **WHEN** two owners' Topics receive simultaneous questions for the same provider and model
- **THEN** each request uses its own owner's credentials and only that owner's allowance and results

#### Scenario: A grant becomes unusable

- **WHEN** the key is missing, stale or revoked, the model loses its evidence, or the payer or credential version changes during a turn
- **THEN** stop before the next dispatch without selecting another model, account or platform route
- **AND** a later turn resolves the owner's current access afresh

#### Scenario: A provider rejects the key

- **WHEN** the provider refuses a request due to a revoked key, exhausted credit, disabled access or a rate limit
- **THEN** end the turn with the existing chat failure response and make no fallback call
- **AND** no chat error starts an Inspection recovery workflow or emails an Inspection pause notice

### Requirement: Customer chat shares the owner's monthly model limit

Customer chat SHALL bill the owner's provider. Each attempt SHALL reserve its bounded cost against the same monthly
customer model limit as Inspections before dispatch. Committed spend and outstanding reservations SHALL count
together. Each attempt SHALL record its payer, provider, model, credential version, status, usage and cost when
known, without credentials, prompts or answers.

#### Scenario: An Inspection competes with chat

- **GIVEN** an owner has 80 cents available and a chat attempt and an Inspection each need 60 cents
- **WHEN** both reserve concurrently
- **THEN** only one proceeds and the other sends no model request
- **AND** the same rule applies to two concurrent chat attempts

#### Scenario: A member asks after publication

- **WHEN** the member's turn completes while no Inspection is running
- **THEN** charge the owner at the grant's rates once, preserving the past Inspection's cost and the member's chat history
- **AND** neither the member nor the owner pays a second platform generation charge

#### Scenario: A rejected or interrupted call

- **WHEN** a dispatched request fails or the stream ends early
- **THEN** retain the attempt, settle any reported usage and release the unused hold for a confirmed outcome
- **AND** an uncertain charge stays reserved until resolved, including across a UTC month boundary

#### Scenario: Usage arrives twice

- **WHEN** settlement repeats for the same provider receipt
- **THEN** the original attempt accounts for that charge exactly once

### Requirement: Repeated model failures pause spending

Across all kinds, three consecutive logical steps exhausting transient model retries SHALL pause all new paid work for that Inspection. Include provider and LiteLLM outages and owner-key throttling. Save progress and wait using durable workflow timers with backoff for at most one hour. An outage that starts after new model responses SHALL get an hour of its own. Release activity capacity during waits. Prefer free health checks. When unavailable, resume the next real step as the probe after each wait. A successful step resets the streak. While files are read or judged side by side, count the steps of each file alone.

#### Scenario: No free check

- **WHEN** the route lacks a free health check
- **THEN** resume one pending step after each wait, with no charge on confirmed failure
- **AND** commit a success once, resume other work and issue no synthetic request

#### Scenario: A provider recovers after ten minutes

- **WHEN** a ten-minute outage spans multiple exhausted steps
- **THEN** make no paid calls while waiting, recover the checkpoint and stored reports and finish outstanding work once
- **AND** clear any resolved gaps and preserve the original payer and Budget

#### Scenario: An outage persists

- **WHEN** the provider remains down at the one-hour deadline
- **THEN** publish the available report as partial with the outage reason, including a paid read with zero verified issues
- **AND** skip further billable calls and retain any outstanding settlement obligation

#### Scenario: A worker restarts while paused

- **WHEN** the worker restarts after 40 minutes of an outage
- **THEN** the same deadline applies and no second wait or charge starts

#### Scenario: An owner stops the wait

- **WHEN** a stop arrives during an outage
- **THEN** end the finding pass promptly, finish independent report work and publish available evidence without another paid probe or waiting for the next timer

#### Scenario: Budget exhaustion

- **WHEN** the pass reaches its Budget while handling a transient failure
- **THEN** end at Budget without starting or extending an outage wait

#### Scenario: Permanent rejection

- **WHEN** a request fails validation
- **THEN** do not apply transient retries or enter a provider outage timer for that rejection

#### Scenario: Refused access or missing credit

- **WHEN** the provider refuses the account's access, or the account has no credit left
- **THEN** wait as in a provider outage, for at most one hour

#### Scenario: The provider fails again after new responses

- **WHEN** the provider answers new requests after an outage and goes down again
- **THEN** wait for at most one hour from the start of the second outage
- **AND** keep the first deadline if no request was answered in between

#### Scenario: One incident meets several open files

- **WHEN** a short incident fails the open requests of eight files once each
- **THEN** send each request again without pausing the Inspection

### Requirement: One evaluated default applies to Performance, Quality and Tech Stack

Performance, Quality and Tech Stack SHALL default to Claude Opus 5.6 (`anthropicStandard`) in both modes only if both
matched Opus 5.6 reads with Fable 5.2 guidance and rechecks independently retain 39/39 planted issues and 97/97 labels at finding prompt version 19 with all
integrity checks passing. Otherwise keep Claude Fable (`anthropicPremium`) for all three.

#### Scenario: Resolve the platform default and preserve saved choices

- **WHEN** the server resolves the reader for an Inspection
- **THEN** A server whose
  `DEFAULT_INSPECTION_MODEL` setting names an eligible inspection model SHALL use that model as the default of all three kinds
  instead.
- **AND** Use only the released platform readers for discovery.
- **AND** Production leaves the setting unset, and development sets `anthropicStandard`.
- **AND** Preserve Fable in the picker,
  later explicit choices, title routes, connected providers and Security’s Opus restriction.

#### Scenario: Opus retains all detections and labels

- **WHEN** both full and incremental comparisons pass the Opus gate
- **THEN** web and mobile preselect Opus for new Performance, Quality and Tech Stack Topics and the API resolves omitted
  choices to Opus
- **AND** preview, creation, automatic starts and actual model routing agree with the resolved choice

#### Scenario: Opus misses any label or issue

- **WHEN** either Opus mode scores 38 of 39 planted issues, 96 of 97 graded labels or has an invalid run
- **THEN** all three kinds continue to default to Fable in both modes even if Opus costs less or passes a lower
  historical threshold

#### Scenario: Fable remains available

- **WHEN** the default is Opus and the owner selects Fable after migration
- **THEN** retain Fable in the picker, estimate and finding pass without converting the saved selection
- **AND** returning from Security preserves the owner’s explicit selection

#### Scenario: Changing the default affects pricing

- **WHEN** a source inspection has no saved model
- **THEN** price the variable work using the kind’s resolved default and the script using its own serving model
- **AND** preserve the platform minimum, non-model costs and protected finishing funds

#### Scenario: Existing platform Topics migrate once

- **WHEN** the schema migration runs once
- **THEN** change the default for future inserts without updating any existing Topic, recommendation or baseline

#### Scenario: Existing Topics keep their saved models

- **WHEN** the default changes to Opus
- **THEN** use Opus only for new Topics that omit the reader choice
- **AND** preserve every saved selection, baseline, active Inspection, customer grant and historical receipt
- **AND** let scheduled and manual reads continue on the saved model

#### Scenario: Title routing survives a switch

- **WHEN** an eligible kind changes reader from Fable to Opus in either mode
- **THEN** the finding-title calls keep their existing route and price, and Security continues to use its restricted
  title route

#### Scenario: Tech Stack uses the evaluated default

- **WHEN** no model is specified for a full or incremental Tech Stack read
- **THEN** bind package ranking and architecture to the winning model and price their work independently of the script
- **AND** account for the minimum once without multiplying the local package scan by a source-file rate

#### Scenario: A server setting names the default

- **GIVEN** a server whose `DEFAULT_INSPECTION_MODEL` is `anthropicStandard`
- **WHEN** a Performance, Quality or Tech Stack Topic has no saved model
- **THEN** the preview, the creation, the estimates, the worker's model calls and the podcast episode script resolve to
  Claude Opus
- **AND** the preview, the workspace picker's read and a platform short refusal name the default, so web and mobile
  preselect it and estimate a pick as the server does

#### Scenario: An explicit Fable choice still reads on Fable

- **GIVEN** a server whose `DEFAULT_INSPECTION_MODEL` is `anthropicStandard`
- **WHEN** an owner saves Fable for a Topic, or an eval names Fable
- **THEN** its reads run on Fable, and its podcast episode script follows the server's default

#### Scenario: An unset setting keeps the evaluated default

- **WHEN** `DEFAULT_INSPECTION_MODEL` is unset or empty
- **THEN** after both modes pass, Performance, Quality and Tech Stack use Claude Opus 5.6 for omitted choices and platform scripts
- **AND** the database default, preview, create, estimates, scheduled starts and both clients agree

#### Scenario: A setting that names no inspection model fails

- **WHEN** `DEFAULT_INSPECTION_MODEL` names something other than an inspection model
- **THEN** the api's preview and creation and the worker's activity throw an error that names the setting
- **AND** the same rule excludes a candidate withheld from release or requiring an explicit owner choice

### Requirement: The AI model select offers released readers in one order

Web and mobile SHALL use the existing AI model select for Performance, Quality and Tech Stack in New inspection, Edit
inspection and the Inspect window. Offer only released platform models in the order below. The API SHALL enforce the
same availability. Preserve the existing customer credential options.

#### Scenario: An owner compares the released models

- **WHEN** an owner compares models on either client for each of the three kinds
- **THEN** show Claude Opus 5.6, Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol in that order
- **AND** start on the server default for a new Inspection and the saved value in Edit inspection and reprice the
  selection immediately

#### Scenario: A candidate has no passing result

- **WHEN** a new provider’s candidate fails, lacks a key, reaches the spending cap or has incomplete evidence
- **THEN** omit it from the choices, direct requests and fallbacks and keep the relative order of the remaining models
- **AND** keep GPT-6.2 Astra when a replacement misses a planted issue, makes a wrong finding or gives a broken fix

#### Scenario: An owner edits a platform reader
- **WHEN** the owner opens Edit inspection from either page on web or mobile
- **THEN** show the same select directly below the estimate with the same spacing, options and labels as New inspection,
  including a repository with no workspaces
- **AND** keep Security on Claude Opus alone and hide the select when a customer connection supplies the model

#### Scenario: A caller attempts a restricted save
- **WHEN** a non-owner, a customer using their own key, or a caller requesting an unavailable model submits a model
  change
- **THEN** refuse the write and preserve the saved model and paths
- **AND** a non-owner's choice in the Inspect window counts for the Inspection that they start and saves nothing

#### Scenario: An existing Inspection changes model
- **WHEN** the owner saves any allowed model and reloads the form
- **THEN** show that model and its estimate, keep findings, history, schedule and pause state and start no Inspection
- **AND** keep an active read on its pinned model through retries and completion

### Requirement: Each released reader completes all three kinds

Each candidate, including an upgrade to a released model, SHALL meet the findings eval’s own bar for Performance, Quality and Tech Stack. Every pass must finish without refusal. Each finding call must identify the chosen deployment. Keep evidence by model apart from the default result. The podcast episode’s OpenAI chapter schema SHALL require nullable optional fields and treat null as absent.

#### Scenario: The eval runs an eligible model

- **WHEN** the fixtures run for Astra 6.3, Gemini 4 Carbon, Grok 4.7, Grok 4.6 or GLM 5.3
- **THEN** check each candidate independently and reject fallback, another model, a missing identity or an incomplete pass as evidence for that reader
- **AND** keep Fable judgments separate from the chosen reader’s finding calls

#### Scenario: The podcast episode's script on an OpenAI route

- **WHEN** a chapter draft has an optional style on an OpenAI route
- **THEN** send a strict schema with all keys required and parse a null style as absent

#### Scenario: A refusal ends the pass by name

- **WHEN** a finding pass receives a refusal
- **THEN** record the refusal by name and store none of the refused text as an Inspection Finding

### Requirement: Fallback keeps the original provider

Retry and fallback SHALL preserve the provider of that role, its payer, and any customer grant. A missing alternate SHALL follow existing retry, pause, resume and gap reporting rules without a new provider. Keep Opus recovery and decision routing independent.

#### Scenario: An alternate exists

- **WHEN** a platform reader exhausts retries and a fallback is allowed
- **THEN** pair only Fable with Opus, Astra with Sol or Grok 4.7 with Grok 4.6, in either direction within an eligible pair
- **AND** name and charge the serving model and preserve completed steps

#### Scenario: No approved alternate exists

- **WHEN** the reader is Gemini, GLM or the only released Grok
- **THEN** make no alternate dispatch, including for titles or a resumed call

### Requirement: A model’s rate schedule applies to the entire request

Every released route SHALL supply four prices per applicable tier. Count uncached input, cache reads and cache writes exactly once toward the prompt threshold. Use one tier for the entire request and all spend records. Prices below are dollars per million tokens in input, cached input, cache write and output order.

#### Scenario: Both Grok fixtures cross the boundary

- **WHEN** either Grok receives 199,999 prompt tokens
- **THEN** apply $2, $0.50, $2 and $6
- **AND** at exactly 200,000 or more apply $4, $1, $4 and $12 to every token, including output

#### Scenario: A model has one price at every length

- **WHEN** Gemini or GLM accepts a request of any supported length
- **THEN** use $4, $0.20, $5 and $20 for Gemini from rollout and $1.40, $0.26, $1.40 and $4.40 for GLM

#### Scenario: A rate or boundary is missing

- **WHEN** any model route omits one component, uses the wrong boundary or has a mismatched rate
- **THEN** reject the configuration before release and never treat an absent price as zero

### Requirement: The estimate uses the reader’s observed token mix

Estimates SHALL price each projected session using measured uncached input, cache reads, writes and output. Match each model’s own boundary. Use the measured size projection when the plan lacks session sizes. Preserve separate script and fixed charges.

#### Scenario: Several short sessions

- **WHEN** two Astra sessions each have 800,000 bytes of input at four bytes per token
- **THEN** price both as short sessions, independently of the sum

#### Scenario: A large read includes cache hits

- **WHEN** a cached session reaches 200,000 prompt tokens
- **THEN** estimate Grok at its higher rates and Astra at its short rates
- **AND** for Astra and Sol use long rates only above 272,000 tokens

### Requirement: Use the existing flow for every unqualified model

Carl SHALL preserve the existing selection and admission checks for new and saved Topics and run shared reads only on a model qualified for both roles. Preserve provider boundaries and the Opus requirement for Security.

#### Scenario: No shared reader has passed
- **WHEN** a supported model has no passing shared-read run
- **THEN** quote and run its ordinary Inspection without changing or blocking the saved choice

### Requirement: Skill reviews respect the decision model and payer
Each entry review SHALL count as analysis on the authorized decision model for that kind and payer. Only a platform model qualified for both reading and analysis may use file notes. Other models, customer credentials and pinned ordinary sessions SHALL keep the ordinary finder and receive the same eligible advice, reviews and reports.

#### Scenario: A connected provider
- **WHEN** a customer starts an Inspection with a verified connection, even one serving the qualified model
- **THEN** keep calls, retries, prices and charges on the authorized connection and provide no file notes

#### Scenario: A Security review
- **WHEN** a Security entry needs a review or fallback
- **THEN** enforce the existing Security aliases, Opus deployment and response checks on every attempt and withhold the request on an invalid route

#### Scenario: An experimental analyzer
- **WHEN** the Skills evaluation compares Sonnet on synthetic inputs
- **THEN** confine that override to non-Security fixtures, with no change to production eligibility, defaults, saved choices or access

### Requirement: A running read keeps its model

An Inspection SHALL end on the model that it started with, also after a save during the read, a restart or a resume, as
long as its key still works. A complete result SHALL become the baseline of the next read, whatever model was saved
meanwhile. The next read SHALL use the model that was saved last. Security SHALL stay on Opus.

#### Scenario: A save during a read

- **WHEN** an owner saves Fable while a full read runs on Opus
- **THEN** the read ends on Opus and stores the baseline
- **AND** the next read is incremental on Fable when an incremental read would come next

#### Scenario: A paused read resumes

- **WHEN** a read pauses, the owner saves another model and the read resumes
- **THEN** it goes on with the model that it started with, and the save changes only the read after it

#### Scenario: An own key's model changes during a read

- **WHEN** a customer selects another model on the same connection while a read runs
- **THEN** the read ends on the model that it started with, and the next read uses the new one

#### Scenario: The key itself is replaced during a read

- **WHEN** a customer connects another provider or key while a read runs, so that the old key is gone
- **THEN** the read ends as it does today when its key is lost, its baseline stays, and the next read is incremental on
  the new model when an incremental read would come next

#### Scenario: Security

- **WHEN** any client tries to save another model than Opus on a Security Topic
- **THEN** the save is refused as before
