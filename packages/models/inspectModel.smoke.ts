// a live smoke test of the performance kind's aliases on the proxy's Anthropic Messages route. a short read of this
// repository on the full read's alias proves that a cache read holds on every turn after the first, that a pass stopped
// mid-loop resumes from its stored messages, and that a compaction asked for at a low trigger is accepted by the next
// turn. a schema-locked call on the kind's alias proves that it returns valid output without a forced tool choice. it
// prices each call at its alias's prices from the proxy's config and compares the sum with the key's spend change
// run it with: bun run smoke:inspect-model. it needs the proxy from bun run carl-up, with INSPECTION_ANTHROPIC_API_KEY on
// the proxy

import { inspectModelCost } from "./budget"
import { deleteLiteLLMKey, provisionLiteLLMKey, readLiteLLMKeySpend } from "./litellmProxy"
import { type Anthropic, inspectModel, readInspectionModelPrices } from "./models"

// the files the short read opens, one a turn, about 65,000 tokens with the system prompt's guide. the README comes
// first, so the compaction trigger below is passed with turns still to follow
const READ_FILE_PATHS = [
	"README.md",
	"packages/models/budget.ts",
	"packages/models/models.ts",
	"packages/models/modelCallRetry.ts",
	"packages/models/litellm.ts",
	"litellm-config.yaml",
	"packages/models/litellmProxy.ts",
]

// the lowest compaction trigger Anthropic accepts, in input tokens
const LOW_COMPACTION_TRIGGER_TOKENS = 50_000

// the test key's budget in cents, far above what the short read costs
const TEST_KEY_BUDGET_CENTS = 1500

// how long to wait for the proxy to write a call's spend, how often to read it, and how far the proxy's spend may
// differ from the app's sum and still count as the same rates
const SPEND_WAIT_MS = 90_000
const SPEND_POLL_MS = 3000
const SPEND_TOLERANCE_SHARE = 0.05

// the read's one tool, which returns a file of this repository by its path
const READ_FILE_TOOL: Anthropic.Beta.BetaTool = {
	name: "readFile",
	description: "Returns the text of one file of the repository. Call it once for each path the user names.",
	// one path, and nothing else
	input_schema: {
		type: "object",
		properties: { path: { type: "string" } },
		required: ["path"],
		additionalProperties: false,
	},
}

// the system prompt with the repository's guide, as a pass's prompt holds its repository map, so the first turn is past
// the model's shortest cacheable prompt. it holds the cache breakpoint that every turn reads
const SYSTEM_PROMPT: Anthropic.Beta.BetaTextBlockParam[] = [
	{
		type: "text",
		text: `You read files of a TypeScript repository with the readFile tool, one call at a time, in the order asked. The repository's guide:\n${await Bun.file("AGENTS.md").text()}`,
		cache_control: { type: "ephemeral" },
	},
]

// one turn's outcome: the response and its price
type Turn = { message: Anthropic.Beta.BetaMessage; dollars: number }

// the output format of the schema-locked call. this package has no zod, so the schema is written as JSON Schema
const SUMMARY_FORMAT: Anthropic.Beta.BetaJSONOutputFormat = {
	type: "json_schema",
	schema: {
		type: "object",
		properties: { fileCount: { type: "integer" }, cheapestRate: { type: "string" } },
		required: ["fileCount", "cheapestRate"],
		additionalProperties: false,
	},
}

// the compaction a compacting read asks for: the lowest trigger, with the kind of instructions a pass gives
const COMPACTION_PARAMS = {
	betas: ["compact-2026-01-12"],
	context_management: {
		edits: [
			{
				type: "compact_20260112" as const,
				trigger: { type: "input_tokens" as const, value: LOW_COMPACTION_TRIGGER_TOKENS },
				instructions: "Keep the paths of the files already read.",
			},
		],
	},
}

// send one turn of the read, with automatic caching after the system prompt's breakpoint
async function sendTurn(
	messages: Anthropic.Beta.BetaMessageParam[],
	litellmApiKey: string,
	isCompacting: boolean,
): Promise<Turn> {
	const prices = await readInspectionModelPrices("performance", "fullRead")
	const { client, aiModelAlias } = inspectModel("performance", litellmApiKey, "fullRead")
	const message = await client.beta.messages.create({
		model: aiModelAlias,
		max_tokens: 16_000,
		system: SYSTEM_PROMPT,
		tools: [READ_FILE_TOOL],
		tool_choice: { type: "auto", disable_parallel_tool_use: true },
		messages,
		cache_control: { type: "ephemeral" },
		output_config: { effort: "low" },
		...(isCompacting ? COMPACTION_PARAMS : {}),
	})
	return { message, dollars: inspectModelCost(message.usage, prices) }
}

// answer every readFile call of a turn in one user message
async function toToolResults(message: Anthropic.Beta.BetaMessage): Promise<Anthropic.Beta.BetaMessageParam> {
	const toolUses = message.content.filter((block) => block.type === "tool_use")
	const results = await Promise.all(
		toolUses.map(async (toolUse) => {
			// a path outside the read's files is an error result the model can correct
			const { path } = toolUse.input as { path: string }
			const isKnownPath = READ_FILE_PATHS.includes(path)
			return {
				type: "tool_result" as const,
				tool_use_id: toolUse.id,
				content: isKnownPath ? await Bun.file(path).text() : `No file ${path}.`,
				is_error: !isKnownPath,
			}
		}),
	)
	return { role: "user", content: results }
}

