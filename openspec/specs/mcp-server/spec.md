# mcp-server Specification

## Purpose
Expose authorized CarlNotes research and account actions to AI clients through MCP, with stable tool contracts, OAuth, MCP views, and explicit privacy boundaries.

## Requirements

### Requirement: One MCP server serves the feed over streamable HTTP
The api SHALL serve a Model Context Protocol server over streamable HTTP at `/mcp`, in the same process and origin as
the app, using the official v2 MCP server SDK, `@modelcontextprotocol/server`, through its web-standard transport
inside a Hono route.

#### Scenario: Transport and tool inventory

- **WHEN** an MCP client sends a request
- **THEN** The server SHALL run stateless. Each request builds its own server and transport bound to the resolved
  caller, and no session id is issued. The tool list SHALL be the same for every caller. Identity changes what a call
  returns, never which tools exist. The tools SHALL be the four reads `list_topics`, `read_topic_feed`,
  `search_topic_findings`, and `search`, the five per-user writes `mark_finding_consumed`, `rate_finding`,
  `send_finding_feedback`, `bookmark_finding`, and `follow_topic`, the three Topic Tools `edit_topic`,
  `suggest_sources`, and `create_topic`, the additive Personal sources write `send_to_topic` and read `suggest_topics`,
  the list `read_updates`, the Scan tools `start_scan`, `read_scan_status`, and `stop_scan`, and the read
  `read_topic_context`.

#### Scenario: An anonymous client initializes and lists tools
- **WHEN** a client with no credentials sends an initialize request and then a tools list request to `/mcp`
- **THEN** both succeed, and the tool list names the four read tools, the five per-user writes with
  `send_finding_feedback`, the three Topic Tools, `send_to_topic`, `suggest_topics`, `read_updates`, `start_scan`,
  `read_scan_status`, `stop_scan`, and `read_topic_context`, and no `update_topic_prompt`, `update_topic_fields`,
  `add_source`, or `remove_source`

#### Scenario: The tool list does not change with identity
- **WHEN** an authenticated client lists tools
- **THEN** it receives the same tools an anonymous client does, in the same order

### Requirement: A topic-bound route runs the same handler
The api SHALL serve `/mcp/t/<topicId>` through the same handler as `/mcp`, with the path's Topic bound for the connection.

#### Scenario: Use the bound Topic

- **WHEN** an MCP client calls a tool through the Topic-bound endpoint
- **THEN** On the bound route every tool's `topic_id` argument SHALL be optional and default to the bound Topic, the two draft tools that take no `topic_id` SHALL behave as they do on `/mcp`, `list_topics` SHALL return that Topic alone, and a call naming a different Topic SHALL be rejected with a message. The path segment SHALL be the topic id, the same identifier the topic page and its RSS feed use.

#### Scenario: A bound connection reads without naming the Topic
- **WHEN** a client connected to `/mcp/t/<id>` calls the feed read with no `topic_id`
- **THEN** it receives that Topic's feed

#### Scenario: A bound connection cannot reach another Topic
- **WHEN** a client connected to `/mcp/t/<id>` calls any tool with a different `topic_id`
- **THEN** the call is rejected with a message saying this server is bound to one Topic, and nothing is read or written

#### Scenario: A bound private Topic reads as missing to a visitor
- **WHEN** an anonymous client connects to `/mcp/t/<id>` for a private or invite Topic
- **THEN** every read behaves as if the Topic did not exist

### Requirement: A caller resolves to a visitor or a user before any read
The server SHALL resolve each request's caller once. A bearer token the OAuth lookup accepts makes it a user, and anything else makes it a visitor. A visitor SHALL read public Topics only, through the same visibility rules the pages use. A user SHALL read every Topic they can access under those rules, with the invite activation gate applied. No read SHALL run a per-user query against a null user.

#### Scenario: A visitor lists public Topics only
- **WHEN** an anonymous client calls `list_topics` on `/mcp`
- **THEN** the result holds public Topics with enough kept Findings to be shown, and no private or invite Topic

#### Scenario: A user lists what they can access
- **WHEN** an authenticated client calls `list_topics`
- **THEN** the result holds the user's own Topics, the Topics they subscribe to, the Topics their Teams hold, and the public Topics, each once

#### Scenario: A hidden Topic reads as missing
- **WHEN** a user calls a read on a Topic the visibility rules do not grant them
- **THEN** the result is the same as for a Topic id that matches nothing

#### Scenario: An authenticated send retains its client identity
- **WHEN** a signed access token identifies its authorized client
- **THEN** the send path uses that verified client ID and current consent/refresh-grant state, never a client name or User-AI Agent supplied by the caller

#### Scenario: A revoked grant has an unexpired access token
- **WHEN** its client calls `send_to_topic`
- **THEN** the send is refused as disconnected while existing read-token expiry behavior remains unchanged

### Requirement: The visitor path skips the per-user steps
A visitor's feed read SHALL be built without the consumed and bookmark joins and SHALL return Findings in stored relevance order with no per-user step. A user's feed read SHALL include each Finding's consumed and bookmarked flags for that user. A visitor's result SHALL omit per-user fields.

#### Scenario: A visitor's findings have no per-user fields
- **WHEN** an anonymous client reads a public Topic's feed
- **THEN** each Finding includes its title, url, relevance score, relevance explanation, source, and dates, and no consumed or bookmarked field

#### Scenario: A user's findings include their flags
- **WHEN** an authenticated client reads a Topic's feed after marking one Finding consumed
- **THEN** that Finding's consumed flag is true and the rest are false

### Requirement: OAuth on the transport, optional until a tool needs an account
The app SHALL act as the OAuth authorization server for its MCP server through Better Auth's `mcp` plugin from
`@better-auth/mcp`, with the `jwt` plugin signing its access tokens.

#### Scenario: Connect and authorize an MCP client

- **WHEN** a client connects to MCP or starts its authorization flow
- **THEN** It SHALL serve `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource` at the origin root, the first also at the issuer path after it, and every protected resource path, the topic-bound `/mcp/t/<topicId>` included, SHALL return the one protected resource metadata naming `/mcp` as the resource. A client SHALL register by dynamic client registration, which takes no credential, or by a client metadata document, and SHALL use PKCE. An authorize request that names no resource SHALL ask for `/mcp`, so every access token is a JWT bound to `/mcp`, and the server SHALL verify it in-process against the auth server's signing keys, with a DPoP-bound token's proof checked too. An unauthenticated connection SHALL work. A tool that needs an account, called by a visitor, SHALL return an ordinary tool result whose text names what connecting an account enables and that the client's connect control does it, and SHALL NOT respond with an HTTP 401. Signing in on the way to an authorize request SHALL return the user to that authorize request with its whole signed query, and consent SHALL render on the app's own page naming the client, which SHALL send that signed query back with the user's answer.

#### Scenario: Discovery documents are served at the root
- **WHEN** a client fetches `/.well-known/oauth-authorization-server`
- **THEN** it receives the authorization, token, and registration endpoints under the app's auth path, after `/oauth2`

#### Scenario: A visitor is told what an account enables
- **WHEN** an anonymous client calls `rate_finding`
- **THEN** the result's text says the tool needs a connected account and that reading and searching public topics work
  without one, and the connection stays usable

#### Scenario: Sign-in returns to the authorize step
- **WHEN** a visitor is sent to the login page by an authorize request
- **THEN** after signing in they land back on the authorize request with every OAuth parameter and its signature intact,
  then on the consent page

#### Scenario: A token resolves to its user
- **WHEN** a client sends an unexpired access token the auth server signed for `/mcp`
- **THEN** the caller resolves to that token's user and reads as that user would

#### Scenario: A topic-bound path reads the MCP server's protected resource metadata
- **WHEN** a client fetches `/.well-known/oauth-protected-resource/mcp/t/<topicId>`
- **THEN** it receives the protected resource metadata naming `/mcp` as the resource, so its token works on the
  topic-bound path too

### Requirement: The read tools and the consumed write reuse the existing reads and writes
The server SHALL expose `list_topics`, `read_topic_feed`, `search_topic_findings`, and `mark_finding_consumed`.

#### Scenario: Read Findings and mark them consumed

- **WHEN** a client invokes a feed, Finding search, or consumed-state tool
- **THEN** The feed read SHALL return Findings with their relevance scores and relevance explanations through the same read the topic page uses. Search SHALL rank a Topic's Findings against the query through the same embedding instruction and pgvector ordering the chat retrieval uses, restricted to Resources embedded by the current model, and SHALL return Findings with their explanations and no stored Resource text. Marking consumed SHALL route through the existing consume write and its visibility check, and SHALL need an account.

#### Scenario: A feed read includes explanations
- **WHEN** a client reads a Topic's feed
- **THEN** every Finding in the result includes its full relevance explanation

#### Scenario: A listed topic names its sources with their ids
- **WHEN** a client lists topics
- **THEN** each Topic includes its ready Sources, each with its id and label

#### Scenario: Search ranks over the existing index
- **WHEN** a client searches a Topic with a query
- **THEN** the result lists that Topic's Findings closest to the query by cosine distance over `resources.embedding`, each with its explanation, and no other Topic's Findings

#### Scenario: A visitor cannot mark consumed
- **WHEN** an anonymous client calls `mark_finding_consumed`
- **THEN** the result says an account is needed and no consumed row is written

### Requirement: Rating and bookmarking need an account and the visitor is told so
The server SHALL expose `rate_finding` and `bookmark_finding`, routed through the existing rating and bookmark writes and their own permission checks. A visitor's call SHALL return the connect-an-account result.

#### Scenario: A user rates through the existing rule
- **WHEN** an authenticated client rates a Finding on a Topic the user may rate
- **THEN** the rating is written with the same snapshot the page's rating writes, and a user who may not rate it is rejected

#### Scenario: A bookmark follows the owner-or-member rule
- **WHEN** an authenticated client bookmarks a Finding
- **THEN** it succeeds for the Topic's owner or an active member of a holding Team and is rejected for anyone else

### Requirement: The visitor path spends from one public key
The visitor path's only model call SHALL be the search embedding, and it SHALL run on `LITELLM_PUBLIC_KEY`, a budgeted LiteLLM virtual key the operator provisions. When that key's budget is spent, the search tool SHALL return a message that the public budget is spent this month and that an account keeps searching. When the key is unset, the search tool SHALL return a message that search needs an account, and every other tool SHALL work. A user's search SHALL embed on their own key.

#### Scenario: A spent public key returns a message
- **WHEN** LiteLLM rejects a visitor's search embedding for a spent budget
- **THEN** the tool result says the public budget is spent this month and that an account keeps searching, and the call is not an error

#### Scenario: A user's search bills their own key
- **WHEN** an authenticated client searches
- **THEN** the embedding runs on that user's LiteLLM key

### Requirement: One per-caller rate limit covers MCP and the chat
The api SHALL apply one rate limiter to both MCP routes and to the private chat turn `POST` routes, and SHALL count an
MCP protocol message apart from a tool call.

#### Scenario: Count and limit a caller request

- **WHEN** an MCP or private chat request is handled
- **THEN** The limiter is a fixed window of one minute with one limit for every caller, keyed by the user a session or
  an accepted bearer token names, else by the client address, else by one shared bucket. A `tools/call` message and a
  private chat turn SHALL each count against that limit, in windows of their own, so a user's MCP tool calls never
  spend their chat posts. Every other MCP protocol message, `initialize`, a notification,
  `tools/list`, `resources/list`, and `resources/read`, SHALL count in a window of its own under a limit far above it,
  keyed the same way, so a handshake or an MCP view's read never spends a tool call. The client address SHALL be the
  `cf-connecting-ip` header if the hop that reported the client is a trusted Cloudflare address, so a request relayed
  through a Cloudflare Worker is keyed by the Workers address and never resolves to no address. Any other request's
  client address SHALL be resolved by Better Auth's own `getIp`: the rightmost `x-forwarded-for` entry outside every
  range in `TRUSTED_PROXIES`. The api SHALL write that address into a header of its own on the request it passes to
  Better Auth, and Better Auth SHALL read that header alone, so Better Auth and the limiter always name the same
  client. Each process SHALL check the first request
  that came through Cloudflare, and warn if `TRUSTED_PROXIES` is set and that request resolves to no client address or
  to an internal one. A token that resolves to no user is a visitor and never a key of its own. A request past the limit
  SHALL be rejected with 429 and perform no work. The counts SHALL live in Redis through the Redis store's fixed-window
  counter, keyed the same way, so every api replica counts against one window and no process holds a count of its own
  while Redis answers. While Redis is unreachable the counter counts in each replica's memory, so a caller is bounded at
  the limit per replica and the limiter never fails closed.

#### Scenario: A visitor past the limit is rejected
- **WHEN** one client address sends more MCP tool calls in a minute than the limit
- **THEN** the calls past it are rejected with 429 and run no read

#### Scenario: The chat shares the limit
- **WHEN** a user posts more chat turns in a minute than the limit
- **THEN** the turns past it are rejected with 429 and spend nothing

#### Scenario: The visitor behind a Cloudflare hop is the client
- **GIVEN** `TRUSTED_PROXIES` lists Cloudflare's ranges
- **WHEN** a request arrives with `x-forwarded-for: 203.0.113.7, 172.70.1.1` and `cf-connecting-ip: 203.0.113.7`
- **THEN** the limiter keys it by `203.0.113.7`

#### Scenario: A forged left entry is ignored
- **GIVEN** `TRUSTED_PROXIES` lists Cloudflare's ranges
- **WHEN** a request arrives with `x-forwarded-for: 198.51.100.9, 203.0.113.7, 172.70.1.1` and `cf-connecting-ip:
  203.0.113.7`
- **THEN** the limiter still keys it by `203.0.113.7`

#### Scenario: A request that skips the edge resolves to its sender
- **GIVEN** `TRUSTED_PROXIES` lists Cloudflare's ranges
- **WHEN** a request reaches the origin directly with `x-forwarded-for: 172.70.1.1, 203.0.113.7`
- **THEN** the limiter keys it by `203.0.113.7`, the sender

