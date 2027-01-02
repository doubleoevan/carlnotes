// the own-key grant a Security inspection runs on: the selected Opus model, or the account's recommended Opus model,
// and never an OpenAI connection or another model family. A running Security inspection that loses it takes the
// provider pause. A platform run with no pinned model runs the environment's default model

import { afterEach, expect, test } from "bun:test"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import {
	evaluationVersion,
	type InspectionProvider,
	inspectionRoles,
	type ProviderCredential,
} from "@carlnotes/contracts/inspectionProviders"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { type DbHandle, db } from "."
import { restoreConnectionPool, stubConnectionPool, toTableUpdates } from "./connectionPoolStub"
import { customerInspectionGrant } from "./inspectionBillingPin"
import { loadCustomerChat, reserveInspectionChatAttempt } from "./inspectionChat"
import { inspectionGrant, loadInspectionExecution, withInspectionReservation } from "./inspectionExecution"

// each provider's credential, as the connection stores it
const CREDENTIALS: Record<Exclude<InspectionProvider, "openai">, ProviderCredential> & { openai: ProviderCredential } =
	{
		anthropic: { provider: "anthropic", apiKey: "sk-ant-fixture-key" },
		openai: { provider: "openai", apiKey: "sk-fixture-openai-key" },
		bedrock: {
			provider: "bedrock",
			region: "us-east-1",
			access: { accessKeyId: "fixture-access-key-id", secretAccessKey: "fixture-secret-access-key" },
		} as ProviderCredential,
		vertex: {
			provider: "vertex",
			project: "fixture-project",
			location: "us-east5",
			clientEmail: "fixture@fixture-project.iam.gserviceaccount.com",
			privateKey: "-----BEGIN PRIVATE KEY-----fixture",
		} as ProviderCredential,
	}

// each provider's Opus and Fable model IDs, in the forms its inventory lists them
const MODEL_IDS: Record<InspectionProvider, { opus: string; other: string }> = {
	anthropic: { opus: "claude-opus-5-5", other: "claude-fable-5-2" },
	openai: { opus: "gpt-6.2-astra", other: "gpt-6.2-astra" },
	bedrock: { opus: "anthropic.claude-opus-5-5-v1:0", other: "anthropic.claude-fable-5-2-v1:0" },
	vertex: { opus: "claude-opus-5-5@20261001", other: "claude-fable-5-2@20261001" },
}

// a handle that returns each query's rows in turn: the pinned run and the payer if asked, the connection, the evidence
function toHandle(rowLists: unknown[][]): DbHandle {
	const queuedRows = [...rowLists]
	const nextQueuedRows = async () => queuedRows.shift() ?? []
	return {
		select: () => ({ from: () => ({ where: nextQueuedRows, leftJoin: () => ({ where: nextQueuedRows }) }) }),
	} as unknown as DbHandle
}

// a fresh connection on a provider with a selected model and both models in its inventory
function toConnection(inspectionProvider: InspectionProvider, selectedModel: string) {
	const inspectionCredential = CREDENTIALS[inspectionProvider]
	return {
		credential: inspectionCredential,
		provider: inspectionProvider,
		selectedModel,
		stale: false,
		checkedAt: new Date(),
		monthlyLimitCents: 5000,
		credentialVersion: 3,
		inventory: Object.values(MODEL_IDS[inspectionProvider]).map((modelId) => ({ id: modelId, efforts: null })),
	}
}

// passing Security evidence for a model on a provider
function toEvidence(inspectionProvider: InspectionProvider, modelId: string, recommended: boolean) {
	return {
		inspectionKind: "security",
		provider: inspectionProvider,
		modelId,
		context: providerContext(CREDENTIALS[inspectionProvider]),
		version: evaluationVersion,
		roles: [...inspectionRoles],
		efforts: ["high", "xhigh"],
		passed: true,
		recommended,
		verifiedAt: new Date(),
		rates: {
			inputCostPerToken: 0.000004,
			outputCostPerToken: 0.00002,
			cacheReadInputTokenCost: 0.0000002,
			cacheCreationInputTokenCost: 0.000005,
		},
	}
}

