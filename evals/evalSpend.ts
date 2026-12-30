import { chmodSync } from "node:fs"
import { EXA_COST_PER_SEARCH } from "@carlnotes/models/budget"
import { privatePath } from "./evalPrivate"
import { createEvalSpendRecord, evalRound } from "./inspection-findings/inspectionEvalSpend"

export function shipLimitDollars(configuredDollarLimit = Bun.env.EVAL_LIMIT_DOLLARS): number {
	const cumulativeLimitDollars = Number(configuredDollarLimit ?? 15)
	if (!(cumulativeLimitDollars > 0 && cumulativeLimitDollars <= 300)) {
		throw Error("EVAL_LIMIT_DOLLARS must be positive and at most 300")
	}
	return cumulativeLimitDollars
}

type Deployment = {
	model_name: string
	litellm_params: { model: string }
	model_info: {
		id: string
		input_cost_per_token: number
		output_cost_per_token: number
		cache_creation_input_token_cost?: number
		max_output_tokens: number
	}
}
type Price = { model: string; id: string; input: number; output: number; maxOutput: number }

export function maximumCost(price: Price | undefined, body: string): number {
	if (!price || !(price.input > 0 && price.output >= 0 && price.maxOutput > 0)) {
		throw Error("No verified price or request limit")
	}
	// bound text tokens by bytes, allow for provider framing and account for encoded images
	const request = JSON.parse(body)
	const input = Buffer.byteLength(body) * 2 + 4096
	const output = request.max_completion_tokens ?? request.max_tokens ?? request.max_output_tokens ?? price.maxOutput
	if (!Number.isSafeInteger(output) || output <= 0) {
		throw Error("Unknown generation bound")
	}
	return input * price.input + output * price.output
}

// reserve per physical request, including every SDK retry, and retain uncertain receipts
async function startMeasurement(suite: string): Promise<Measurement> {
	const base = new URL(Bun.env.LITELLM_BASE_URL ?? "")
	if (!["localhost", "127.0.0.1"].includes(base.hostname) || !Bun.env.LITELLM_MASTER_KEY) {
		throw Error("A local model proxy is required")
	}
	const nativeFetch = globalThis.fetch
	const response = await nativeFetch(new URL("/model/info", base), {
		headers: { Authorization: `Bearer ${Bun.env.LITELLM_MASTER_KEY}` },
		signal: AbortSignal.timeout(5000),
	})
	if (!response.ok) {
		throw Error("Cannot price local deployments")
	}
	// reject ambiguous deployments rather than guessing a price
	const prices = new Map<string, Price>()
	const { data } = (await response.json()) as { data: Deployment[] }
	for (const { model_name: alias, litellm_params, model_info: info } of data) {
		if (prices.has(alias)) {
			throw Error(`Multiple deployments for ${alias}`)
		}
		prices.set(alias, {
			model: litellm_params.model,
			id: info.id,
			input: Math.max(info.input_cost_per_token, info.cache_creation_input_token_cost ?? 0),
			output: info.output_cost_per_token,
			maxOutput: info.max_output_tokens,
		})
	}
	// share the atomic Inspection accounting implementation without modifying its files
	const file = privatePath(`${Bun.env.EVAL_BUDGET_NAME ?? "ship"}.sqlite`)
	const ledger = createEvalSpendRecord(file, shipLimitDollars())
	chmodSync(file, 0o600)
	const used = new Set<string>()
	let paid = 0
	let held = 0
	let refused = false
	// keep raw data out of the spending record
	async function meteredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		const url = toRequestUrl(input)
		const search = url.hostname === "api.exa.ai"
		if (!search && !isModelCall(url, base)) {
			return nativeFetch(input, init)
		}
		// identify the charged alias from the actual API request
		const body = await requestText(input, init)
		const { alias, price, cents } = priceRequest(search, body, prices)
		const id = crypto.randomUUID()
		const call = { id, alias, modelId: price?.model }

		// wait for concurrent calls before refusing a reservation
		const round = { suite, round: 1 }
		try {
			await evalRound.run(round, () => ledger.recordWhenReady({ ...call, status: "pending", costDollars: null }, cents))
		} catch {
			refused = true
			throw Error("Eval spending limit reached")
		}
		// charge the reservation until the proxy returns a receipt
		held += cents / 100
		let costDollars: number | null = null
		try {
			// settle only a known cost and verify the actual deployment
			const result = await nativeFetch(input, init)
			const served = result.headers.get("x-litellm-model-id")
			if (changedDeployment(price, served)) {
				refused = true
				throw Error("Model route changed during measurement")
			}
			// reconcile this attempt before returning to the caller
			costDollars = await receipt(result, price, search)
			used.add(alias)
			return result
		} finally {
			// leave timed out and otherwise unresolved attempts reserved
			if (validCost(costDollars)) {
				held -= cents / 100
				paid += Math.ceil(costDollars * 1e6) / 1e6
			} else {
				costDollars = null
			}
			await evalRound.run(round, () =>
				ledger.recordWhenReady({ ...call, costDollars, status: costDollars === null ? "failed" : "succeeded" }),
			)
		}
	}
	globalThis.fetch = Object.assign(meteredFetch, nativeFetch) as typeof fetch
	return {
		prices,
		report: () => ({
			costDollars: Number(paid.toFixed(6)),
			heldDollars: Number(held.toFixed(6)),
			refused,
			models: Object.fromEntries([...used].map((alias) => [alias, prices.get(alias)?.model ?? alias])),
			ledgerDollars: ledger.totalMicrodollars() / 1e6,
		}),
		close: () => {
			globalThis.fetch = nativeFetch
			ledger.close()
		},
	}
}