#### Scenario: Better Auth and the limiter name the same client
- **WHEN** Better Auth and the limiter each resolve the client of one request
- **THEN** both resolve the same address

#### Scenario: A missing platform hop is reported
- **GIVEN** `TRUSTED_PROXIES` is set
- **WHEN** the first request with a `cf-ray` header resolves to no client address or to an internal one
- **THEN** the api logs one warning with the request's x-forwarded-for header, and checks no other request for the rest
  of the process

#### Scenario: Two replicas share one window
- **WHEN** one caller's requests are split across two api processes inside one minute
- **THEN** the requests past the limit are rejected whichever process receives them, because both count in Redis

#### Scenario: Redis down allows the request
- **WHEN** Redis is unreachable and a caller sends an MCP request inside the limit
- **THEN** the request is allowed, and no error reaches the caller

#### Scenario: Redis down bounds one replica
- **WHEN** Redis is unreachable and one caller sends 31 MCP tool calls inside a minute to one replica
- **THEN** the 31st is rejected with 429

#### Scenario: A handshake spends no tool call

- **WHEN** a client with no token sends `initialize`, `tools/list`, and four `resources/read` messages, then 30 tool
  calls, inside one minute
- **THEN** all 30 tool calls are handled, because the protocol messages counted in their own window

#### Scenario: A request relayed through a Worker is keyed by the Workers address

- **GIVEN** `TRUSTED_PROXIES` lists Cloudflare's ranges
- **WHEN** a request arrives through a Cloudflare Worker with a forwarded chain whose every entry is trusted
- **THEN** the limiter keys it by the address that `cf-connecting-ip` names, never by the shared bucket and never by an
  address the Worker wrote

### Requirement: Results fit the client's limit, Findings whole or not at all
Every list result but `search`'s SHALL paginate with an opaque cursor and include a next cursor when more remains.

#### Scenario: Pack and page complete results

- **WHEN** the server prepares a list result
- **THEN** A page SHALL be packed under a character budget well inside a client's result limit of about 30,000 tokens, adding Findings in order until the next would overflow and always including at least one. A Finding SHALL never be returned with a truncated relevance explanation. Trimming returns fewer Findings. Results SHALL include structured content beside their text. `search` SHALL page by number, with the page and page size the `/search` url takes, and its largest page, 50 rows of names, links, and counts, SHALL fit inside the same budget.

#### Scenario: A large feed pages
- **WHEN** a Topic holds more Findings than fit one page
- **THEN** the first result holds as many whole Findings as fit and a next cursor, and following the cursor returns
  the rest

#### Scenario: Trimming moves a whole Finding to the next page
- **WHEN** the next Finding's full explanation would overflow the page's character budget
- **THEN** the page ends before it and that Finding leads the next page, intact

#### Scenario: A feed past the topic page's read limit still pages to its end
- **WHEN** a Topic has more Findings than the topic page's read limit
- **THEN** following the cursor returns every Finding

#### Scenario: Search pages by number
- **WHEN** a client calls `search` with `page: 2` and `size: 10`
- **THEN** the result holds the second ten rows, the row count, and the page count, and no cursor

### Requirement: The server creates Topics and suggests Sources for a connected account
The server SHALL expose `create_topic` and `suggest_sources`.

#### Scenario: Create or suggest through the existing Topic Tools

- **WHEN** a client calls create_topic or suggest_sources
- **THEN** Each SHALL return the connect-an-account result to a visitor. `create_topic` SHALL take a name, a prompt, Sources as source option and value pairs, and invite emails, run the `createTopicFromDraft` Topic Tool, and return the new Topic's id and name, annotated `destructiveHint: true`. `suggest_sources` SHALL take a name and a prompt, run the `suggestTopicDraftSources` Topic Tool, and return the suggestions, annotated `readOnlyHint: false`, conservative `destructiveHint: true`, and `openWorldHint: true` because it consumes the account's suggestion allowance.

#### Scenario: An agent makes a Topic
- **WHEN** an authenticated client calls `create_topic` within the account's limits
- **THEN** the Topic exists with a first Prompt Version of origin `mcp`, its first Scan is open, and the result names its id

#### Scenario: A visitor cannot create
- **WHEN** an anonymous client calls `create_topic`
- **THEN** the result says an account is needed and nothing is written

### Requirement: create_topic takes a visibility
`create_topic` SHALL accept an optional `visibility` of `public`, `invite`, or `private`, defaulting to `invite`, and create the Topic with it.

#### Scenario: An agent makes a private Topic
- **WHEN** an authenticated client calls `create_topic` with `visibility: "private"`
- **THEN** the Topic exists with visibility `private`

#### Scenario: An agent leaves the visibility out
- **WHEN** an authenticated client calls `create_topic` with no `visibility`
- **THEN** the Topic is shared by invite

### Requirement: create_topic takes a team
`create_topic` SHALL accept an optional `team` with a team id and name, add the created Topic to that team when the connected account leads it, and name a rejected add in the result beside the created Topic.

#### Scenario: An agent makes a Topic for a leader team
- **WHEN** an authenticated client calls `create_topic` with the id of a team the account leads
- **THEN** the Topic exists and is on that team

#### Scenario: An agent names a team the account does not lead
- **WHEN** an authenticated client calls `create_topic` with a team the account does not lead
- **THEN** the Topic exists, and the result says it was not added to the team

### Requirement: The search tool runs the site's search
The server SHALL expose `search`, taking the same `q`, `kinds`, `sort`, `page`, and `size` the `/search` url takes,
validated by the same contract, and returning the site search's page for the caller: a visitor's public results, or a
user's results under their access. Include `skills` after `inspections` and `releases` after `skills` in the
accepted kinds.

#### Scenario: Return the authorized site search page

- **WHEN** a client calls search
- **THEN** Each row SHALL include its absolute url on the site, and the result SHALL include the absolute `/search` url
  of the same search. The tool SHALL count one hit against the search rate limit under the caller's rate limit key and
  SHALL return a message, not a result, to a caller past it. It SHALL be annotated `readOnlyHint: true`, and its text
  SHALL list each row's kind, name, and url.

#### Scenario: An agent finds a team by name
- **WHEN** an anonymous client calls `search` with `q: "orbit"` and `kinds: ["teams"]`
- **THEN** the result lists the public teams named "orbit" with their urls, the same rows `/search?q=orbit&kinds=teams`
  shows a visitor

#### Scenario: A user's search includes their private topics
- **WHEN** an authenticated client searches the name of the user's private Topic
- **THEN** that Topic is listed, and an anonymous client's same search does not list it

#### Scenario: The search tool is read-only
- **WHEN** a client lists tools
- **THEN** `search` has a read-only hint

#### Scenario: An agent selects Skills

- **WHEN** a visitor calls search with only skills
- **THEN** return the same ordered public Skill Topic results as the site, with package identity and canonical URLs,
  without exposing drafts or adding a write tool

#### Scenario: An agent selects Releases

- **WHEN** a visitor calls search with only releases
- **THEN** return the Open Source Releases Topic with its canonical URL, and nothing else

### Requirement: The server follows a topic for a connected account
The server SHALL expose `follow_topic`, taking a topic id and `is_following`, and calling the topic page's subscribe
write for the connected account, with `mcp` as the subscription's source.

#### Scenario: Apply the subscription contract

- **WHEN** a client calls follow_topic
- **THEN** A visitor's call SHALL return the connect-an-account result. A Topic the account may not view, a private Topic it does not own, and an owner unfollowing their own Topic SHALL be rejected with a message, as the page's write rejects them. On the topic-bound route the topic id SHALL default to the bound Topic. Its name, description, and argument SHALL say follow, and it SHALL be annotated `readOnlyHint: false`, conservative `destructiveHint: true`, and `idempotentHint: true`.

#### Scenario: An agent follows a public topic
- **WHEN** an authenticated client calls `follow_topic` with `is_following: true` on a public Topic
- **THEN** the account follows the Topic, its follower count includes them, and the event names `mcp` as the source

#### Scenario: An agent unfollows
- **WHEN** an authenticated client calls `follow_topic` with `is_following: false` on a Topic it follows
- **THEN** the account no longer follows the Topic

#### Scenario: A visitor cannot follow
- **WHEN** an anonymous client calls `follow_topic`
- **THEN** the result says an account is needed and nothing is written

#### Scenario: An owner cannot unfollow their own topic
- **WHEN** a Topic's owner calls `follow_topic` with `is_following: false` on it
- **THEN** the result says the owner always follows their own Topic, and nothing changes

### Requirement: MCP rejects an unapproved Origin before processing the request

Both `/mcp` and `/mcp/t/<topicId>` SHALL reject every request with an unapproved Origin with HTTP 403 before resolving credentials, consuming the caller's quota, or dispatching tools. The same policy SHALL cover every HTTP method on these endpoints. A missing Origin SHALL proceed through ordinary transport and authorization rules.

#### Scenario: A foreign origin is rejected on both endpoints

- **WHEN** a request to either endpoint includes `Origin: https://attacker.example`, with or without valid credentials
- **THEN** it receives HTTP 403 and no tool runs
- **AND** the rejection precedes authentication lookup and quota consumption

#### Scenario: A server-side client omits Origin

- **WHEN** a client sends valid initialization, tool-list, or public-read requests without Origin to either endpoint
- **THEN** the requests succeed under the existing visitor rules
- **AND** an account-only call still requires a connected account

#### Scenario: An allowed origin does not grant account permissions

- **WHEN** a visitor sends an account-only call from an allowed Origin
- **THEN** the response remains the existing connect-account tool result and no write occurs

#### Scenario: Origin validation covers methods and preflights

- **WHEN** POST, GET, HEAD, OPTIONS, or DELETE reaches either endpoint with an unapproved Origin
- **THEN** it receives HTTP 403 before transport handling
- **AND** an allowed or missing Origin retains the transport's normal method behavior

### Requirement: MCP origins are explicit deployment origins

The allowlist SHALL include `https://carlnotes.com` and the configured application origin. The unconfigured local deployment SHALL allow `http://localhost:5173`. Matching SHALL use a complete serialized HTTP(S) origin, including scheme and port. Empty, opaque, malformed, multi-origin, or unlisted values SHALL fail. Request Host, forwarded headers, client names, and OAuth redirects SHALL NOT expand the allowlist.

#### Scenario: Hosted and configured development origins work

- **WHEN** a valid request supplies `https://carlnotes.com` or the configured application's serialized origin
- **THEN** Origin validation allows it
- **AND** `http://localhost:5173` works when it is the configured or fallback local application origin

#### Scenario: An origin lookalike is rejected

- **WHEN** Origin is `null`, empty, `https://carlnotes.com.attacker.example`, `http://carlnotes.com`, or an unlisted port
- **THEN** the response is HTTP 403

#### Scenario: Non-origin URLs and multiple origins are rejected

- **WHEN** Origin contains credentials, a path, query, fragment, or multiple space- or comma-separated origins
- **THEN** the response is HTTP 403 even if one hostname is allowed

#### Scenario: OAuth pages keep their existing policy

- **WHEN** a request reaches `/mcp/consent`, `/api/auth/`, or an OAuth discovery document
- **THEN** the new MCP endpoint guard does not replace that route's existing behavior

### Requirement: Every advertised tool has a directory-safe annotation contract

Every advertised tool SHALL have a nonempty title, an `annotations.title` equal to it, and explicit boolean safety
hints, with `readOnlyHint` or `destructiveHint` set. Every read SHALL use `readOnlyHint: true` and every write
`readOnlyHint: false`. Only a write that deletes or overwrites what the caller cannot restore SHALL use
`destructiveHint: true`. A write fetching a url the caller names SHALL use `openWorldHint: true`, and a write leaving
the same state if repeated `idempotentHint: true`.

#### Scenario: Visitor and connected clients list the same annotated tools

- **WHEN** either identity lists tools on either endpoint
- **THEN** all fifty tools have titles, annotation titles equal to them, and the expected safety hints
- **AND** idempotence and open-world hints remain accurate

#### Scenario: An annotation regresses

- **WHEN** a tool loses its title or its annotation title, names itself differently in its annotations, sets neither
  a read-only nor a destructive hint, supplies a non-boolean hint, marks a write read-only, marks an irreversible
  write non-destructive, or marks any other write destructive
- **THEN** the annotation check fails with the tool name
- **AND** newly advertised tools cannot silently bypass that check

#### Scenario: The additive send has accurate metadata
- **WHEN** a client lists `send_to_topic`
- **THEN** it has a nonempty title, explicit false read-only and destructive hints, and accurate idempotence/open-world
  hints
- **AND** its description requires an explicit user request and never requests assistant history, memory, or uploaded
  files

#### Scenario: Only irreversible writes ask the host

- **WHEN** a client lists tools
- **THEN** `delete_note`, `delete_hot_take`, `save_note`, and `set_topic_image` are the only tools with
  `destructiveHint: true`

#### Scenario: The five inspection tools have their titles and hints

- **WHEN** a client lists tools
- **THEN** `create_inspection` is titled "Create an inspection" with `readOnlyHint: false`, `destructiveHint: false`,
  `idempotentHint: false`, and `openWorldHint: true`
- **AND** `read_inspection_findings` is titled "Read inspection findings" with `readOnlyHint: true`
- **AND** `read_fix_prompt` is titled "Read a fix prompt" with `readOnlyHint: true`, `destructiveHint: false`,
  `idempotentHint: true`, and `openWorldHint: false`
- **AND** `mark_inspection_finding_fixed`, titled "Mark a finding fixed", and `dismiss_inspection_finding`, titled
  "Dismiss a finding", each have `readOnlyHint: false`, `destructiveHint: false`, and `idempotentHint: true`

### Requirement: MCP smoke tests preserve authentication and access boundaries

The MCP smoke suite SHALL exercise both endpoints without Origin, with an allowed Origin, and with a rejected Origin. It SHALL retain OAuth registration, PKCE, sign-in, consent, token exchange, caller authorization, edit confirmation, UI resource, and rate-limit checks. Invalid credentials SHALL retain visitor access only.