test("a Security grant on Anthropic, Bedrock or Vertex runs the selected Opus model", async () => {
	// each allowed provider's connection with Opus selected
	for (const inspectionProvider of ["anthropic", "bedrock", "vertex"] as const) {
		const { opus } = MODEL_IDS[inspectionProvider]
		const handle = toHandle([[toConnection(inspectionProvider, opus)], [toEvidence(inspectionProvider, opus, false)]])
		const securityGrant = await customerInspectionGrant("owner", handle, "security")
		expect(securityGrant?.modelId).toBe(opus)
		expect(securityGrant?.credential.provider).toBe(inspectionProvider)
	}
})

test("a Security grant with Fable selected falls back to the account's recommended Opus model", async () => {
	// Fable on Bedrock, with passing evidence for both models and Opus recommended
	const { opus, other } = MODEL_IDS.bedrock
	const handle = toHandle([
		[toConnection("bedrock", other)],
		[toEvidence("bedrock", other, true), toEvidence("bedrock", opus, true)],
	])
	expect((await customerInspectionGrant("owner", handle, "security"))?.modelId).toBe(opus)
})

test("a Security grant is refused with no recommended Opus model, and on an OpenAI connection", async () => {
	// Fable selected with Opus evidence that no admin recommends
	const { opus, other } = MODEL_IDS.anthropic
	const unrecommendedHandle = toHandle([[toConnection("anthropic", other)], [toEvidence("anthropic", opus, false)]])
	expect(await customerInspectionGrant("owner", unrecommendedHandle, "security")).toBeNull()

	// an OpenAI connection, whatever its evidence says
	const openaiModelId = MODEL_IDS.openai.opus
	const openaiHandle = toHandle([[toConnection("openai", openaiModelId)], [toEvidence("openai", openaiModelId, true)]])
	expect(await customerInspectionGrant("owner", openaiHandle, "security")).toBeNull()
})

// a run pinned to Opus on Anthropic, paid by the customer, as the execution read selects it
function toPinnedRun(inspectionKind: "security" | "performance") {
	return {
		billedUserId: "owner",
		inspectionPayer: "customer",
		inspectionKind,
		provider: "anthropic",
		modelId: MODEL_IDS.anthropic.opus,
		version: 3,
		status: "running",
		paused: null,
		topicInspectionModel: "anthropicStandard",
		topicOwnerId: "owner",
	}
}

afterEach(() => {
	restoreConnectionPool()
})

test("a running Security inspection takes the provider pause once its account loses the pinned Opus model", async () => {
	// the same account still runs its pinned Opus model
	const { opus } = MODEL_IDS.anthropic
	const customerPayer = { inspectionPayer: "customer" }
	const currentHandle = toHandle([
		[toPinnedRun("security")],
		[customerPayer],
		[toConnection("anthropic", opus)],
		[toEvidence("anthropic", opus, true)],
	])
	expect((await loadInspectionExecution("inspection-1", currentHandle)).grant?.modelId).toBe(opus)

	// the account moved to an OpenAI connection, so the run pauses for its entitlement and runs no other model
	const sentQueries = stubConnectionPool()
	const openaiModelId = MODEL_IDS.openai.opus
	const movedHandle = toHandle([
		[toPinnedRun("security")],
		[customerPayer],
		[toConnection("openai", openaiModelId)],
		[toEvidence("openai", openaiModelId, true)],
	])
	await expect(loadInspectionExecution("inspection-1", movedHandle)).rejects.toThrow("Inspection provider paused")
	expect(toTableUpdates(sentQueries, "inspections").map(({ values }) => values.includes("entitlement"))).toEqual([true])
})