// streaming podcast chats end with an SSE usage frame, never a single JSON document
export function readUsage(body: string): { prompt_tokens: number; completion_tokens: number } | undefined {
	// split the event stream without decoding the user-visible output
	const parts =
		body.trimStart().startsWith("data:") || body.startsWith(":")
			? body
					.split("\n")
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).trim())
					.reverse()
			: [body]
	// look for the final provider receipt
	for (const part of parts) {
		if (!part || part === "[DONE]") {
			continue
		}
		try {
			const { usage } = JSON.parse(part)
			// require valid counts for both sides of the call
			if (
				Number.isSafeInteger(usage?.prompt_tokens) &&
				usage.prompt_tokens > 0 &&
				Number.isSafeInteger(usage.completion_tokens ?? 0) &&
				(usage.completion_tokens ?? 0) >= 0
			) {
				return { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens ?? 0 }
			}
			// ignore non-JSON stream control frames
		} catch {}
	}
	return undefined
}

function isModelCall(url: URL, base: URL): boolean {
	return base.origin === url.origin && /(chat\/completions|embeddings|responses|messages)$/.test(url.pathname)
}

function validCost(amount: number | null): amount is number {
	return amount !== null && Number.isFinite(amount) && amount >= 0
}

async function requestText(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
	if (typeof init?.body === "string") {
		return init.body
	}
	return input instanceof Request ? input.clone().text() : ""
}

async function receipt(result: Response, price: Price | undefined, search: boolean): Promise<number | null> {
	// prefer a receipt, then count the uncached input and output conservatively
	if (search) {
		return EXA_COST_PER_SEARCH
	}
	// use the provider receipt when one exists
	const header = Number(result.headers.get("x-litellm-response-cost"))
	if (Number.isFinite(header) && header > 0) {
		return header
	}
	if (!price || !result.ok) {
		return null
	}
	// keep unpriced failures held even after restart
	const usage = readUsage(await result.clone().text())
	return usage ? usage.prompt_tokens * price.input + usage.completion_tokens * price.output : null
}

type Measurement = {
	prices: Map<string, Price>
	report: () => {
		costDollars: number
		heldDollars: number
		refused: boolean
		models: Record<string, string>
		ledgerDollars: number
	}
	close: () => void
}
let measurement: Measurement | undefined
export function currentMeasurement(): Measurement | undefined {
	return measurement
}

// install before loading any provider, including fixture setup and embedding-only evals
export async function measureEval(name: string): Promise<void> {
	if (measurement) {
		throw Error("Measurement already active")
	}
	measurement = await startMeasurement(name)
	process.once("exit", () => {
		// write only accounting and public model identifiers
		console.log("Eval spend", JSON.stringify(measurement?.report()))
		measurement?.close()
	})
}

function priceRequest(
	search: boolean,
	body: string,
	prices: Map<string, Price>,
): { alias: string; price: Price | undefined; cents: number } {
	// admit only known deployments with a bounded charge
	const alias = search ? "exa" : String(JSON.parse(body).model)
	const price = prices.get(alias)
	const cents = Math.ceil(100 * (search ? EXA_COST_PER_SEARCH : maximumCost(price, body)))
	return { alias, price, cents }
}
// normalize SDK request wrappers before inspecting the destination
function toRequestUrl(input: RequestInfo | URL): URL {
	return new URL(input instanceof Request ? input.url : input)
}
function changedDeployment(price: Price | undefined, id: string | null): boolean {
	return Boolean(price && id && price.id !== id)
}