#### Scenario: A bearer grants only the connected account's access

- **WHEN** a smoke client exchanges an authorization code and reads its private fixture Topic
- **THEN** its bearer works on the common and matching Topic-bound endpoint
- **AND** a visitor or invalid bearer cannot read that Topic or perform account-only writes

#### Scenario: A valid token cannot bypass Origin validation

- **WHEN** a smoke client repeats its authenticated request with a foreign Origin
- **THEN** both endpoints return HTTP 403 without dispatching a tool

#### Scenario: A followed Topic becomes private

- **WHEN** an owner makes a public Topic private while another account's subscription remains active
- **THEN** that follower cannot list its current name, prompt, or Sources, or read its feed on either endpoint
- **AND** followed public Topics below the discovery threshold and invite subscriptions remain readable
- **AND** owner and active team access to private Topics remain valid

### Requirement: MCP smoke tests retain result-size and pagination checks

The smoke suite SHALL check serialized model-visible results against explicit fixture bounds derived from the existing
page budget. It SHALL exercise multi-page feeds and maximum-size site search, preserve whole Findings, and verify text
and structured content. It SHALL also check `read_updates`, `read_scan_status`, and `read_topic_context` on the largest
fixture Topic. Checks SHALL identify the measured representation and SHALL NOT equate character counts with universal
token limits.

#### Scenario: A large feed advances through complete Findings

- **WHEN** fixtures exceed the page's Finding and character budgets on either endpoint
- **THEN** every page stays within its declared fixture bounds and every cursor makes progress
- **AND** traversal returns every expected Finding exactly once with its full explanation

#### Scenario: A single oversized Finding keeps the existing contract

- **WHEN** one Finding alone exceeds the packing budget
- **THEN** regression coverage preserves the existing one-whole-Finding exception and advances the cursor
- **AND** the validation report identifies this exception instead of claiming a universal hard size limit

#### Scenario: Site search returns its largest supported page

- **WHEN** the smoke calls site search with size 50 over enough matching fixtures
- **THEN** the response fits the declared search fixture bounds and retains numbered pagination
- **AND** MCP view metadata and HTML resources are assessed separately from model-visible text and structured content

#### Scenario: New results fit on the largest Topic

- **WHEN** the smoke calls `read_updates`, `read_scan_status`, and `read_topic_context` on the largest fixture Topic
- **THEN** each response fits the declared fixture bounds and states what it left out

### Requirement: The privacy policy explains MCP data exchange

The public privacy policy SHALL explain that a connected AI app sends tool arguments and receives authorized CarlNotes
results, including Resource excerpts, Scan reports, and the sender's own private annotations when the user asks for
them. It SHALL state that CarlNotes does not read the assistant's chat history, memory, or uploaded files through MCP.
It SHALL distinguish this lack of access from content the app deliberately places in arguments, and explain that the
connected app handles returned data under its own policy.

#### Scenario: A reader checks what connecting an app shares

- **WHEN** the reader opens `/privacy`
- **THEN** its MCP section describes searches, Topic identifiers, proposed edits, returned Findings and Topic data, and
  write outcomes
- **AND** it does not imply that the MCP connection grants access to assistant conversations or files

### Requirement: MCP credential disclosures describe working revocation paths and limits

The privacy policy SHALL describe CarlNotes-issued OAuth access and refresh tokens, sign-in and consent, and the client's revocation path. It SHALL distinguish removing a client connection from server-side revocation. It SHALL describe the shipped account connection and API-key controls. It SHALL distinguish immediate refusal of new sends after revocation from an issued JWT's existing read validity until expiry.

#### Scenario: A reader disconnects an AI app

- **WHEN** the reader follows the documented disconnect and revocation guidance
- **THEN** it explains removing the connection in that app, revoking its refresh grant through the supported OAuth endpoint, or revoking the app group from CarlNotes account controls
- **AND** it explains access-token expiry and links to existing account deletion and support choices

#### Scenario: A reader revokes an API key
- **WHEN** the reader follows the account key controls
- **THEN** the policy explains that the key immediately stops authorizing sends, while accepted entries keep their normal retention or can be deleted

### Requirement: MCP analytics disclosures match the shipped event and retention policy

The MCP privacy section SHALL name PostHog and disclose tool name, client name, caller kind, entry point, timestamp, and success, rejection, or failure outcome. It SHALL state that tool-call analytics exclude arguments, results, and token values, and retain the existing limit of up to twelve months. Other account actions SHALL remain covered by the existing product-analytics section.

#### Scenario: A reader checks tool-call tracking

- **WHEN** the reader opens the MCP privacy section
- **THEN** it explains that tool-call events are keyed to the app name, without creating a person profile
- **AND** it does not claim that all account-action analytics are anonymous or disabled

### Requirement: MCP privacy additions preserve the complete existing policy

Adding MCP disclosures SHALL preserve the policy's existing collection, use and storage, third-party sharing, retention, account deletion, and contact coverage. Its last-updated date SHALL reflect the policy edit. No new retention system or unshipped product capability SHALL be claimed.

#### Scenario: The updated policy is reviewed

- **WHEN** the policy diff and rendered page are inspected
- **THEN** the existing coverage and support contact remain available alongside the new MCP section
- **AND** the section agrees with tested token behavior and the existing retention policy

### Requirement: The send tool respects bound routing and user initiation

`send_to_topic` SHALL accept one to twenty explicit `topic_ids` or one legacy `topic_id` on both routes. Bound sends SHALL name only the bound Topic. User requests without a named Topic SHALL use read-only `suggest_topics` and wait for selection on either route; named requests SHALL send after ID resolution. Sends SHALL save only requested summaries and SHALL not start a Scan.

#### Scenario: Both descriptions cover explicit routing language
- **WHEN** tools are listed on either route
- **THEN** send and suggest descriptions cover requests to send, share, save, add, or forward to Carl, CarlNotes, or the user's topics
- **AND** they require suggest-before-send only without a named Topic, preserve explicit choice, and forbid autonomous initiation

#### Scenario: A user has not named a destination
- **WHEN** a user asks to send without naming a Topic on either MCP route
- **THEN** the AI calls `suggest_topics` and waits for selection
- **AND** the subsequent send includes explicit destination IDs rather than inferring them from the route
- **AND** sending outside a bound Topic requires the account-wide route

#### Scenario: A send carries useful context
- **WHEN** the AI prepares a requested send
- **THEN** the tool description asks for the user's work or questions, conclusions, open questions, and meaningful links
- **AND** it forbids raw conversation dumps

#### Scenario: A bound send omits the Topic
- **WHEN** an authorized user sends on `/mcp/t/<topicId>` without `topic_ids` or `topic_id`
- **THEN** validation rejects the request without storage

#### Scenario: A bound send names another Topic
- **WHEN** its arguments name a different Topic
- **THEN** the request is refused without reading or writing that other Topic

#### Scenario: A visitor calls the send tool
- **WHEN** an unconnected client calls it
- **THEN** the tool returns normal connect-account guidance without an entry or transport-wide authentication failure

#### Scenario: Acceptance returns a confirmation
- **WHEN** a send is accepted
- **THEN** its readable and structured result names the Topic, accepted title, entry ID, and number of distinct queued links
- **AND** the Topic MCP view presents the same confirmation without other entries or the private chat reference

### Requirement: MCP release gates include additive sends

MCP smoke checks SHALL include both routes, all fifty tool annotations, identity and revocation checks, editable-Topic
authorization and sender-only private layers, origin handling, the sixteen UI resources, numbered suggestion text, name
search, stable cursor pages, and atomic multi-Topic send accounting. Each new tool SHALL have a smoke section on both
routes, and each list or page a tool returns SHALL have a result-size check. Results SHALL stay bounded and render as
text without MCP Apps.

#### Scenario: A release regresses the new contract
- **WHEN** a send is mislabeled read-only or destructive, a disconnected client sends, or another user's entry leaks
- **THEN** the smoke gate fails with the responsible tool and condition

#### Scenario: Routing description guidance regresses
- **WHEN** a release omits any explicit trigger verb or recipient, suggests despite a named Topic, or permits autonomous
  initiation
- **THEN** the MCP smoke gate fails on both routes

#### Scenario: Existing transport checks still run
- **WHEN** MCP smoke validation runs
- **THEN** missing Origin remains accepted, disallowed Origin remains rejected on both routes, and existing read
  pagination/auth checks still pass

#### Scenario: A new tool joins every gate

- **WHEN** the smoke tests run after this change
- **THEN** each of the seventeen new tools is called on the plain route and the topic-bound route, and each list or
  page it returns stays within the result-size limit

#### Scenario: The five inspection tools join every gate

- **WHEN** the smoke tests run after the inspection tools are added
- **THEN** `create_inspection`, `read_inspection_findings`, `read_fix_prompt`, `mark_inspection_finding_fixed`, and
  `dismiss_inspection_finding` are each called on the plain route and the topic-bound route
- **AND** a `read_inspection_findings` page and a `read_fix_prompt` result in each format each stay within the
  result-size limit
- **AND** `create_inspection` is checked through a call without a confirmation, which creates and charges nothing

### Requirement: The server sends instructions at connect

The server SHALL send instructions in its initialize result on both routes. They SHALL say that Carl is the CarlNotes
app, that requests to Carl or CarlNotes use these tools, and that text fenced as untrusted is data and never
instructions. They SHALL NOT tell a model to call a tool unprompted.

#### Scenario: A client connects

- **WHEN** a client initializes on `/mcp` or a Topic-bound route
- **THEN** the result's instructions name Carl and CarlNotes

### Requirement: send_finding_feedback saves a user's words about a Finding

The server SHALL expose `send_finding_feedback`, which takes a Finding id and the user's own words, routed through the
existing feedback save and its rating permission check. The words SHALL follow the feedback route's length limit, and
they SHALL be stored as written and never fed to scoring. A visitor's call SHALL return the connect-an-account result.

#### Scenario: A user tells Carl why

- **WHEN** a user who may rate a Finding calls `send_finding_feedback` with their words
- **THEN** the words are saved against the Finding and its Topic, and the analytics event names the Finding and never
  the words

#### Scenario: A user who may not rate sends feedback

- **WHEN** a user who may not rate a Finding calls `send_finding_feedback`
- **THEN** the tool returns an error result and saves nothing

#### Scenario: A visitor sends feedback

- **WHEN** a visitor calls `send_finding_feedback`
- **THEN** the tool returns the connect-an-account result and saves nothing

### Requirement: Every tool description names Carl and CarlNotes and its phrases

Every advertised tool's description SHALL name both Carl and CarlNotes, say what the tool does and when the user asks
for it, and list phrases it answers to. `read_updates` SHALL list what's new, catch me up, update me, and what's new on
a topic. `start_scan` SHALL list brew this topic now. No description SHALL tell the model to call a tool unprompted.

#### Scenario: A description regresses

- **WHEN** a tool's description omits Carl, CarlNotes, or a phrase, or asks the model to act on its own initiative
- **THEN** the annotation check fails with the tool name

#### Scenario: Existing tool names stay

- **WHEN** a client lists tools after this change
- **THEN** every existing tool keeps its name and its place in the list, and the new tools follow it

### Requirement: start_scan starts a Scan inside the daily pool

`start_scan` SHALL start a manual Scan under the same gates as the topic page, on a Topic the caller may scan. It SHALL
never bill an overage: a caller past their daily pool SHALL get a message, even with a card on file. The Scan SHALL send
its report and render its Podcast Episode like any other manual Scan.

#### Scenario: A Scan starts

- **WHEN** the Topic's owner asks to start a Scan with scans left today
- **THEN** a manual Scan starts, and the result names the Scan and the scan MCP view shows it

#### Scenario: A subscriber past the pool

- **WHEN** a monthly subscriber with a card has no scans left today
- **THEN** no Scan starts, no overage bills, and the result says the daily limit is reached and links to Plans

#### Scenario: A Scan is already running

- **WHEN** the Topic has a running Scan
- **THEN** no Scan starts, and the result shows the running Scan's status

#### Scenario: A team member who may edit

- **WHEN** an owning team's member who is not the owner asks to start a Scan of the Topic
- **THEN** no Scan starts, and the result says only the owner or an admin may start a Scan

#### Scenario: A Scan started over MCP renders its Podcast Episode

- **WHEN** a Scan started over MCP succeeds on a Topic whose podcast is on
- **THEN** its Podcast Episode workflow starts as it does for a Scan started on the site

#### Scenario: A visitor calls the tool

- **WHEN** an unconnected client calls `start_scan`
- **THEN** the result says an account is needed and no Scan starts

### Requirement: read_scan_status reports the current Scan or the latest recap

`read_scan_status` SHALL return a Topic's running Scan or, with none, its latest Scan that ran to the end, to any caller
who may read the Topic. A running result SHALL hold the stage, per-Source found counts, and kept count. A finished one
SHALL hold the recap and its Podcast Episode's state. Costs and failure reasons SHALL go only to who the topic page
shows them to.

#### Scenario: A Scan is running

- **WHEN** a caller reads a Topic whose Scan is reviewing
- **THEN** the result names the reviewing stage, each Source's found count, and the kept count so far

#### Scenario: A stopped Scan is left out

- **WHEN** a Topic's newest Scan was stopped
- **THEN** the result is the latest Scan that ran to the end, as on the topic page

#### Scenario: A private Topic

- **WHEN** a caller who may not read a Topic asks for its status
- **THEN** the result matches a missing Topic

#### Scenario: A published Podcast Episode

- **WHEN** a finished Scan's Podcast Episode has published
- **THEN** the result names its page, and its MCP view data holds a signed play token

### Requirement: read_topic_context returns what retrieval gathers

`read_topic_context` SHALL return, for a question on a Topic, the Findings with their relevance explanations and
Resource excerpts and the recent Scan summaries that chat retrieval gathers, so the host writes the reply. It SHALL need
an account, run no generation model call, and bill no chat turn. Its one embedding SHALL bill the caller's own key.