test("persist a lost Security grant only after the reservation releases its lock", async () => {
	// Track whether the pause tried to acquire the same row twice.
	let transactionFinished = false
	const pauseWhileLocked: boolean[] = []
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('update "inspections"')) {
			pauseWhileLocked.push(!transactionFinished)
		}
		return []
	})
	// Hold the lock through the outer transaction's completion, including rollback.
	const transact = db.transaction.bind(db)
	db.transaction = async (work, options) => {
		try {
			return await transact(work, options)
		} finally {
			transactionFinished = true
		}
	}
	// Lose the grant between activity admission and the locked check.
	const pinned = toHandle([[toPinnedRun("security")], [{ inspectionPayer: "customer" }], []])
	const reservation = withInspectionReservation("inspection-1", () =>
		inspectionGrant("inspection-1", pinned as Parameters<typeof inspectionGrant>[1]),
	)
	// Require a durable pause and keep the valid account connection.
	await expect(reservation).rejects.toThrow("Inspection provider paused")
	expect(pauseWhileLocked).toEqual([false])
	expect(toTableUpdates(sentQueries, "inspection_connections")).toEqual([])
})

test("a running Inspection finishes on its own model after the billed user selects another model", async () => {
	// the same Anthropic connection with Fable selected, and Opus evidence that no admin recommends
	const sentQueries = stubConnectionPool()
	const { opus, other } = MODEL_IDS.anthropic
	for (const inspectionKind of ["security", "performance"] as const) {
		const toHandleAfterModelChange = (credentialVersion: number, evidenceRows: unknown[]): DbHandle =>
			toHandle([
				[toPinnedRun(inspectionKind)],
				[{ inspectionPayer: "customer" }],
				[{ ...toConnection("anthropic", other), credentialVersion }],
				evidenceRows,
			])
		const opusEvidence = { ...toEvidence("anthropic", opus, false), inspectionKind }
		const { grant } = await loadInspectionExecution("inspection-1", toHandleAfterModelChange(3, [opusEvidence]))
		expect(grant?.modelId).toBe(opus)

		// expect an error for another key, and for a model that lost its evidence
		const readWithOtherKey = loadInspectionExecution("inspection-1", toHandleAfterModelChange(4, [opusEvidence]))
		await expect(readWithOtherKey).rejects.toThrow("Inspection provider unavailable")
		const readWithoutEvidence = loadInspectionExecution("inspection-1", toHandleAfterModelChange(3, []))
		await expect(readWithoutEvidence).rejects.toThrow(
			inspectionKind === "security" ? "Inspection provider paused" : "Inspection provider unavailable",
		)
	}

	// expect no change of the connection, which every other kind runs on
	expect(toTableUpdates(sentQueries, "inspections")).toHaveLength(1)
	expect(toTableUpdates(sentQueries, "inspection_connections")).toEqual([])
})

test("a Security grant picks the same recommended Opus model whatever order the evidence comes in", async () => {
	// two recommended Opus models on Bedrock with Fable selected, in both orders
	const { other } = MODEL_IDS.bedrock
	const [firstOpusModelId, secondOpusModelId] = ["anthropic.claude-opus-5-5-v1:0", "anthropic.claude-opus-5-v1:0"]
	for (const evidenceRows of [
		[toEvidence("bedrock", firstOpusModelId, true), toEvidence("bedrock", secondOpusModelId, true)],
		[toEvidence("bedrock", secondOpusModelId, true), toEvidence("bedrock", firstOpusModelId, true)],
	]) {
		const bedrockConnection = {
			...toConnection("bedrock", other),
			inventory: [firstOpusModelId, secondOpusModelId, other].map((modelId) => ({ id: modelId, efforts: null })),
		}
		const securityGrant = await customerInspectionGrant(
			"owner",
			toHandle([[bedrockConnection], evidenceRows]),
			"security",
		)
		expect(securityGrant?.modelId).toBe(firstOpusModelId)
	}
})

test("another kind's run that loses its grant fails as before, with no provider pause", async () => {
	// a Performance run whose account moved to an OpenAI connection with no Performance evidence
	const sentQueries = stubConnectionPool()
	const openaiModelId = MODEL_IDS.openai.opus
	const movedHandle = toHandle([
		[toPinnedRun("performance")],
		[{ inspectionPayer: "customer" }],
		[toConnection("openai", openaiModelId)],
		[],
	])
	await expect(loadInspectionExecution("inspection-1", movedHandle)).rejects.toThrow("Inspection provider unavailable")
	expect(toTableUpdates(sentQueries, "inspections")).toEqual([])
})

