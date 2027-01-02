// An admin's recommendation of a platform model: Security keeps its recommendation inside the Claude Opus allowlist on
// Anthropic, Bedrock, and Vertex, and every other kind recommends any passed model as before
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import * as inspectionProviders from "@carlnotes/contracts/inspectionProviders"
import { evaluationVersion, type InspectionProvider } from "@carlnotes/contracts/inspectionProviders"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { inspectionExecutionModels } from "@carlnotes/db/schema/inspectionRepositories"
import * as inspectionInventory from "@carlnotes/server/inspectionInventory"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { managePlatformInventory } from "./platformInspectionInventory"

// the platform keys this test sets, which each test puts back
const restorePlatformKeys = saveEnvSettings(["INSPECTION_ANTHROPIC_API_KEY", "INSPECTION_OPENAI_API_KEY"])

// the passed evaluations of the kind a test asks, one per model, and the queries each test sent
let modelEvaluations: { id: string; provider: InspectionProvider; modelId: string }[]
let inspectionKind: InspectionKind
let sentQueries: SentQuery[]

// a platform key for each provider, a discovery that lists every evaluated model, and the evaluations as rows
beforeEach(() => {
	Bun.env.INSPECTION_ANTHROPIC_API_KEY = "test-anthropic-key"
	Bun.env.INSPECTION_OPENAI_API_KEY = "test-openai-key"
	modelEvaluations = [
		{ id: "opus", provider: "anthropic", modelId: "claude-opus-5-5" },
		{ id: "fable", provider: "anthropic", modelId: "claude-fable-5-2" },
		{ id: "openai", provider: "openai", modelId: "gpt-6" },
	]

	// the cache runs its load, and the discovery and the support check pass every model
	spyOn(redis, "deleteRedisKeys").mockResolvedValue(undefined as never)
	spyOn(redis, "cacheJson").mockImplementation((({ load }: { load: () => Promise<unknown> }) => load()) as never)
	spyOn(inspectionInventory, "providerContext").mockReturnValue("platform")
	spyOn(inspectionInventory, "discoverInspectionModels").mockImplementation(async (_payer, inspectionCredential) =>
		modelEvaluations
			.filter(({ provider }) => provider === inspectionCredential.provider)
			.map(({ modelId }) => ({ id: modelId, efforts: null })),
	)
	spyOn(inspectionProviders, "supportsInspectionExecution").mockReturnValue(true)

	// the pool: the kind's evaluations, where the locked read returns the one named
	sentQueries = stubConnectionPool(({ text, values }) => {
		if (!text.includes('from "inspection_execution_models"')) {
			return []
		}
		const evaluationRows = modelEvaluations.map((evaluation) =>
			toTableRow(inspectionExecutionModels, {
				...evaluation,
				inspectionKind,
				context: "platform",
				version: evaluationVersion,
				roles: [],
				rates: { inputCentsPerMillion: 500, outputCentsPerMillion: 2500 },
				verifiedAt: new Date("2026-12-01T00:00:00Z"),
				efforts: [],
				passed: true,
				recommended: false,
			}),
		)
		return text.includes("for update")
			? evaluationRows.filter((_row, i) => values.includes(modelEvaluations[i]?.id))
			: evaluationRows
	})
})

// put the keys, the pool, and the spies back
afterEach(() => {
	restorePlatformKeys()
	restoreConnectionPool()
	mock.restore()
})

// whether a recommendation was written
function hasRecommended(): boolean {
	return sentQueries.some(({ text }) => text.startsWith('update "inspection_execution_models"'))
}

test("a Security recommendation of Claude Opus is saved, and Fable or an OpenAI model is refused", async () => {
	// Fable and an OpenAI model leave the earlier recommendation as it was
	inspectionKind = "security"
	for (const executionId of ["fable", "openai"]) {
		expect(await managePlatformInventory({ action: "recommend", inspectionKind, executionId })).toBeNull()
	}
	expect(hasRecommended()).toBe(false)

	// Claude Opus is recommended
	expect(await managePlatformInventory({ action: "recommend", inspectionKind, executionId: "opus" })).not.toBeNull()
	expect(hasRecommended()).toBe(true)
})

test("another kind's recommendation of any passed model is saved as before", async () => {
	inspectionKind = "performance"
	expect(await managePlatformInventory({ action: "recommend", inspectionKind, executionId: "fable" })).not.toBeNull()
	expect(hasRecommended()).toBe(true)
})