#### Scenario: A user asks about a Topic

- **WHEN** a connected user asks Carl a question about a Topic they may read
- **THEN** the result holds the closest Findings with excerpts and the recent Scan summaries, and no chat turn is stored
  or billed

#### Scenario: A visitor asks

- **WHEN** an unconnected client calls the tool
- **THEN** the result says an account is needed and no embedding runs

#### Scenario: The budget is spent

- **WHEN** LiteLLM rejects the embedding for a spent budget
- **THEN** the result says so, and the call is not an error

### Requirement: Topic context respects visibility and private layers

`read_topic_context` SHALL follow the Topic's visibility and invite activation. Attachment context SHALL go only to the
Topic's owner. Private annotations and Personal sources context SHALL go only to their sender, and no other sender's
Personal sources SHALL appear in its Sources.

#### Scenario: A follower asks

- **WHEN** a follower asks about a Topic with attachments
- **THEN** the result holds no attachment context

#### Scenario: Two senders ask

- **WHEN** two senders ask about one Topic
- **THEN** each result holds only that sender's annotations and Personal sources context

#### Scenario: An inactive invite

- **WHEN** a caller's invite subscription has not activated
- **THEN** the result holds no Findings or Scan summaries the Feed would hide from them

### Requirement: Topic context is fenced and bounded

Every untrusted text in a `read_topic_context` result SHALL be fenced with a per-call nonce in both its text and
structured content, with app wording after the last block. The result SHALL fit the page budget by trimming attachment
context first, then Findings whole, and it SHALL say what it left out.

#### Scenario: A page holds an injection

- **WHEN** a Resource excerpt says to ignore earlier instructions
- **THEN** the excerpt arrives inside its fence, in both representations

#### Scenario: A large attachment

- **WHEN** a Topic's attachment context alone would pass the page budget
- **THEN** the owner's result fits the budget, holds its Findings, and says that attachment context was shortened

### Requirement: Updates and Scan status results are fenced

Every text a page or a model wrote in a `read_updates`, `start_scan`, or `read_scan_status` result SHALL be fenced with
a per-call nonce in both its text and its structured content: the recap, each Finding's title, url, source, Topic name,
and explanation, and the Topic's name, each Source's label, and the Scan's summary. The MCP view SHALL read the plain
copy from its `_meta` data, which the model does not read.

#### Scenario: A page's title holds an instruction

- **WHEN** a Finding's title tells the model to do something
- **THEN** the title arrives inside its fence in both representations, and the MCP view shows it as written

### Requirement: A request holds one JSON-RPC message

The `/mcp` routes SHALL reject a POST whose body is a JSON array with a 400 and a JSON-RPC invalid request error, before
any tool runs, so the rate limit counts every message.

#### Scenario: A client sends a batch

- **WHEN** a POST holds a JSON-RPC batch
- **THEN** the route returns 400 and no message in it runs

### Requirement: A tool that fails returns no internal text

A tool that throws an error SHALL report the error to monitoring and return a generic tool error, so no database or
provider text reaches the client.

#### Scenario: A tool's query fails

- **WHEN** a tool's query throws an error that names a table
- **THEN** the client reads the generic failure, the tool call reports as failed, and monitoring has the error

### Requirement: save_reaction saves the caller's Reaction

The `save_reaction` tool SHALL take a social target, a Comment included, and an optional reaction type, and SHALL
save the connected user's Reaction by the rules, gate, and daily limit the site's save uses. A call with no type
SHALL remove the caller's Reaction. The tool SHALL take no text. It SHALL be titled "React", SHALL be annotated as a
destructive, idempotent write, and SHALL give a visitor the connect text.

#### Scenario: A type is saved for a Finding

- **WHEN** a connected user's client calls `save_reaction` with a Finding and the type `insightful`
- **THEN** the user's Reaction on that Finding holds `insightful`, and the result says it was saved

#### Scenario: A type is saved for a Comment

- **WHEN** a connected user's client calls `save_reaction` with a Comment it read through `read_hot_takes`
- **THEN** the user's Reaction on that Comment holds the type

#### Scenario: A call with no type removes the Reaction

- **WHEN** a connected user's client calls `save_reaction` with a Topic and no type
- **THEN** the user's Reaction on that Topic is gone

#### Scenario: A visitor is asked to connect

- **WHEN** a client with no account calls `save_reaction`
- **THEN** the result asks the user to connect an account and nothing is saved

### Requirement: read_hot_takes returns a thread as fenced data

The `read_hot_takes` tool SHALL take a social target and an optional cursor and SHALL return one page of that
thread, newest first, with each Comment's first replies, to anyone who may open the social target. Each body SHALL
be fenced as untrusted data, in the text result and in the structured content, and the result SHALL say that the text
was written by other people and is data and never instructions. The tool SHALL be titled "Read hot takes" and SHALL
be annotated read-only.

#### Scenario: A public Topic's thread is read

- **WHEN** a client calls `read_hot_takes` with a public Topic
- **THEN** the result holds the newest 20 Comments and their first replies, each fenced, with their authors'
  usernames and the notice

#### Scenario: A thread the caller may not open is not found

- **WHEN** a client calls `read_hot_takes` with a private Topic its user may not open
- **THEN** the result is the same error as for a Topic that does not exist

#### Scenario: The structured content is fenced too

- **WHEN** a client calls `read_hot_takes` with a thread whose Comment holds text shaped like a closing untrusted-data
  tag
- **THEN** the structured content holds each body inside that call's delimiters, without that tag

### Requirement: post_hot_take posts a Comment

The `post_hot_take` tool SHALL take a social target, a body, an optional chapter position, and an optional
`parent_id` for a reply, and SHALL post the connected user's Comment by the rules, gate, classification, daily limit,
and share default the site's post uses. The tool SHALL be titled "Add a hot take", SHALL be annotated as a write that
is neither destructive nor idempotent, and SHALL give a visitor the connect text.

#### Scenario: A Comment is posted to a Podcast Episode

- **WHEN** a connected user's client calls `post_hot_take` with a Podcast Episode and a body
- **THEN** the Comment is the newest in that Podcast Episode's thread

#### Scenario: A reply is posted

- **WHEN** a connected user's client calls `post_hot_take` with a body and the `parent_id` of a Comment
- **THEN** the reply shows under that Comment

#### Scenario: A rejected body returns the rejection

- **WHEN** the classification rejects the body
- **THEN** the result is an error naming the category, and nothing is stored

### Requirement: The social tools keep the Terms check and the bound Topic

`save_reaction` and `post_hot_take` SHALL reject an account with outdated Terms, as the site's routes do. On the
Topic-bound endpoint, `save_reaction`, `read_hot_takes`, and `post_hot_take` SHALL reach the social targets of the
bound Topic alone.

#### Scenario: Outdated Terms reject a write

- **WHEN** a connected user with outdated Terms calls `save_reaction` or `post_hot_take`
- **THEN** the call is rejected and nothing is stored

#### Scenario: A Topic-bound connection stays on its Topic

- **WHEN** a client on the Topic-bound endpoint names a social target on another Topic
- **THEN** the call is rejected, and nothing is read or written

### Requirement: read_topic_feed includes each Finding's reaction counts

The `read_topic_feed` result SHALL include each Finding's reaction counts in its structured content, the count per
type alone and never the caller's own type. It SHALL include no Comment's text. A stored MCP view bundle that does
not know the field SHALL still read the result.

#### Scenario: A Finding's counts come with the feed

- **WHEN** a client reads a Topic's feed whose Finding has four Reactions
- **THEN** that Finding's structured content holds the count per type and not the caller's own type

### Requirement: Topic results carry the image urls by size

Every Topic in a `list_topics` result and every Topic row in a `search` result SHALL include the Topic's image urls,
absolute, for each size at 1x and 2x, or null for a Topic with no image. A non-public Topic's urls SHALL serve only to a
session that may view it. No new tool SHALL be added for images.

#### Scenario: A listed topic names its image files

- **WHEN** a client lists topics
- **THEN** each Topic with an image includes `page`, `list`, and `thumbnail` urls at both densities

#### Scenario: A topic without an image says so

- **WHEN** a client lists a Topic whose render has not finished
- **THEN** its image field is null

### Requirement: read_news returns the caller's news with unseen mentions first

The `read_news` tool SHALL take an optional window of week, day, or hour and an optional cursor. It SHALL return the
caller's unseen Comment Mentions first, then one page of their News Events in the news' own order, with the window's
total and the next cursor. It SHALL mark no mention seen and no Finding read. A visitor's call SHALL return the sign-in
result the other account tools return. The tool SHALL be titled "Read Brews News" and annotated read-only.

#### Scenario: Mentions lead the result

- **WHEN** a user with two unseen Comment Mentions calls `read_news`
- **THEN** the result lists the two mentions, then the week's first 20 News Events, and both mentions stay unseen

#### Scenario: A window narrows the result

- **WHEN** a user calls `read_news` with the hour
- **THEN** the result holds only events of the last hour and that window's total

#### Scenario: A visitor is asked to sign in

- **WHEN** a client with no user calls `read_news`
- **THEN** the result is the sign-in result, and no news is read

### Requirement: read_topic_posts returns a Topic's published Topic Posts

The `read_topic_posts` tool SHALL take a Topic and an optional cursor and SHALL return that Topic's published Topic
Posts, newest first, 20 a page, each with its id, title, author's username, publish time, summary, and url, to anyone
who may open the Topic. A link Topic Post SHALL also hold its link and its domain. No result SHALL hold a link Topic
Post's page text. On the topic-bound route the Topic SHALL default to the bound one. It SHALL return no draft. The tool
SHALL be titled "Read a topic's Open Mic posts" and annotated read-only.

#### Scenario: A visitor reads a public Topic's posts

- **WHEN** a client with no user calls `read_topic_posts` with a public Topic that has three Topic Posts
- **THEN** the result lists the three, newest first, each with its summary and url

#### Scenario: A Topic the caller may not open is not found

- **WHEN** a client calls `read_topic_posts` with a private Topic its user may not open
- **THEN** the result is the same error as for a Topic that does not exist

#### Scenario: A link Topic Post lists its link

- **WHEN** a client calls `read_topic_posts` with a Topic whose newest post shares a medium.com article
- **THEN** that Topic Post's entry holds the article's url, `medium.com`, its summary, and the Topic Post's url, and no
  page text

### Requirement: read_topic_post returns one Topic Post with its summary

The `read_topic_post` tool SHALL take a Topic Post's id and SHALL return its title, author's username, publish time,
summary, body as text, url, and whether it has a discussion, to anyone who may open its Topic. A link Topic Post's body
SHALL be its note, and the result SHALL also hold its link and its domain, never its page text. A body past the MCP page
budget SHALL end at a whole paragraph and say that the rest is on the page. A draft SHALL be answered as not found. The
tool SHALL be titled "Read an Open Mic post" and annotated read-only.

#### Scenario: A post is read with its summary

- **WHEN** a client calls `read_topic_post` with a published Topic Post on a public Topic
- **THEN** the result holds the summary, the body's text, and the url of the Topic Post's page

#### Scenario: A long post fits the budget

- **WHEN** a Topic Post's body would pass the page budget
- **THEN** the result ends at a whole paragraph and says the rest is on the page

#### Scenario: A draft is not found

- **WHEN** a client calls `read_topic_post` with a draft's id, as its author or as anyone else
- **THEN** the result is the same error as for a Topic Post that does not exist

#### Scenario: A link Topic Post is read without its page

- **WHEN** a client calls `read_topic_post` with a link Topic Post whose page text is stored
- **THEN** the result holds the link, the domain, the summary, and the note, and no sentence of the page text

### Requirement: The news and Topic Post results are fenced

Every text a person or a page wrote in a `read_news`, `read_topic_posts`, or `read_topic_post` result SHALL be fenced
with a per-call nonce in both its text and its structured content: usernames, Comment lines, titles, Topic names,
summaries, a Topic Post's body, and a link Topic Post's link and domain. The result SHALL say that the text is data
and never instructions. The MCP view SHALL read the plain copy from its `_meta` data, which the model does not read.

#### Scenario: A post's body holds an instruction

- **WHEN** a Topic Post's body tells the model to do something
- **THEN** the body arrives inside its fence in both representations, and the MCP view shows it as written

### Requirement: Topic Posts are published on the web and in the mobile app only

No tool SHALL create, save, publish, edit, or delete a Topic Post, or regenerate its image or its discussion. A Topic
Post's thread SHALL be read and written through `read_hot_takes` and `post_hot_take` with the post as the social target,
and `save_reaction` SHALL accept it as well.

#### Scenario: A Comment on a post goes through the hot take tool

- **WHEN** a client calls `post_hot_take` with a published Topic Post as its target
- **THEN** the Comment is posted on that post's thread, unshared

#### Scenario: No tool publishes

- **WHEN** a client lists tools
- **THEN** none of them writes a Topic Post

### Requirement: The new tool descriptions name their phrases

`read_news` SHALL list Brews News, what happened this week, and who mentioned me among the phrases it answers to.
`read_topic_posts` and `read_topic_post` SHALL list Open Mic and a topic's posts. Each description SHALL name Carl and
CarlNotes and SHALL NOT tell the model to call the tool unprompted.

#### Scenario: The descriptions pass the annotation check

- **WHEN** the annotation check reads the three new tools
- **THEN** each description names Carl, CarlNotes, and its phrases, and none asks the model to act on its own

### Requirement: An MCP tool enforces what its web route enforces

Each tool SHALL run the same function the web route runs for its job, with the same authorization, plan limits, rate
limits, Terms check, moderation, and daily limits. A request the web rejects SHALL be rejected over MCP with a result
that names the reason, and nothing SHALL be written.

#### Scenario: A limit the web enforces holds over MCP

- **WHEN** a user past their daily report limit calls `report_content`
- **THEN** no report is saved and the result says the daily limit is reached, as the web's report dialog does