// run the read until it ends its turn, stopping after the second turn and resuming from the stored messages
async function runRead(litellmApiKey: string, isCompacting: boolean): Promise<Turn[]> {
	// the first user turn names every file to read
	let messages: Anthropic.Beta.BetaMessageParam[] = [
		{ role: "user", content: `Read these files: ${READ_FILE_PATHS.join(", ")}. Then say which one is longest.` },
	]
	const turns: Turn[] = []
	for (let turnIndex = 0; turnIndex < 20; turnIndex++) {
		// a refusal is its own outcome, never a finished read
		const turn = await sendTurn(messages, litellmApiKey, isCompacting)
		turns.push(turn)
		if (turn.message.stop_reason === "refusal") {
			throw new Error(`the read was refused: ${JSON.stringify(turn.message.stop_details)}`)
		}
		if (turn.message.stop_reason !== "tool_use") {
			return turns
		}

		// append the assistant message exactly as returned, then its tool results
		messages = [...messages, { role: "assistant", content: turn.message.content }, await toToolResults(turn.message)]

		// stop after the second turn and resume from the messages as a checkpoint stores them
		if (turnIndex === 1) {
			messages = JSON.parse(JSON.stringify(messages))
		}
	}
	throw new Error("the read did not end its turn in 20 turns")
}

// ask for a schema-locked summary with no tools and no forced tool choice
async function runSchemaLockedCall(litellmApiKey: string): Promise<Turn> {
	// one call with no tools, and its output locked to the schema
	const prices = await readInspectionModelPrices("performance")
	const { client, aiModelAlias } = inspectModel("performance", litellmApiKey)
	const config = await Bun.file("litellm-config.yaml").text()
	const question = "How many model entries does it list, and which output_cost_per_token is the lowest?"
	const message = await client.beta.messages.create({
		model: aiModelAlias,
		max_tokens: 4000,
		output_config: { effort: "low", format: SUMMARY_FORMAT },
		messages: [{ role: "user", content: `Here is a config:\n${config}\n${question}` }],
	})

	// the output holds the schema's two fields with their types
	const text = message.content.find((block) => block.type === "text")?.text ?? ""
	const summary = JSON.parse(text) as { fileCount?: unknown; cheapestRate?: unknown }
	check(
		Number.isInteger(summary.fileCount) && typeof summary.cheapestRate === "string",
		`the output broke its schema: ${text}`,
	)
	return { message, dollars: inspectModelCost(message.usage, prices) }
}

// wait until the proxy's spend for the key has moved by the app's sum, or the wait ends, and return the change
async function readSpendChange(testKey: string, spendBeforeDollars: number, appDollars: number): Promise<number> {
	const deadline = Date.now() + SPEND_WAIT_MS
	let chargedDollars = 0
	while (Date.now() < deadline) {
		// the proxy writes a call's spend a few seconds after the call
		chargedDollars = ((await readLiteLLMKeySpend(testKey)) ?? 0) - spendBeforeDollars
		if (Math.abs(chargedDollars - appDollars) <= appDollars * SPEND_TOLERANCE_SHARE) {
			return chargedDollars
		}
		await Bun.sleep(SPEND_POLL_MS)
	}
	return chargedDollars
}

// fail the smoke with a message if a check does not hold
function check(isHolding: boolean, message: string): void {
	if (!isHolding) {
		throw new Error(message)
	}
}

// print one turn's tokens and price
function printTurn(label: string, { message, dollars }: Turn): void {
	// the four token counts the alias prices, and the app's price
	const { input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens } = message.usage
	console.log(
		`${label}: ${message.stop_reason}, input ${input_tokens}, cache read ${cache_read_input_tokens ?? 0}, cache write ${cache_creation_input_tokens ?? 0}, output ${output_tokens}, $${dollars.toFixed(4)}`,
	)
}

// run each check on a budgeted test key, then delete the key
const testKey = await provisionLiteLLMKey(`inspect-model-smoke-${Date.now()}@example.com`, TEST_KEY_BUDGET_CENTS)
try {
	const spendBeforeDollars = (await readLiteLLMKeySpend(testKey)) ?? 0

	// a read with no compaction reads the cache on every turn after the first, across the resume
	const plainTurns = await runRead(testKey, false)
	for (const [turnIndex, turn] of plainTurns.entries()) {
		printTurn(`read turn ${turnIndex + 1}`, turn)
	}
	check(plainTurns.length >= 3, "the read ended before the resume was tried")
	check(
		plainTurns.slice(1).every((turn) => (turn.message.usage.cache_read_input_tokens ?? 0) > 0),
		"a turn after the first read nothing from the cache",
	)

	// a read that compacts at a low trigger returns a compaction block, and the next turn accepts it
	const compactingTurns = await runRead(testKey, true)
	for (const [turnIndex, turn] of compactingTurns.entries()) {
		printTurn(`compacting turn ${turnIndex + 1}`, turn)
	}
	const compactionTurnIndex = compactingTurns.findIndex(({ message }) =>
		message.content.some((block) => block.type === "compaction"),
	)
	check(compactionTurnIndex !== -1, "no turn compacted")
	check(compactionTurnIndex < compactingTurns.length - 1, "no turn followed the compaction")

	// a schema-locked call returns output its schema reads
	const schemaTurn = await runSchemaLockedCall(testKey)
	printTurn("schema-locked call", schemaTurn)

	// the app's price of every call matches the key's spend change
	const appDollars = [...plainTurns, ...compactingTurns, schemaTurn].reduce((sum, turn) => sum + turn.dollars, 0)
	const chargedDollars = await readSpendChange(testKey, spendBeforeDollars, appDollars)
	console.log(`app's sum $${appDollars.toFixed(4)}, key's spend change $${chargedDollars.toFixed(4)}`)
	check(
		Math.abs(chargedDollars - appDollars) <= appDollars * SPEND_TOLERANCE_SHARE,
		"the key's spend change is more than 5% from the app's sum",
	)
	console.log("inspect-model smoke passed")
} finally {
	await deleteLiteLLMKey(testKey)
}
