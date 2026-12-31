import { chmodSync } from "node:fs"
import { EXA_COST_PER_SEARCH } from "@carlnotes/models/budget"
import { privatePath } from "./evalPrivate"
import { measureStream, usageDollars } from "./evalReceipts"
import { createEvalSpendRecord, evalRound } from "./inspection-findings/inspectionEvalSpend"

export function shipLimitDollars(configuredDollarLimit = Bun.env.EVAL_LIMIT_DOLLARS): number {
	const cumulativeLimitDollars = Number(configuredDollarLimit ?? 15)
	if (!(cumulativeLimitDollars > 0 && cumulativeLimitDollars <= 390)) {
		throw Error("EVAL_LIMIT_DOLLARS must be positive and at most 390")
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
		cache_read_input_token_cost?: number
		max_output_tokens: number
	}
}
type Price = { cachedInput?: number; model: string; id: string; input: number; output: number; maxOutput: number }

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
			cachedInput: info.cache_read_input_token_cost,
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
		// let the isolated runner own the timeout retry and reserve both attempts separately
		const response = await measureAttempt(input, init)
		const retryTimeout = Bun.env.EVAL_RETRY_TIMEOUT === "1" && response.status === 408
		const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
		const replayable = !(input instanceof Request && input.bodyUsed) && !signal?.aborted
		// Charge only the one proxy retry for a repeatable model request.
		if (retryTimeout && isModelCall(toRequestUrl(input), base) && replayable) {
			return measureAttempt(input, init)
		}
		return response
	}

	async function measureAttempt(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		const url = toRequestUrl(input)
		const search = url.hostname === "api.exa.ai"
		// Pass through only unrelated, unpaid requests.
		if (!search && !isModelCall(url, base)) {
			if (isPaidEndpoint(url)) {
				throw Error("Unmetered model destination")
			}
			return nativeFetch(input, init)
		}
		// identify the charged alias from the actual API request
		const body = await requestText(input, init)
		const { alias, price, cents } = priceRequest(search, body, prices)
		const id = crypto.randomUUID()
		const startedAt = Date.now()
		const call = { id, alias, modelId: price?.model, startedAt }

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
		async function settle(costDollars: number | null): Promise<void> {
			// leave timed out and otherwise unresolved attempts reserved
			if (validCost(costDollars)) {
				held -= cents / 100
				paid += Math.ceil(costDollars * 1e6) / 1e6
			} else {
				costDollars = null
			}
			await evalRound.run(round, () =>
				ledger.recordWhenReady({
					...call,
					durationMs: Date.now() - startedAt,
					costDollars,
					status: costDollars === null ? "failed" : "succeeded",
				}),
			)
		}

		// Require a receipt per attempt, including rejected requests and partial streams.
		let result: Response
		try {
			result = await nativeFetch(input, init)
			// Check identity before consuming a response or allowing a retry.
			if (changedDeployment(price, result.headers.get("x-litellm-model-id"))) {
				refused = true
				throw Error("Model route changed during measurement")
			}
			used.add(alias)
		} catch (error) {
			// Retain the charge if the network or deployment check fails.
			await settle(null)
			throw error
		}
		// Preserve real streaming latency when billing arrives with the last token.
		const streams = result.headers.get("content-type")?.includes("text/event-stream")
		if (price && result.ok && result.body && streams && !(Number(result.headers.get("x-litellm-response-cost")) > 0)) {
			return measureStream(result, price, settle)
		}
		// Settle a single response from the header or usage counts.
		const cost = await receipt(result, price, search).catch(() => null)
		await settle(cost)
		return result
	}
	// Keep the native preconnect helper available.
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

function isPaidEndpoint(url: URL): boolean {
	return (
		/\/(chat\/completions|embeddings|responses|messages)\/?$/.test(url.pathname) ||
		url.hostname.endsWith(".fireworks.ai")
	)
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
	// bill the actual Exa search or contents request, keeping unknown receipts reserved
	if (search) {
		if (!result.ok) {
			return null
		}
		const data = (await result.clone().json()) as { costDollars?: { total?: number } }
		return data.costDollars?.total ?? null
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
	return usageDollars(await result.clone().text(), price)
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
	// cover a distinct search or contents lookup for every requested page
	const request = JSON.parse(body)
	const pages = request.urls?.length ?? request.numResults ?? 1
	if (search && (!Number.isSafeInteger(pages) || pages < 1)) {
		throw Error("Unbounded external search")
	}
	const cents = Math.ceil(100 * (search ? pages * Math.max(0.01, EXA_COST_PER_SEARCH) : maximumCost(price, body)))
	return { alias, price, cents }
}
// normalize SDK request wrappers before inspecting the destination
function toRequestUrl(input: RequestInfo | URL): URL {
	return new URL(input instanceof Request ? input.url : input)
}
function changedDeployment(price: Price | undefined, id: string | null): boolean {
	return Boolean(price && id && price.id !== id)
}