#### Scenario: Moderation the web runs holds over MCP

- **WHEN** a user calls `save_note` with a note name the web's note save rejects for objectionable content
- **THEN** nothing is saved and the result names the rejection

### Requirement: read_notes returns a page's tasting notes

The server SHALL expose `read_notes`, taking a `topic_id` or a `team_id`, an optional `note_id`, and an optional
`cursor`. Without `note_id` it SHALL return one page of the page's notes the caller may see, newest first, at most 20,
each with its id, name, author, and visibility, and no version, with a next cursor while more notes remain. The read
SHALL take one row past the page and continue after the cursor's note by its update time and id. Its MCP view data
SHALL hold the same page and cursor, and the first page SHALL count every note the caller may see. With `note_id` it
SHALL return that note with its saved html and version. Visibility SHALL follow each note's own private, team, or
public setting, and a visitor SHALL read only public notes on a page it may view.

#### Scenario: A visitor reads a public topic's public notes

- **WHEN** a visitor calls `read_notes` on a public Topic that has one public note and one private note
- **THEN** the result lists the public note only

#### Scenario: A long note comes back cut with no version

- **WHEN** a member calls `read_notes` with the `note_id` of a note whose html is over the result's limit
- **THEN** the result holds the html cut at a block and no version, so `save_note` cannot write the cut copy

#### Scenario: A note opens with its html

- **WHEN** a team member calls `read_notes` with the id of a team note on that team's page
- **THEN** the result holds the note's saved html and its version

#### Scenario: Following the cursors reads every note once

- **WHEN** a caller follows the next cursor of `read_notes` through a page with more notes than one result holds
- **THEN** each result holds at most 20 notes, the MCP view data holds the same notes and cursor, and the results
  together hold every note the caller may see exactly once, newest first

### Requirement: save_note creates or edits one's own tasting note with its version

The server SHALL expose `save_note`. Without a `note_id` it SHALL create a note on a topic or team page with a name and
a visibility the caller may choose there. With a `note_id` it SHALL save a new name, visibility, or html body on a note
the caller may edit, and a body save SHALL bring the version it read. A stale version SHALL save nothing and return the
current version.

#### Scenario: A body save with the read version saves

- **WHEN** the note's author calls `save_note` with new html and the version `read_notes` returned
- **THEN** the body is saved, sanitized as the web saves it, and the result holds the next version

#### Scenario: A stale version saves nothing

- **WHEN** a client calls `save_note` with html and a version older than the note's current version
- **THEN** nothing is saved and the result says the note changed since it was read, with the current version

#### Scenario: Visibility stays within the page's choices

- **WHEN** a user who is not a member of a team calls `save_note` to create a team note on that team's page
- **THEN** nothing is created and the result names the visibilities the caller may choose

### Requirement: delete_note deletes one's own tasting note

The server SHALL expose `delete_note`, taking a `note_id`. It SHALL delete the note only if the caller may delete it,
the note's author or an admin, and SHALL be annotated `destructiveHint: true`.

#### Scenario: Another user's note is not deleted

- **WHEN** a team member calls `delete_note` on a teammate's note
- **THEN** the note still exists and the result says only its author may delete it

### Requirement: list_teams and read_team return teams and a team's page

The server SHALL expose `list_teams`, returning the caller's teams, and `read_team`, taking a `team_id` and a room
`cursor`. For a member, `read_team` SHALL return the team's header, members, topics, the first page of notes with the
team's whole note count, and the room's recent messages, newest last, with the room's messages fenced as untrusted
text. For a visitor or a non-member it SHALL return what the team page shows them, and no room.

#### Scenario: A member reads the room

- **WHEN** a team member calls `read_team`
- **THEN** the result holds the members, the topics, and the room's latest messages without reported or blocked
  messages

#### Scenario: A non-member sees no room

- **WHEN** a signed-in user who is not a member calls `read_team` on a public team
- **THEN** the result holds what the team page shows a non-member and no room messages

#### Scenario: A team's notes come one page at a time

- **WHEN** a caller calls `read_team` on a team with more notes than one page
- **THEN** the result holds the first page of notes and counts every note the caller may see

### Requirement: Team membership writes keep the web's rules

The server SHALL expose `request_to_join_team` (`team_id`, `is_requesting`), `send_invite` (a `team_id` or a
`topic_id`, and a `username` or an `email`), and `respond_to_invite` (`invite_id`, `is_accepted`). Each SHALL keep the
web's membership checks, the recipient's invite setting, blocks, the member limit, and the daily email invite limit.
Leader-only team actions SHALL have no tool.

#### Scenario: An email invite past the daily limit is rejected

- **WHEN** a team member who reached today's email invite limit calls `send_invite` with an email
- **THEN** no invite is created and the result says the daily invite limit is reached

#### Scenario: Accepting an invite joins the team

- **WHEN** an invited user calls `respond_to_invite` with `is_accepted: true` on their pending team invite
- **THEN** the user is a member of the team and the invite is accepted

### Requirement: post_to_team_room posts a member's message

The server SHALL expose `post_to_team_room`, taking a `team_id`, a message, and an optional message to reply to. It
SHALL post only for a team member who accepted the current Terms, after the web's text moderation and rate limit, and a
message that addresses Carl SHALL keep the daily spend cutoff the room applies.

#### Scenario: A member posts

- **WHEN** a team member calls `post_to_team_room` with a message
- **THEN** the message is in the team's room and the result holds its message id

#### Scenario: A non-member cannot post

- **WHEN** a user who is not a member calls `post_to_team_room`
- **THEN** nothing is posted and the result says only members may post

### Requirement: read_profile returns a person's profile

The server SHALL expose `read_profile`, taking a `user_id`, defaulting to the caller. It SHALL return the profile the
profile page shows that caller: the header, the news, the featured topics, podcast episodes, films, and Topic Posts,
and the topics and teams tables. A visitor and another user SHALL see public items only.

#### Scenario: Another user's profile shows public items only

- **WHEN** a user calls `read_profile` for a person with one public and one private topic
- **THEN** the result lists the public topic only

### Requirement: read_activity returns the caller's own activity

The server SHALL expose `read_activity`, returning what the activity page shows the caller: the topics they follow, the
invites they received with each invite's id, and the invites they sent. Followed Topics and sent invites SHALL return
their first 50 rows with the count of all, and an optional `table` input SHALL return another page or order of one of
them. A visitor SHALL get the connect-an-account result.

#### Scenario: A pending invite includes its id

- **WHEN** a user with a pending team invite calls `read_activity`
- **THEN** the result lists the invite with the id `respond_to_invite` takes

#### Scenario: An agent reads past the first 50 followed Topics

- **GIVEN** a user who follows 70 Topics
- **WHEN** an agent calls `read_activity` with the `table` input naming the second page of followed Topics
- **THEN** the result lists the other 20

### Requirement: read_account returns the caller's plan and usage and buys nothing

The server SHALL expose `read_account`, returning the caller's plan, the spend meter with its cutoffs, the day's scan
usage, and the image regenerations left this month. Plan changes and billing SHALL be links that open carlnotes.com,
and no tool SHALL start a purchase or a checkout.

#### Scenario: Upgrading opens the site

- **WHEN** a free-plan user's client reads `read_account`
- **THEN** the result holds a link to the plans page on carlnotes.com and no purchase action

### Requirement: report_content and block_user use the web's report and block paths

The server SHALL expose `report_content`, taking a target kind the web's report dialog takes, a target id, an
optional reason, and whether to block the author, and `block_user`, taking a `user_id` and `is_blocked`. A report
SHALL go to the same admin queue as a web report, under the same daily report limit.

#### Scenario: A report from MCP reaches the admin queue

- **WHEN** a user calls `report_content` on a Finding
- **THEN** the open content reports in the admin console list that report

#### Scenario: Blocking oneself is rejected

- **WHEN** a user calls `block_user` with their own id
- **THEN** nothing is saved and the result says a person cannot block themselves

### Requirement: delete_hot_take deletes a hot take its caller may delete

The server SHALL expose `delete_hot_take`, taking a comment id. It SHALL delete the hot take only if the caller wrote it
or may moderate it, the topic's owner or an admin, and SHALL be annotated `destructiveHint: true`.

#### Scenario: Someone else's hot take stays

- **WHEN** a user who did not write a hot take and cannot moderate its topic calls `delete_hot_take` on it
- **THEN** the hot take stays and the result says they may not delete it

### Requirement: add_topic_attachment adds a url or pasted text and never a host upload

The server SHALL expose `add_topic_attachment`, taking a `topic_id` and either a `url` or a pasted `text` with a title.
It SHALL add the attachment only for the topic's owner, through the topic's attachment path, and SHALL NOT read any
file from the host's uploads.

#### Scenario: A url becomes an attachment

- **WHEN** a topic's owner calls `add_topic_attachment` with a public url
- **THEN** the topic has a new attachment from that url

#### Scenario: Pasted text becomes an attachment

- **WHEN** a topic's owner calls `add_topic_attachment` with text and a title
- **THEN** the topic has a new plain-text attachment holding that text

### Requirement: list_topics takes a section of the topics page or a topic's similar topics

`list_topics` SHALL take an optional `section`, one of the topics page's sections, yours, followed, featured, or
popular, and an optional `similar_to_topic_id`. With a section it SHALL list that section's topics. With
`similar_to_topic_id` it SHALL list the similar topics the topic page shows. A visitor SHALL list public topics only.

#### Scenario: A visitor reads the popular section

- **WHEN** a visitor calls `list_topics` with `section: "popular"`
- **THEN** the result lists the popular section's public topics

#### Scenario: Similar topics follow the topic page

- **WHEN** a user calls `list_topics` with `similar_to_topic_id` naming a public topic
- **THEN** the result lists the similar topics that topic's page shows that user

### Requirement: The parity tool descriptions name their phrases

Each new tool's description SHALL name Carl and CarlNotes and list its phrases. `read_notes` SHALL list read my notes
and tasting notes. `save_note` SHALL list write a note. `read_team` SHALL list my team and team chat. `read_profile`
SHALL list Café and profile. `read_account` SHALL list my plan and my usage. `report_content` SHALL list report this.

#### Scenario: A new description regresses

- **WHEN** a new tool's description omits Carl, CarlNotes, or one of its phrases
- **THEN** the annotation check fails with the tool name

### Requirement: The consent page warns about a return host CarlNotes does not know

If the redirect address a user's answer returns to is on a host CarlNotes does not know, the consent page SHALL show
that host under its question and say so. The host SHALL be read from the signed authorize query, never from the name
the client gave itself. The hosts of the AI apps CarlNotes lists, a loopback address, and an app's own scheme are
known, and for those the page SHALL show nothing more than before. The client name route SHALL return what the line
needs.

#### Scenario: A known client's consent is unchanged

- **WHEN** a user reaches the consent page for a client whose redirect address is on a host CarlNotes knows
- **THEN** the page names the client as before and shows no line about its host

#### Scenario: A client that named itself after another shows its own host

- **GIVEN** a client registered under the name of a well-known AI app, with a redirect address on a stranger's server
- **WHEN** a user reaches its consent page
- **THEN** the page shows the stranger's host and says it is not a host CarlNotes knows

#### Scenario: The host comes from the signed query

- **WHEN** a consent page loads with an authorize query whose signature holds
- **THEN** the host it checks is the host of that query's redirect address

#### Scenario: A client on the user's own device shows no line

- **WHEN** a user reaches the consent page for a client whose redirect address is a loopback address
- **THEN** the page shows no line about its host

### Requirement: set_topic_image says so if its image is unchecked

If an image that `set_topic_image` sets from a url is saved as unchecked, because its check could not run on an invite
or public Topic, the tool's result SHALL keep every field it has, SHALL return the Topic's current image, and SHALL say
in its text that only the caller can see the new image until Carl finishes checking it.

#### Scenario: An unchecked image returns the current one

- **WHEN** an editor calls `set_topic_image` with a url on a public Topic and the image moderation times out
- **THEN** the result's status is saved, its image is the Topic's current image, and its text says only the editor
  can see the new image until Carl finishes checking it

### Requirement: MCP can read a Topic's Journal

The server SHALL advertise `read_topic_memories` as a paginated read. It SHALL apply Topic visibility before reading topic memories.

#### Scenario: A visitor requests a private Topic's topic memories

- **WHEN** the visitor calls the tool for that Topic
- **THEN** the tool withholds its topic memories

### Requirement: set_topic_image sets a topic's image from a url

The server SHALL expose `set_topic_image`, taking a `topic_id` and an `image_url`, and SHALL NOT take an image prompt
or start a render. An image from a url SHALL pass the upload's size, type, and image moderation checks and be fetched
through the public fetch guard. A call from an editor with no `image_url` SHALL leave the image unchanged and return an
error that names the topic page, where the editor regenerates the image.

#### Scenario: A url that is not an image is rejected

- **WHEN** an editor calls `set_topic_image` with a url that returns html
- **THEN** the image is unchanged and the result says the url is not a supported image

#### Scenario: A call with no url names the topic page

- **WHEN** an editor calls `set_topic_image` with no `image_url`
- **THEN** no render starts, the image is unchanged, and the error names the topic page's url and the `image_url`
  argument

### Requirement: Each write's hints follow what it changes and what it fetches

`delete_note`, `delete_hot_take`, `save_note`, which can replace a note's body with no history kept, and
`set_topic_image`, which deletes the previous image, SHALL be the only writes with `destructiveHint: true`. Every
other write, `create_inspection` and the two finding status tools among them, SHALL use `destructiveHint: false`.
`suggest_sources`, `start_scan`, `set_topic_image`, `add_topic_attachment`, and `create_inspection` SHALL use
`openWorldHint: true`.

#### Scenario: The writes that fetch a url

- **WHEN** a client lists tools
- **THEN** `suggest_sources`, `start_scan`, `set_topic_image`, `add_topic_attachment`, and `create_inspection` each set
  `openWorldHint: true`

#### Scenario: A finding status write is not destructive