test("a platform execution prefers its pin, then the Topic, then the environment", async () => {
	// use three distinct readers so each level has a visible effect
	stubConnectionPool()
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL"])
	Bun.env.DEFAULT_INSPECTION_MODEL = "openaiStandard"
	try {
		// a platform-paid Performance run pinned to the given model or to none
		const toPlatformInspectionHandle = (
			pinnedInspectionModel: InspectionModel | null,
			topicInspectionModel: InspectionModel | null = "anthropicStandard",
		): DbHandle =>
			toHandle([
				[
					{
						...toPinnedRun("performance"),
						inspectionPayer: "platform",
						pinnedInspectionModel,
						topicInspectionModel,
					},
				],
				[{ inspectionPayer: "platform" }],
			])

		// the unpinned run takes the default, and the run pinned to Claude Fable keeps Fable
		const defaultInspection = await loadInspectionExecution("inspection-1", toPlatformInspectionHandle(null, null))
		expect(defaultInspection.inspectionModel).toBe("openaiStandard")
		const unpinnedInspection = await loadInspectionExecution("inspection-1", toPlatformInspectionHandle(null))
		expect(unpinnedInspection.inspectionModel).toBe("anthropicStandard")
		// Prefer the execution pin even if both current settings differ.
		const fableInspection = await loadInspectionExecution(
			"inspection-1",
			toPlatformInspectionHandle("anthropicPremium"),
		)
		expect(fableInspection.inspectionModel).toBe("anthropicPremium")
	} finally {
		restoreEnvSettings()
	}
})

test("another kind's grant keeps the selected model, Fable included", async () => {
	const { other } = MODEL_IDS.anthropic
	const handle = toHandle([
		[toConnection("anthropic", other)],
		[{ ...toEvidence("anthropic", other, false), inspectionKind: "performance" }],
	])
	expect((await customerInspectionGrant("owner", handle, "performance"))?.modelId).toBe(other)
})

test("an unreadable customer grant stays on the customer route and fails before dispatch", async () => {
	// a customer payer can be known even though the encrypted connection cannot be read
	const connectionQueries = stubConnectionPool(({ text }) => {
		if (text.includes("inspection_payer")) {
			return [["customer"]]
		}
		throw new Error("Cannot read connection")
	})
	// the missing selection keeps the turn customer-paid through the reservation check
	const customerChat = await loadCustomerChat({
		id: "topic",
		ownerId: "owner",
		topicKind: "inspection",
		inspectionKind: "security",
	})
	if (!customerChat) {
		throw new Error("Unexpected platform route")
	}
	expect(customerChat.testedSelection).toBeNull()
	await expect(reserveInspectionChatAttempt(customerChat, "reply", 5)).rejects.toThrow("Inspection chat unavailable")
	expect(connectionQueries).toHaveLength(2)
})

test("customer recovery selects a verified Opus 5.5 deployment even when an older model sorts first", async () => {
	for (const provider of ["anthropic", "bedrock", "vertex"] as const) {
		const fallbackOpusModelId = MODEL_IDS[provider].opus
		const primaryOpusModelId = fallbackOpusModelId.replace("5-5", "5-6")
		const olderOpusModelId = fallbackOpusModelId.replace("5-5", "4-8")
		// give the same connection three eligible Opus releases
		const connection = {
			...toConnection(provider, primaryOpusModelId),
			inventory: [olderOpusModelId, primaryOpusModelId, fallbackOpusModelId].map((id) => ({ id, efforts: null })),
		}
		const evidence = [olderOpusModelId, primaryOpusModelId, fallbackOpusModelId].map((id) =>
			toEvidence(provider, id, true),
		)
		const handle = toHandle([[connection], evidence])
		const alternateGrantOptions = { excludedAiModelId: primaryOpusModelId, requiresOpus55: true }
		const verifiedGrant = await customerInspectionGrant("owner", handle, "security", alternateGrantOptions)
		expect(verifiedGrant?.modelId).toBe(fallbackOpusModelId)
		// keep the version constraint when the account loses 5.5
		const grantWithoutFallback = toHandle([[connection], evidence.slice(0, 2)])
		expect(await customerInspectionGrant("owner", grantWithoutFallback, "security", alternateGrantOptions)).toBeNull()
	}
})
