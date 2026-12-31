import { existsSync, writeFileSync } from "node:fs"
import { privatePath } from "./evalPrivate"
import { currentMeasurement } from "./evalSpend"

type ComparisonConfig = {
	writers: string[]
	graders: string[]
	assignments: string[]
	deployments: ReadonlyMap<string, { model: string }>
}

/** Resolve comparisons independently of normal writer names and reject disguised judge overlap. */
export function comparisonModels({
	writers,
	graders,
	assignments,
	deployments,
}: ComparisonConfig): Map<string, string> {
	const models = new Map<string, string>()
	for (const assignment of assignments) {
		// Only an existing writer can be redirected to a verified local trial model.
		const [writer, trial, ...extra] = assignment.split("=")
		if (!writer || !trial || extra.length) {
			throw Error("Expected one test deployment per writer")
		}
		// Reject unknown or repeated writer assignments.
		const actual = deployments.get(trial)?.model
		if (!writers.includes(writer) || !/^test-[a-z0-9-]+$/.test(trial) || models.has(writer)) {
			throw Error("Expected one test deployment per writer")
		}

		// Verify the underlying Fireworks identity even for code-only comparison suites.
		if (actual !== `fireworks_ai/accounts/fireworks/models/${trial.slice(5)}`) {
			throw Error("Unverified comparison deployment")
		}
		models.set(writer, trial)
	}

	// Check the effective deployment for every writer, including unchanged fallbacks.
	for (const writer of writers) {
		const actual = deployments.get(models.get(writer) ?? writer)?.model
		if (
			!actual ||
			graders.some(
				(grader) => grader !== "code" && (!deployments.get(grader)?.model || deployments.get(grader)?.model === actual),
			)
		) {
			throw Error("Unverified comparison writer or grader overlap")
		}
	}
	return models
}

/** Substitute only outgoing writer requests before the meter reserves the actual deployment. */
export function startWriterComparison(
	writers: string[],
	grader: string,
): { resultPath: string; save(report: object): void } | undefined {
	const name = Bun.env.EVAL_COMPARISON
	if (!name) {
		if (Bun.env.EVAL_WRITERS) {
			throw Error("Writer substitutions need a private comparison name")
		}
		return
	}
	// Keep trials out of the regular badge, even for a reference run with no overrides.
	const meter = currentMeasurement()
	if (!meter) {
		throw Error("Comparison requires the shared eval meter")
	}
	// Require a fresh private file for every comparison.
	const assignments = Bun.env.EVAL_WRITERS ? Bun.env.EVAL_WRITERS.split(",") : []
	const models = comparisonModels({ writers, graders: grader.split(", "), assignments, deployments: meter.prices })
	const resultPath = privatePath(`comparison-${name}.json`)
	if (existsSync(resultPath)) {
		throw Error("Choose a new comparison name")
	}
	// Limit substitution to the metered local proxy.
	const proxy = new URL(Bun.env.LITELLM_BASE_URL ?? "").origin
	const meteredFetch = globalThis.fetch
	const exercised = new Set<string>()

	// Forward the same request, including redaction, timeout and response handling.
	async function compare(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		const url = new URL(input instanceof Request ? input.url : input)
		if (url.origin !== proxy || !url.pathname.endsWith("/chat/completions") || typeof init?.body !== "string") {
			return meteredFetch(input, init)
		}

		// Let the meter verify the served deployment and capture the true price.
		const body = JSON.parse(init.body)
		const trial = models.get(body.model)
		if (!trial) {
			return meteredFetch(input, init)
		}
		// Match the proxy default on chat trials.
		if (body.model === "chat-model") {
			body.reasoning_effort ??= "medium"
		}
		if (trial.startsWith("test-glm-") && body.reasoning_effort === "none") {
			body.reasoning_effort = "low"
		}
		// Reserve the actual model instead of the normal writer.
		const writer = body.model
		body.model = trial
		const response = await meteredFetch(input, { ...init, body: JSON.stringify(body) })
		exercised.add(writer)
		return response
	}
	globalThis.fetch = Object.assign(compare, meteredFetch) as typeof fetch

	// Reject a completed comparison if the selected writer was never exercised.
	return {
		resultPath,
		save(report: object): void {
			globalThis.fetch = meteredFetch
			const spend = meter.report()
			const missing = [...models.keys()].filter((writer) => !exercised.has(writer))
			writeFileSync(resultPath, JSON.stringify({ ...report, assignments, spend, missing }), { mode: 0o600, flag: "wx" })
			if (missing.length) {
				throw Error("Comparison writer was never exercised")
			}
		},
	}
}