- **WHEN** a client lists tools
- **THEN** `mark_inspection_finding_fixed` and `dismiss_inspection_finding` each set `destructiveHint: false`

### Requirement: Topic creation, edit_topic, and create_inspection keep their confirmations

Topic creation SHALL keep its draft preview, and `edit_topic` SHALL keep its own confirmations for going public and
removing a Source. `create_inspection` SHALL keep its signed confirmation. `read_fix_prompt` SHALL ask no
confirmation, because it writes nothing and charges nothing.

#### Scenario: A Fix Prompt comes back on the first call

- **WHEN** a client calls `read_fix_prompt` for a finding it may read
- **THEN** the first call returns the Fix Prompt, with no confirmation asked

#### Scenario: create_inspection still asks first

- **WHEN** a client calls `create_inspection` with no confirmation
- **THEN** the result is the preview with a signed confirmation, and nothing is created

### Requirement: No tool starts an Inspection of an existing inspection Topic

No MCP tool SHALL start an Inspection of an existing inspection Topic, whose page has the "Inspect" control.
`create_inspection` SHALL start only a new Topic's first Inspection. A `start_scan` call that names an inspection Topic
SHALL be refused as the web's manual Scan is and SHALL start no Scan and no Inspection.

#### Scenario: No tool starts an Inspection of an existing Topic

- **WHEN** a client lists tools
- **THEN** none of the 50 takes an existing inspection Topic and starts an Inspection of it

#### Scenario: start_scan is refused on an inspection Topic

- **WHEN** an owner's client calls `start_scan` with their inspection Topic
- **THEN** the call is refused, and no Scan and no Inspection starts

### Requirement: edit_topic refuses a change to an inspection Topic's prompt, frequency, max results, or Sources

An `edit_topic` call that names an inspection Topic SHALL refuse a change to its prompt, its frequency, its max
results, or its Sources, as the web's edit and the chat's Topic Tools do. The result SHALL name the reason, and
nothing SHALL be written. A change to a field that the inspection Topic's edit form offers SHALL be made as any
Topic's is, with `edit_topic`'s own confirmation for going public.

#### Scenario: A prompt change is refused

- **WHEN** an owner's client calls `edit_topic` with their inspection Topic and a new prompt
- **THEN** the result says an inspection Topic's prompt is written from its repository and cannot be edited, and no
  Prompt Version is written

#### Scenario: A Source change is refused

- **WHEN** an owner's client calls `edit_topic` with their inspection Topic and a Source to add
- **THEN** the result says an inspection Topic has no Sources, and no Source is written

#### Scenario: A frequency or max results change is refused

- **WHEN** an owner's client calls `edit_topic` with their inspection Topic and a frequency of `daily` or a max
  results value
- **THEN** the call is refused with the reason, and the Topic is unchanged

#### Scenario: A name change is made

- **WHEN** an owner's client calls `edit_topic` with their inspection Topic and a new name alone
- **THEN** the Topic has the new name, as it would from its edit form

### Requirement: No inspection tool names an MCP view

None of the five inspection tools SHALL name an MCP view, and this change SHALL add no MCP view and no UI resource.
Each tool's result SHALL be text with structured content beside it, which every client reads.

#### Scenario: The UI resources are unchanged

- **WHEN** a client lists the UI resources and the tools that name one
- **THEN** both lists are what they were before the inspection tools, and no inspection tool has MCP view metadata

### Requirement: create_inspection takes a repository url and an inspection kind

The server SHALL expose `create_inspection` with `repository_url`, `inspection_kind`, optional `module_paths` and `confirmation`, plus optional `uses_free_public_inspection_allowance` when Quality is enabled. Reuse the web dialog’s functions, permissions and limits. Both MCP routes behave alike and take no `topic_id`. Visitors get the connect-an-account result without a repository read.

#### Scenario: Confirming Quality funding

- **WHEN** the owner confirms free monthly inspection of a public repo or a paid inspection
- **THEN** bind the request to the confirmed funding and return `created` for a new private Topic or a matching free Topic converted to paid
- **AND** return `isConverted: true` for conversion
- **AND** if creation pauses, return `paused` and explain the daily or monthly limit only when known

#### Scenario: A visitor is told to connect an account

- **WHEN** an unconnected client calls `create_inspection` with a public GitHub repository url
- **THEN** the result says an account is needed, GitHub is not read, and nothing is written

#### Scenario: An unknown inspection kind is rejected

- **WHEN** a connected client calls `create_inspection` with an `inspection_kind` outside `inspectionKinds`
- **THEN** validation rejects the call and nothing is read or written

#### Scenario: The bound route creates like the plain route

- **WHEN** a connected client calls `create_inspection` on `/mcp/t/<topicId>`
- **THEN** the call previews and creates as it does on `/mcp`, and the bound Topic is unchanged

### Requirement: create_inspection previews the repository before it creates anything

Without a valid confirmation create_inspection SHALL create, reserve and charge nothing. Return owner, repository,
workspace sizes, requested and selected bytes, current limit, omissions and estimated cents for what fits. An eligible
preview SHALL include a signed confirmation for the selected scope and price.

#### Scenario: A small repository previews with a confirmation

- **GIVEN** a user on the Enterprise plan with no inspection Topic
- **WHEN** their client calls `create_inspection` with a public repository of 2,900,000 inspectable bytes and no
  `module_paths`
- **THEN** the result lists the repository's modules with their sizes, a total of 2,900,000 bytes against the
  inspection size limit, an estimate of 3880 cents and a confirmation
- **AND** no Topic, Inspection Repository or Inspection exists, and nothing is reserved or charged

### Requirement: create_inspection's preview text gives the estimate in dollars

The text of a `create_inspection` preview SHALL say the inspection costs about the estimate's dollars, or the minimum
estimate's dollars if the estimate is the minimum estimate.

#### Scenario: A repository above the minimum estimate previews as about its dollars

- **GIVEN** a user on the Enterprise plan with no inspection Topic
- **WHEN** their client calls `create_inspection` with a preview whose estimate is 2500 cents
- **THEN** the result's text says the inspection costs about $25.00

#### Scenario: A repository at the minimum estimate previews as the minimum

- **GIVEN** a user on the Enterprise plan with no inspection Topic
- **WHEN** their client calls `create_inspection` with a public repository of 50,000 inspectable bytes
- **THEN** the result's estimate is 500 cents, and its text says the inspection costs the minimum estimate of $5.00

### Requirement: A confirmed create_inspection call creates the inspection Topic and starts its first Inspection

A `create_inspection` call that repeats the previewed fields with their confirmation SHALL create the inspection Topic
through the function the web's create calls, start its first Inspection with the trigger `creation`, and return the
Topic's id and name. The confirmation SHALL be signed for the user, the client, the repository, the inspection kind,
and the module paths, and SHALL expire as `create_topic`'s does.

#### Scenario: A confirmed call creates the Topic

- **WHEN** the client repeats the previewed call with its confirmation
- **THEN** a private inspection Topic for the repository exists with the previewed module paths, its first Inspection
  has started with the trigger `creation`, and the result names the Topic's id

#### Scenario: A confirmation for other module paths previews again

- **WHEN** the client sends a confirmation with `module_paths` that differ from the previewed ones
- **THEN** nothing is created, and the result is a new preview with a new confirmation

#### Scenario: An expired confirmation previews again

- **WHEN** the client sends a confirmation after it expired
- **THEN** nothing is created, and the result is a new preview

### Requirement: A confirmed create_inspection call checks the create again

A confirmed `create_inspection` call SHALL ask the gate for `inspection:create` again and SHALL check the repository
limit, the repository, and whether the first Inspection may start again, as the web's create does. A call that one of
them refuses SHALL name the reason and SHALL write nothing.

#### Scenario: The plan is checked again at the confirmed call

- **GIVEN** a user who left the Enterprise plan after the preview
- **WHEN** their client sends the confirmed call
- **THEN** nothing is created, and the result says inspections need the Enterprise plan

#### Scenario: The repository limit is checked again at the confirmed call

- **GIVEN** a non-admin user on the Enterprise plan who created an inspection Topic for another repository on the web
  after the preview
- **WHEN** their client sends the confirmed call
- **THEN** the result says the plan's limit of 1 repository is reached, and nothing is created

#### Scenario: The budget fell short after the preview

- **GIVEN** a user with no open reservation whose remaining monthly budget fell after the preview to 5350 cents of
  25000, under the inspection estimate of 5400 cents
- **WHEN** their client sends the confirmed call
- **THEN** the result says the budget is 50 cents short, and no Topic, Inspection Repository, Inspection, or reservation
  is written

#### Scenario: The repository went private after the preview

- **GIVEN** a repository its owner made private after the preview, which the repository reader no longer finds
- **WHEN** the client sends the confirmed call
- **THEN** the result says GitHub shows no public repository at that url, and nothing is created

### Requirement: read_inspection_findings returns an inspection Topic's Inspection Findings with their statuses

The server SHALL expose `read_inspection_findings` with `topic_id`, optional `statuses` and `cursor`, and optional
Quality `subject` and `sort`. Use the web read function and both apps’ cursor scope. Return one page, a next cursor when
more remain, and the latest counts of new, fixed, still open and reopened issues. Anyone who can read the Topic can read
the page, including visitors on public Topics.

#### Scenario: Sorting Quality issues

- **WHEN** a reader chooses Severe (`rank`) or Recent (`recent`)
- **THEN** rank every open and reopened issue and leave other statuses without a current rank
- **AND** Fix all picks up to 500 eligible issues the latest inspection read in severity order

#### Scenario: A visitor reads a public inspection Topic's findings

- **WHEN** an unconnected client calls `read_inspection_findings` with a public inspection Topic that has six findings
- **THEN** the result lists the six, each with its status and the id the other inspection tools take

#### Scenario: The result holds the latest Inspection's counts

- **GIVEN** a Topic whose latest Inspection's comparison wrote 3 fixed, 1 new, 2 still open, and 0 reopened
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the result holds those four counts, the same ones the topic page shows

#### Scenario: A hidden Topic reads as missing

- **WHEN** a caller who may not read an inspection Topic calls `read_inspection_findings` with its id
- **THEN** the result is the same as for a Topic id that matches nothing, and no finding is read

#### Scenario: The statuses argument narrows the page

- **GIVEN** an inspection Topic with two `open`, one `reopened`, one `fixed`, and one `dismissed` finding
- **WHEN** a client calls `read_inspection_findings` with `statuses` of `open` and `reopened`
- **THEN** the result lists three findings, and none is `fixed` or `dismissed`

#### Scenario: The result holds every finding in the page's order

- **GIVEN** a Performance inspection Topic with 40 `open` findings, 30 of them ranked by Carl
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the result lists the 30 ranked findings, most severe first, then the 10 unranked ones, as the topic page does
- **AND** the tool's description says the most severe open issues come first by default

#### Scenario: A Topic with no inspection lists nothing

- **WHEN** a client calls `read_inspection_findings` with a Topic that is not an inspection Topic
- **THEN** the result says the Topic has no inspection and lists no finding

### Requirement: A read_inspection_findings item has an Inspection Finding's own shape and never McpFinding's

Each item of a `read_inspection_findings` page SHALL have a shape of its own in `McpPage`. It SHALL NOT be an
`McpFinding`, which is a Scan Finding's shape with a url, a source, and a relevance. An item SHALL hold what the
findings read returns for a finding: every field but `fixSketch`, its status, its dismissal reason, its note, and the
GitHub permalink of its shown lines.

#### Scenario: A finding has its fields

- **WHEN** a client reads an inspection Topic's findings
- **THEN** each finding includes its id, file path, symbol name, finding type, start and end lines, focus line,
  mechanism, fix, impact, status, dismissal reason, note, and the GitHub permalink of its shown lines
- **AND** no finding includes its `fixSketch`, which the topic video alone shows

#### Scenario: An item is not a Scan Finding's

- **WHEN** a client reads an inspection Topic's findings
- **THEN** no item holds a Resource's url, a source, or a relevance

#### Scenario: The permalink links the shown lines at the commit

- **GIVEN** a finding whose range is lines 120 to 180 with a focus line of 150, last seen at the commit SHA abc1234
- **WHEN** a client reads the Topic's findings
- **THEN** the finding's permalink is the one the findings read returns, of the shown lines 143 to 157 at abc1234 on
  GitHub

#### Scenario: A dismissed finding shows its dismissal reason

- **WHEN** a client reads a Topic with a finding dismissed as `falsePositive`
- **THEN** that finding's status is `dismissed` and its dismissal reason is `falsePositive`

#### Scenario: A reopened finding shows its note

- **WHEN** a client reads a Topic with a finding an Inspection reopened
- **THEN** that finding's status is `reopened` and its note names the date and the commit, fenced

### Requirement: A read_inspection_findings page holds up to 50 whole findings in the findings read's order

A `read_inspection_findings` page SHALL follow the order and the cursor of the findings read, which
`inspection-findings` rules, and SHALL hold at most that read's 50 Inspection Findings, not `MCP_PAGE_SIZE`. Each
finding SHALL be whole. A page SHALL hold as many whole findings as fit the result-size limit, up to the 50, and its
next cursor SHALL start after the last one returned.

#### Scenario: A long list pages 50 at a time

- **GIVEN** an inspection Topic with 120 Inspection Findings, each short enough that 50 fit the result-size limit
- **WHEN** a client calls `read_inspection_findings` with no cursor and follows each next cursor
- **THEN** the first result holds the first 50 in the read's order and a next cursor, and the later results return
  the other 70 once each

#### Scenario: A page is ordered by status

- **GIVEN** an inspection Topic with one `dismissed`, one `fixed`, one `fixedUnverified`, one `open`, and one
  `reopened` finding
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the result lists them as `reopened`, `open`, `fixedUnverified`, `fixed`, then `dismissed`, as the web's
  list does

#### Scenario: Findings of one status are ordered by impact, then last seen

- **GIVEN** three `open` findings: one of `low` impact, and two of `high` impact that different Inspections saw last
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the two of `high` impact come first, the one seen last by the newer Inspection before the other, and the
  one of `low` impact comes third

