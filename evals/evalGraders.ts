import { createModelProxyClient } from "@carlnotes/models/models"
import type { LanguageModel } from "ai"
import { type Fingerprints, fingerprints, modelRoutes } from "./evalFingerprint"
import { currentMeasurement } from "./evalSpend"

const judgeModels = {
	"eval-kimi-k3": "kimi-k3",
	"eval-glm-5p3": "glm-5p3",
	"eval-muse-spark-open": "muse-spark-open",
} as const

/** Reject a changed judge or any writer, including a fallback, that would judge itself. */
export function verifyGrader(
	alias: keyof typeof judgeModels,
	deployments: ReadonlyMap<string, { model: string }>,
	writers: string[],
): void {
	// match deployments even when an alias differs
	const expected = `fireworks_ai/accounts/fireworks/models/${judgeModels[alias]}`
	if (deployments.get(alias)?.model !== expected) {
		throw Error(`Unexpected grader deployment for ${alias}`)
	}

	// require all possible writers to resolve independently
	for (const writer of writers) {
		const deployment = deployments.get(writer)?.model
		if (!deployment || deployment === expected) {
			throw Error("The grader and every writer must be independent")
		}
	}
}

/** Use fixed rubric judges and a separate pair judge for work that can fall back to GLM. */
export function pinnedGrader(alias: keyof typeof judgeModels, apiKey?: string): LanguageModel {
	// check the shared fallback before a Memory replay bills its first judgment
	const writers = alias === "eval-muse-spark-open" ? ["cheap-model", "score-model"] : []
	verifyGrader(alias, currentMeasurement()?.prices ?? modelRoutes(), writers)
	return createModelProxyClient(apiKey).chat(alias)
}

/** Verify deployment identities for every writer and judge before measuring a suite. */
export function verifyBindings(
	name: string,
	writerAliases: string[],
	grader: string,
): {
	writerAliases: string[]
	identity: () => Fingerprints
	before: Fingerprints
} {
	const price = currentMeasurement()?.prices
	// Resolve each declared alias before allowing an SDK call.
	const routes = modelRoutes()
	const route = (alias: string): string => price?.get(alias)?.model ?? routes.get(alias)?.model ?? alias
	// verify served model identities before a billable request
	for (const alias of [...writerAliases, ...grader.split(", ")]) {
		if (price && alias !== "code" && (!price.has(alias) || price.get(alias)?.model !== routes.get(alias)?.model)) {
			throw Error(`Unverified deployment: ${alias}`)
		}
	}
	// capture the dirty tree and prevent self grading
	const identity = (): Fingerprints => fingerprints(name, writerAliases, grader)
	const before = identity()
	if (writerAliases.some((alias) => grader.split(", ").some((id) => route(alias) === route(id)))) {
		throw Error("The grader and writer must be independent")
	}

	return { writerAliases, identity, before }
}
