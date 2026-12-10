import { createHash } from "node:crypto"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	evaluationVersion,
	type InspectionProvider,
	type InventoryModel,
	inspectionProviders,
	type PlatformInspectionInventory,
	type PlatformInspectionRequest,
	type ProviderCredential,
	supportsInspectionExecution,
} from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { cacheJson, deleteRedisKeys } from "@carlnotes/db/redis"
import { inspectionExecutionModels } from "@carlnotes/db/schema/inspections"
import { discoverInspectionModels, providerContext } from "@carlnotes/server/inspectionInventory"
import { and, eq, sql } from "drizzle-orm"

type Inventory = PlatformInspectionInventory[number]
type AiModel = Inventory["models"][number]
type Evidence = typeof inspectionExecutionModels.$inferSelect

// A platform discovery key stays server-side. Never substitute a billing owner's access.
function platformCredential(provider: InspectionProvider): ProviderCredential | null {
	// keep the original Anthropic name available while the inspection key rolls out
	const anthropicKey = Bun.env.INSPECTION_ANTHROPIC_API_KEY || Bun.env.CODE_INSPECTION_API_KEY
	if (provider === "anthropic" && anthropicKey) {
		return { provider, apiKey: anthropicKey }
	}
	if (provider === "openai" && Bun.env.INSPECTION_OPENAI_API_KEY) {
		return { provider, apiKey: Bun.env.INSPECTION_OPENAI_API_KEY }
	}
	return null
}

function platformOption(
	aiModel: InventoryModel,
	context: string,
	provider: InspectionProvider,
	row?: Evidence,
): AiModel {
	const passed = !!(row?.rates && row.verifiedAt && supportsInspectionExecution(aiModel, row, provider, context))
	return {
		id: aiModel.id,
		context,
		executionId: row?.id ?? null,
		version: row?.version ?? null,
		recommended: row?.recommended ?? false,
		roles: row?.roles ?? [],
		efforts: passed ? (row?.efforts ?? null) : aiModel.efforts,
		status: passed ? "passed" : row?.passed === false ? "failed" : "unverified",
	}
}

// Preserve inaccessible identities so that a change of provider permissions is visible to an administrator.
async function platformInventory(
	provider: InspectionProvider,
	history: Evidence[],
	refresh: boolean,
): Promise<Inventory> {
	const credential = platformCredential(provider)
	const context = credential ? providerContext(credential) : provider
	const aiModels: AiModel[] = []
	let state: Inventory["state"] = "unconfigured"
	if (credential) {
		const digest = createHash("sha256").update(JSON.stringify(credential)).digest("hex")
		const key = ["inspection-inventory", "platform", provider, context, digest].join(":")
		try {
			if (refresh) {
				await deleteRedisKeys(key)
			}
			const available = await cacheJson({
				key,
				ttlMs: 86400000,
				load: () => discoverInspectionModels("platform", credential),
			})
			const records = new Map(
				history
					.filter((row) => row.version === evaluationVersion && row.context === context)
					.map((row) => [row.modelId, row]),
			)
			for (const aiModel of available) {
				aiModels.push(platformOption(aiModel, context, provider, records.get(aiModel.id)))
			}
			state = "current"
		} catch {
			state = "stale"
		}
	}
	const visible = new Set(aiModels.map((aiModel) => aiModel.executionId))
	for (const row of history) {
		if (!visible.has(row.id)) {
			aiModels.push({
				id: row.modelId,
				context: row.context,
				executionId: row.id,
				version: row.version,
				recommended: row.recommended,
				roles: row.roles,
				efforts: row.efforts,
				status: "missing",
			})
		}
	}
	return { provider, state, models: aiModels }
}

async function readPlatformInventory(
	refresh: boolean,
	inspectionKind: InspectionKind,
): Promise<PlatformInspectionInventory> {
	const history = await db
		.select()
		.from(inspectionExecutionModels)
		.where(eq(inspectionExecutionModels.inspectionKind, inspectionKind))
	return Promise.all(
		inspectionProviders.map((provider) =>
			platformInventory(
				provider,
				history.filter((row) => row.provider === provider),
				refresh,
			),
		),
	)
}

// The client only names an existing evaluation. A recommendation can never mark an evaluation as passed.
export async function managePlatformInventory(
	request: PlatformInspectionRequest,
): Promise<PlatformInspectionInventory | null> {
	// Older admin clients request the Performance inventory. Keep each recommendation within its own kind.
	const inspectionKind = request.inspectionKind ?? "performance"
	const inventory = await readPlatformInventory(request.action !== "list", inspectionKind)
	if (request.action !== "recommend") {
		return inventory
	}
	const selectedAiModel = inventory
		.flatMap((entry) => (entry.state === "current" ? entry.models : []))
		.find((aiModel) => aiModel.executionId === request.executionId && aiModel.status === "passed")
	if (!selectedAiModel) {
		return null
	}
	const changed = await db.transaction(async (tx) => {
		const [row] = await tx
			.select()
			.from(inspectionExecutionModels)
			.where(
				and(
					eq(inspectionExecutionModels.id, request.executionId),
					eq(inspectionExecutionModels.version, evaluationVersion),
					eq(inspectionExecutionModels.passed, true),
					eq(inspectionExecutionModels.inspectionKind, inspectionKind),
				),
			)
			.for("update")
		if (
			!row?.verifiedAt ||
			!row.rates ||
			row.modelId !== selectedAiModel.id ||
			row.context !== selectedAiModel.context
		) {
			return false
		}
		await tx
			.update(inspectionExecutionModels)
			.set({ recommended: sql`${inspectionExecutionModels.id}=${row.id}` })
			.where(
				and(
					eq(inspectionExecutionModels.provider, row.provider),
					eq(inspectionExecutionModels.context, row.context),
					eq(inspectionExecutionModels.inspectionKind, row.inspectionKind),
					eq(inspectionExecutionModels.version, evaluationVersion),
				),
			)
		return true
	})
	return changed ? readPlatformInventory(false, inspectionKind) : null
}