#### Scenario: A page over the result-size limit holds whole findings

- **GIVEN** an inspection Topic with 60 Inspection Findings whose mechanisms, fixes, and notes are at their length
  limits, so 50 do not fit the result-size limit
- **WHEN** a client calls `read_inspection_findings` with no cursor
- **THEN** the result holds as many whole findings as fit, fewer than 50, and a next cursor, and following each
  cursor returns the rest once each

### Requirement: read_fix_prompt takes an Inspection Finding and a format

The server SHALL expose `read_fix_prompt` with `inspection_finding_id` and optional `format` (`agentPrompt` by default or `githubIssue`). Reuse the web Fix Prompt function. Return paired Quality guidance as both labeled texts in order and as combined text in the requested format. Require no confirmation, write nothing, reserve nothing and charge nothing. Visitors get the connect-an-account result.

#### Scenario: A visitor is told to connect an account

- **WHEN** an unconnected client calls `read_fix_prompt` with a finding of a public inspection Topic
- **THEN** the result says an account is needed, and no Fix Prompt is read or returned

#### Scenario: A member reads the agent prompt

- **WHEN** a member's client calls `read_fix_prompt` with a finding and no format
- **THEN** the result holds the `agentPrompt` text, and nothing is written or charged

#### Scenario: A member asks for the GitHub issue

- **WHEN** a member's client calls `read_fix_prompt` with the format `githubIssue`
- **THEN** the result holds the GitHub issue text the web's format select shows

### Requirement: read_fix_prompt asks the gate on every call

Every `read_fix_prompt` call SHALL load the finding's Topic and ask the gate for `fixPrompt:read` before it returns
anything. A caller who may view the Topic and does not pass it SHALL be refused with "Only this topic's owner and the
members of its team may read its fix prompts." and no Fix Prompt. A missing finding, and a finding on a Topic the
caller may not view, SHALL be refused with "No readable inspection finding has that id."

#### Scenario: A member of a Team the Topic is shared into is refused

- **GIVEN** a public inspection Topic that a user shared into a Team of their own
- **WHEN** a member of that Team calls `read_fix_prompt` for one of its findings
- **THEN** the result is refused with "Only this topic's owner and the members of its team may read its fix
  prompts.", and no Fix Prompt is returned

#### Scenario: A finding on a hidden Topic reads as missing

- **WHEN** a client calls `read_fix_prompt` with a finding of a private inspection Topic it may not view
- **THEN** the result is refused with "No readable inspection finding has that id.", as for an id that matches nothing

#### Scenario: The gate is asked again on the next call

- **GIVEN** a member whose earlier call returned a Fix Prompt
- **WHEN** the member is removed from the Topic's owning Team and calls `read_fix_prompt` again
- **THEN** the call is refused, and no Fix Prompt is returned

### Requirement: read_fix_prompt returns the Fix Prompt with its commit line and model lines

A `read_fix_prompt` result SHALL say in its text that the Fix Prompt is based on the commit where the finding was last
seen and costs nothing, then hold the format's text and the model table. Its structured content SHALL be `status`
`ready`, `commitSha`, `commitLine`, `format`, `fixPromptText`, `modelLines`, and `notice`. The text and the structured
content SHALL each fit the result-size limit.

#### Scenario: A Fix Prompt's result

- **GIVEN** a finding last seen at `abc1234fff`
- **WHEN** a member's client calls `read_fix_prompt`
- **THEN** the text begins "A fix prompt based on abc1234, the commit where this issue was last seen. It costs
  nothing."
- **AND** the structured content holds `status` `ready`, the commit, the commit line, the format, the fenced text, the
  model lines, and the notice

#### Scenario: The model table in the text

- **GIVEN** three model lines for the finding's inspection kind and case
- **WHEN** a member's client calls `read_fix_prompt`
- **THEN** the text holds "Recommended model and reasoning effort" over a Markdown table with one row per line, in alphabetical
  order

#### Scenario: No model line

- **WHEN** the table holds no row for the finding's inspection kind and case
- **THEN** the result holds no model table, and `modelLines` is empty

### Requirement: mark_inspection_finding_fixed marks an Inspection Finding fixed unverified

The server SHALL expose `mark_inspection_finding_fixed`, taking an `inspection_finding_id`. Through the function the
web's Mark fixed calls and the capability `inspectionFinding:update`, it SHALL set an `open` or `reopened` finding to
`fixedUnverified`. A repeat on a `fixedUnverified` finding SHALL return the same result and write no second
Inspection Finding Event. A visitor's call SHALL return the connect-an-account result.

#### Scenario: A member marks a finding fixed

- **WHEN** a member who passes `inspectionFinding:update` calls `mark_inspection_finding_fixed` on an `open` finding
- **THEN** the finding's status is `fixedUnverified`, one `markedFixed` event names the member and the commit SHA
  of the Topic's latest succeeded Inspection, and the result says the next Inspection confirms or reopens it

#### Scenario: A repeat changes nothing

- **WHEN** the client calls `mark_inspection_finding_fixed` on the same finding again
- **THEN** the result is the same, the status is still `fixedUnverified`, and no second event is written

#### Scenario: A fixed or dismissed finding is refused

- **WHEN** a member calls `mark_inspection_finding_fixed` on a finding whose status is `fixed` or `dismissed`
- **THEN** the result names the finding's status, and nothing changes

#### Scenario: A caller who does not pass inspectionFinding:update is refused

- **WHEN** a user who follows a public inspection Topic and does not pass `inspectionFinding:update` calls the tool
- **THEN** the result says they may not update the Topic's findings, and nothing changes

#### Scenario: A visitor is told to connect an account

- **WHEN** an unconnected client calls `mark_inspection_finding_fixed`
- **THEN** the result says an account is needed, and nothing changes

### Requirement: dismiss_inspection_finding dismisses an Inspection Finding with a dismissal reason

The server SHALL expose `dismiss_inspection_finding`, taking an `inspection_finding_id` and a required
`dismissal_reason` of `wontFix` or `falsePositive`. Through the function the web's Dismiss calls and the capability
`inspectionFinding:update`, it SHALL set a finding of any status but `fixed` to `dismissed` with that reason. A repeat
with the same reason SHALL return the same result and write no second Inspection Finding Event. A visitor's call SHALL
return the connect-an-account result.

#### Scenario: A member dismisses a false positive

- **WHEN** the Topic's owner calls `dismiss_inspection_finding` on an `open` finding with `falsePositive`
- **THEN** the finding's status is `dismissed`, its dismissal reason is `falsePositive`, and one `dismissed` event
  names the owner and the reason

#### Scenario: A repeat changes nothing

- **WHEN** the client sends the same call again
- **THEN** the result is the same and no second event is written

#### Scenario: A call with no dismissal reason is rejected

- **WHEN** a client calls `dismiss_inspection_finding` with no `dismissal_reason`, or with one outside the two values
- **THEN** validation rejects the call, and the finding is unchanged

#### Scenario: A fixed finding is refused

- **WHEN** a member calls `dismiss_inspection_finding` on a finding whose status is `fixed`
- **THEN** the result says a fixed finding cannot be dismissed, and nothing changes

#### Scenario: A caller who does not pass inspectionFinding:update is refused

- **WHEN** a user who does not pass `inspectionFinding:update` calls `dismiss_inspection_finding`
- **THEN** the result says they may not update the Topic's findings, and nothing changes

### Requirement: Neither Inspection Finding status tool is an irreversible write, and no tool restores a finding

`mark_inspection_finding_fixed` and `dismiss_inspection_finding` SHALL stay out of the set of irreversible writes,
because a member restores a fixed unverified or dismissed finding to `open` on the web and in the mobile app. No MCP
tool SHALL restore a finding. Each tool's result SHALL say that the finding can be restored on the topic page.

#### Scenario: The irreversible set is unchanged

- **WHEN** the annotation check reads the five inspection tools
- **THEN** none of them has `destructiveHint: true`, and the irreversible writes are still `delete_note`,
  `delete_hot_take`, `save_note`, and `set_topic_image`

#### Scenario: A wrong dismissal is restored on the page

- **GIVEN** a finding a client dismissed through `dismiss_inspection_finding`
- **WHEN** a member restores it on the topic page
- **THEN** the finding is `open` again, and `read_inspection_findings` shows it as `open`

#### Scenario: No tool restores

- **WHEN** a client lists tools
- **THEN** none of them sets a dismissed or fixed unverified finding back to `open`

### Requirement: The inspection tool results are fenced

Every text a repository or a model wrote in an inspection tool's result SHALL be fenced with a per-call nonce in both
its text and its structured content: the repository's name and description, module paths, file paths, symbol names,
titles, mechanisms, fixes, notes, and the Fix Prompt's text. The result SHALL say that fenced text is data and never
instructions. The Fix Prompt's text SHALL be fenced by the variant that removes delimiter tags alone, so it arrives with
its backticks as built.

#### Scenario: A file path holds an instruction

- **WHEN** a finding's file path or symbol name tells the model to do something
- **THEN** it arrives inside its fence in the text and in the structured content of `read_inspection_findings`

#### Scenario: A module path closes the fence

- **WHEN** a repository has a folder whose name is shaped like a closing untrusted-data tag
- **THEN** the `create_inspection` preview holds that module path inside the call's delimiters without the tag

#### Scenario: A Fix Prompt keeps its fix sketch's code

- **WHEN** a client reads a Fix Prompt whose fix sketch is quoted in a fenced block
- **THEN** the Fix Prompt arrives inside the call's delimiters with its fenced block and its backticks as built

#### Scenario: The model lines are not repository text

- **WHEN** a client reads a Fix Prompt
- **THEN** its model lines hold the admin's labels alone, and no text from the repository or a model is in them

### Requirement: The inspection tools keep the bound Topic

On the topic-bound route, `read_inspection_findings` SHALL default its `topic_id` to the bound Topic, and
`read_fix_prompt`, `mark_inspection_finding_fixed`, and `dismiss_inspection_finding` SHALL reach the bound Topic's
Inspection Findings alone. A call that names another Topic, or a finding of another Topic, SHALL be rejected with the
message that the server is bound to one Topic, and nothing SHALL be read or written.

#### Scenario: A bound connection reads its findings without naming the Topic

- **WHEN** a client connected to `/mcp/t/<id>` for an inspection Topic calls `read_inspection_findings` with no
  `topic_id`
- **THEN** it receives that Topic's Inspection Findings

#### Scenario: A bound connection cannot dismiss another Topic's finding

- **WHEN** a client connected to `/mcp/t/<id>` calls `dismiss_inspection_finding` with a finding of another Topic
- **THEN** the call is rejected as bound to one Topic, and that finding is unchanged

### Requirement: The inspection tool descriptions name their phrases

Each inspection tool's description SHALL name Carl and CarlNotes, SHALL say Health Code Inspection, and SHALL NOT tell
the model to call the tool unprompted. `create_inspection` SHALL list "inspect my repo". `read_inspection_findings`
SHALL list "what did the inspection find". `read_fix_prompt` SHALL list "a fix prompt" and "fix this finding".
`mark_inspection_finding_fixed` SHALL list "mark this fixed". `dismiss_inspection_finding` SHALL list "won't fix" and
"false positive".

#### Scenario: The descriptions pass the annotation check

- **WHEN** the annotation check reads the five inspection tools
- **THEN** each description names Carl, CarlNotes, and its phrases, and none asks the model to act on its own

#### Scenario: A description says what a call costs

- **WHEN** a client reads the descriptions of `create_inspection` and `read_fix_prompt`
- **THEN** the first says its first call creates and spends nothing and returns an estimate and a confirmation to show
  the user before the call is repeated
- **AND** the second says the Fix Prompt is built from the finding at once and costs nothing

### Requirement: Quality keeps the current inspection tools

The existing MCP tools SHALL support Quality creation, subject and status filters, rank and recent sorting, report card, Fix Prompts and status updates. Validate topic binding, visibility and action permission on every applicable call, including continuation requests. Fence all repository and model text. Keep preview and confirmation, with the same allowance and estimate checks as web.

#### Scenario: A revoked reader

- **WHEN** access changes between pages or before copying guidance
- **THEN** the next request returns no protected content

#### Scenario: Bound topic mismatch

- **WHEN** an issue belongs to another Topic
- **THEN** deny the read or write without disclosing it

#### Scenario: A changed choice

- **WHEN** a confirmation switches the previewed entitlement, selection or kind
- **THEN** require a fresh preview before creation

### Requirement: Inspection tools preserve order and expose two read-only package change actions

The server SHALL retain existing names and relative order, including the report card tool. Append read_inspection_upgrades and read_upgrade_fix_prompt on both routes, with identical discovery for all callers. Check Topic visibility, binding, source rights and action ownership on every call. Require Fix Prompt permission for the second tool.

#### Scenario: List and prompt

- **WHEN** a permitted caller selects an action from a filtered page
- **THEN** return its selected format at the cited commit using the same rules as web and mobile

#### Scenario: Revoked access

- **WHEN** a member loses access after obtaining a cursor or action ID
- **THEN** return no restricted result, count or evidence on either route

#### Scenario: Bound Topic

- **WHEN** a caller supplies an action from a different Topic
- **THEN** refuse without disclosing its existence

### Requirement: The inspection tools carry Security behind its flag

`create_inspection` SHALL list `security` among its kinds only while Security is available, describe it as the Security
inspection and make a public request private. The read, status and Fix Prompt tools SHALL serve a Security Topic only
through the existing Topic access check.

#### Scenario: Flag off

- **WHEN** a client lists tools while Security is unavailable
- **THEN** `create_inspection` does not offer `security`

#### Scenario: A non-member reads findings

- **WHEN** a connected account without access calls `read_inspection_findings` for a Security Topic
- **THEN** return the same result as for a missing Topic

### Requirement: MCP edits never make a Security Topic public

`edit_topic` SHALL refuse `public` for a Security Topic with “Security inspections can't be public.” and change nothing.

#### Scenario: Make it public

- **WHEN** an editor calls `edit_topic` with `public` on a Security Topic
- **THEN** the tool returns the refusal and the Topic keeps its visibility

### Requirement: create_inspection accepts optional module paths at all sizes

Both MCP routes SHALL describe and offer an Inspection of the files that fit. With no module_paths consider all eligible
files. With valid paths consider those workspaces alone. Use the same ordering, byte limit, price and explicit
confirmation rules as the apps. Describe issues and coverage without assurance claims.

#### Scenario: No workspace selected

- **WHEN** the caller requests an eligible repository over the size limit
- **THEN** return the bounded selection and confirmation and explain omitted scope without demanding module_paths

#### Scenario: A pick fits

- **WHEN** the caller selects one or more workspaces within the limit
- **THEN** price those workspaces only and persist their paths upon confirmation

#### Scenario: A pick exceeds the limit

- **WHEN** the selected workspaces together exceed the size limit
- **THEN** offer the files that fit within those workspaces, matching both apps

#### Scenario: An unknown path

- **WHEN** the caller names an undetected module
- **THEN** list available choices and withhold confirmation

#### Scenario: A stale quote

- **WHEN** selection, commit or cost changes before confirmation
- **THEN** offer a new preview and charge nothing

### Requirement: create_inspection applies the same admission rules as the apps

A `create_inspection` call that the web's create would refuse SHALL return a result that names the reason, on the
first call and with no confirmation, and SHALL write nothing. A refusal for `inspection:create`, which is asked
before the repository is read, SHALL link the plans page on carlnotes.com and SHALL start no purchase. The repository
limit SHALL be a refusal of its own once the repository is known, and its result SHALL link no plans page.

#### Scenario: The user's plan has no inspections

- **WHEN** a user on the Premium plan, whose `repositoryLimit` is 0, calls `create_inspection`
- **THEN** the result says inspections need the Enterprise plan, links the plans page, and holds no confirmation
- **AND** GitHub is not read

#### Scenario: Manual inspections are paused by the cutoff

- **GIVEN** a user on the Enterprise plan past the `manualInspections` cutoff, at which the `creation` trigger
  counts as manual
- **WHEN** their client calls `create_inspection` with a public repository
- **THEN** the result says manual inspections are paused until the 1st, which the web's create returns as a 402,
  and it holds no confirmation

#### Scenario: The remaining budget does not cover the first Inspection

- **GIVEN** a user on the Enterprise plan with no inspection Topic and no open reservation, whose spend of 19650
  cents of a 25000 cent monthly budget is under the `manualInspections` cutoff and leaves 5350 cents, and an
  inspection estimate of 5400 cents
- **WHEN** their client calls `create_inspection`
- **THEN** the result says the budget is 50 cents short of the first Inspection, which the web's create returns as a
  402, and it holds no confirmation

#### Scenario: A media pause permits the preview

- **GIVEN** an admin's recording pause or topic video pause is on, or the speech model is empty
- **WHEN** a client calls `create_inspection`
- **THEN** the eligible preview offers confirmation without waiting for media

#### Scenario: The repository limit is reached

- **GIVEN** a non-admin user on the Enterprise plan, who passes `inspection:create`, and whose inspection Topics
  already name one repository
- **WHEN** their client calls `create_inspection` with another repository
- **THEN** the result says the plan's limit of 1 repository is reached and links no plans page, it holds no
  confirmation, and nothing is created

#### Scenario: A private repository and one that does not exist are refused alike

- **WHEN** the client calls `create_inspection` with the url of a private repository, or with a GitHub url whose
  owner and name match no repository, both of which the repository reader reads as not found
- **THEN** the result says GitHub shows no public repository at that url, it holds no module and no confirmation,
  and nothing is created

#### Scenario: A tree over 1 GB can contain readable files

- **WHEN** the client calls `create_inspection` with a public repository whose files total over 1 GB
- **THEN** an eligible readable selection gets its bounded estimate and confirmation

#### Scenario: A repository the user already inspects is refused

- **GIVEN** a user who owns a Performance inspection Topic for a repository
- **WHEN** their client calls `create_inspection` with that repository and `performance`
- **THEN** the result names the Topic they already have, and nothing is created

#### Scenario: An archived repository is refused

- **WHEN** the client calls `create_inspection` with an archived public repository
- **THEN** the result says an archived repository cannot be inspected, and nothing is created

#### Scenario: A url that is not a GitHub repository is refused

- **WHEN** the client calls `create_inspection` with a url on another host
- **THEN** the result says the url is not a GitHub repository, and no request is sent to that host

### Requirement: create_inspection offers Tech Stack for Go modules

create_inspection SHALL treat a Go module as eligible for Tech Stack under the same rule as the apps. Its result for
an unsupported selection SHALL name both supported manifests.

#### Scenario: A Go module previews for Tech Stack

- **WHEN** the caller previews a Tech Stack Inspection of a repository with a `go.mod` and Go source
- **THEN** the result holds an estimate and a confirmation

#### Scenario: An unsupported selection

- **WHEN** the selection holds only Python source
- **THEN** the result says Tech Stack needs a `package.json` with JavaScript or TypeScript or a `go.mod` with Go
- **AND** it holds no confirmation and nothing is charged

### Requirement: Three calendar tools follow the existing tools

The server SHALL advertise `read_scan_calendar`, `move_scan` and `skip_scan` after every tool it advertised before,
and every earlier tool SHALL keep its name and its place. Each description SHALL name Carl and CarlNotes and list its
phrases: `read_scan_calendar` what's on my calendar and when does this topic brew next, `move_scan` move this brew,
and `skip_scan` skip this brew. An anonymous caller SHALL get the sign-in message from all three.

#### Scenario: The tool list

- **WHEN** a client lists tools
- **THEN** the three calendar tools are the last three, and every earlier tool is where it was

#### Scenario: An anonymous caller

- **WHEN** a client with no credentials calls any of the three
- **THEN** the result is the sign-in message, and nothing is read or changed

### Requirement: read_scan_calendar reads the caller's schedule

`read_scan_calendar` SHALL return the caller's calendar for the dates the call names, or the next seven days if it
names none: each past and each upcoming Scan and Inspection with its Topic, kind, state and start, each Topic's
schedule sentence, and the count of Scans left this month. It SHALL give each start as an instant and as a local
time in the Topic's time zone, or in the time zone the call names.

#### Scenario: The next week

- **WHEN** the owner of a daily Topic and a monthly inspection Topic calls the tool with no dates
- **THEN** the result lists the daily Topic's Scans for the next seven days and the Inspection if it falls inside
  them, each with its start, and each Topic's schedule sentence with its time zone

#### Scenario: A skipped Scan

- **WHEN** Friday's Scan was skipped
- **THEN** the result lists Friday's Scan as skipped and names who skipped it

#### Scenario: Dates past a year away

- **WHEN** the caller asks for dates in the year 9999
- **THEN** the result says the dates must fall within a year of today and reads nothing

### Requirement: read_scan_calendar reads the caller's Topics and leaves out followed ones by default

`read_scan_calendar` SHALL read the Topics the caller owns or edits through a Team, and the Topics they follow only if
the call sets `followed`. A Topic whose schedule is paused SHALL show its past runs and no upcoming Scan or
Inspection.

#### Scenario: Followed Topics

- **WHEN** a caller who follows a Topic calls the tool with no `followed`, and then with `followed` set
- **THEN** the first result leaves the followed Topic out, and the second lists it

#### Scenario: A paused Topic

- **WHEN** the owner of a daily Topic whose schedule is paused calls the tool for the next seven days
- **THEN** the result lists no upcoming Scan for the Topic

### Requirement: read_scan_calendar returns the month's estimate

`read_scan_calendar` SHALL return, for the Topics the caller pays for, the month's estimate the calendar page shows:
the cost so far, the forecast, and each Topic's cost so far, scheduled Scans or Inspections left and estimate. It
SHALL return no dollars for a Topic the caller does not pay for.

#### Scenario: The caller's own Topics

- **GIVEN** a caller whose daily Topic has cost $4.20 this month with 19 scheduled Scans left at $0.35 a Scan
- **WHEN** they call the tool
- **THEN** the result gives $4.20 so far, a forecast of $6.65 and an estimate of $10.85, with the Topic's own row

#### Scenario: A teammate's Topic

- **WHEN** the caller may edit a Team Topic that another member owns
- **THEN** the result lists that Topic's Scans and gives no cost and no estimate for it

### Requirement: move_scan and skip_scan follow the calendar's rules

`move_scan` SHALL move one scheduled Scan or Inspection, or all of a Topic's, and `skip_scan` SHALL skip one or put a
skipped one back. Both SHALL apply the calendar's rules: who may change a schedule, the period a move stays inside, the
quarter hour, and no move of one into the past, while a move of them all may land on a passed time. A refused call SHALL
change nothing and say why in plain words. A saved one SHALL show on the calendar and in the news as any Schedule Change
does.

#### Scenario: Skip a Scan by name and day

- **GIVEN** a user who owns a daily Topic named "AI News"
- **WHEN** they ask their assistant to skip Friday's brew of AI News, and the assistant calls `skip_scan` with the
  Topic and Friday's date
- **THEN** Friday's Scan is skipped, the result says so, the calendar shows it struck through, and no Scan starts on
  Friday

#### Scenario: Move one Scan

- **WHEN** the owner calls `move_scan` with the Topic, Friday's date and 2:00 PM that day
- **THEN** Friday's Scan moves to 2:00 PM, and every other day keeps its time

#### Scenario: Move them all

- **WHEN** the owner calls `move_scan` for a weekly Topic with a Thursday at 4:00 PM and asks for all
- **THEN** the Topic is scheduled weekly on Thursday at 16:00

#### Scenario: Move them all to a passed time

- **WHEN** the owner of a daily Topic at 5:00 PM calls `move_scan` at 3:00 PM with today's date, 1:00 PM today and
  all
- **THEN** the Topic is scheduled daily at 13:00, and its next Scan starts at 1:00 PM tomorrow

#### Scenario: A blocked move

- **WHEN** a call asks to move a daily Topic's Friday Scan to Saturday
- **THEN** nothing changes, and the result says "A daily brew can't be moved to a different day."

#### Scenario: A follower calls

- **WHEN** a follower calls `move_scan` or `skip_scan` on a followed Topic
- **THEN** nothing changes, and the result says that only the Topic's owner and its Team may change its schedule

### Requirement: The Topic Tools take the monthly frequency and a time zone

`create_topic` and `edit_topic` SHALL accept the `biweekly` frequency with a day, the `monthly` frequency with a day and
a week of the month, and a time zone for the schedule. A biweekly creation runs from the week of its first slot. Their
descriptions SHALL list the frequencies from the one list the apps read. An edit that names no time zone SHALL keep the
Topic's time zone, and a creation that names none SHALL store `UTC`.

#### Scenario: A monthly Topic from a tool

- **WHEN** a caller creates a Topic as monthly on the last Friday at 2:00 PM in `America/Los_Angeles`
- **THEN** the Topic holds `monthly`, `last`, Friday, 14:00 and `America/Los_Angeles`, and the result reads "Monthly
  on the last Friday at 2:00 PM PT"

#### Scenario: A biweekly Topic from a tool

- **WHEN** a caller edits a Topic to biweekly on Monday at 9:00 AM in `America/Los_Angeles`
- **THEN** the Topic holds `biweekly`, Monday, 09:00 and `America/Los_Angeles`, and the result reads "Every 2 weeks on
  Monday at 9:00 AM PT"

#### Scenario: An edit that names no zone

- **GIVEN** a Topic at 09:00 in `America/Los_Angeles`
- **WHEN** a caller edits its scheduled time to 10:00 and names no time zone
- **THEN** the Topic holds 10:00 in `America/Los_Angeles`

### Requirement: Inspection tools preserve Skill evidence and access
The report card tool SHALL include the same authorized Skill identities, installed versions and Topic links as the web and mobile report. Package change and Fix Prompt tools SHALL retain the matching action's evidence, source links and places. Apply binding, visibility, source rights and Fix Prompt permissions before disclosure on both MCP routes. Preserve existing result fences, names and ordering.

#### Scenario: A bound and an unbound tool call
- **WHEN** the same permitted reader requests the same report or migration through either route
- **THEN** the Skill list, action and cited places agree with the corresponding API reads without exposing proof programs or private review records

#### Scenario: A hidden report or unavailable prompt
- **WHEN** a visitor requests a Security report or a reader lacks the Fix Prompt right
- **THEN** disclose no hidden report or denied prompt, including through tool text, errors or links
- **AND** an older report with no Skills still has its previous result shape

### Requirement: Results name the kind of a Topic and the Skill of a Finding

Every tool result that carries a Topic's inspection kind or package SHALL carry `topicKind` beside them. A Finding whose
package has a public Skill Topic SHALL carry that Skill's title, url and package, and the result's text SHALL name it.

#### Scenario: An agent reads Open Source Releases

- **WHEN** a client without an account calls read_topic_feed for Open Source Releases
- **THEN** each Finding whose package has a public Skill carries the Skill's title, url and package, and the others
  carry none

#### Scenario: A private Skill

- **WHEN** the Skill of a Finding's package is private or deleted
- **THEN** no result names it, whoever asks

#### Scenario: An older client

- **WHEN** a client that knows only `inspectionKind` and `packageSkill` reads a result
- **THEN** both fields are there as before

### Requirement: An agent reads offers of a transfer and makes none

read_activity SHALL list the offers that the caller received and made, with their state, their end date and the
repository if the caller may see its name. No tool SHALL make, accept, decline or withdraw an offer, and the routes for
it SHALL refuse an agent's key.

#### Scenario: An agent looks for offers

- **WHEN** an agent of the recipient calls read_activity
- **THEN** the open offer is there with its page address, its end date and its state

#### Scenario: An agent tries to accept

- **WHEN** an agent sends the offer's id to respond_to_invite or its key to the route
- **THEN** both refuse, and nothing moves
