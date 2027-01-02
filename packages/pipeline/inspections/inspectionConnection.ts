import { inspectionKinds, isInspectionEnabled } from "@carlnotes/contracts/enums"
import {
	type ExecutionEvidence,
	evaluationVersion,
	type InspectionConnectionState,
	type InventoryModel,
	inspectionEffort,
	inspectionRoles,
	type ProviderCredential,
	supportsInspectionExecution,
} from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { lockInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import {
	inspectionConnections as connections,
	inspectionConnectionEvents as events,
	inspectionExecutionModels as executions,
} from "@carlnotes/db/schema/inspectionRepositories"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { discoverInspectionModels, externalInspectionId, providerContext } from "@carlnotes/server/inspectionInventory"
import { probeInspectionRole } from "@carlnotes/server/inspectionProviderProbe"
import { and, desc, eq, inArray, sql } from "drizzle-orm"

type Connection = typeof connections.$inferSelect
type Change =
	| { version: number; action: "connect"; credential: ProviderCredential; monthlyLimitCents: number }
	| { action: "refresh" | "remove"; version: number }
	| { action: "select"; version: number; modelId: string; monthlyLimitCents: number }

// how long the role probes of one access check may take together
const ACCESS_CHECK_TIMEOUT_MS = 45_000

async function currentConnection(ownerId: string): Promise<Connection | undefined> {
	const [row] = await db.select().from(connections).where(eq(connections.ownerId, ownerId))
	return row
}

async function approvedModels(
	credential: ProviderCredential,
	inventory: InventoryModel[],
): Promise<ExecutionEvidence[]> {
	const context = providerContext(credential)
	const rows = await db
		.select()
		.from(executions)
		.where(
			and(
				inArray(
					executions.inspectionKind,
					inspectionKinds.filter((inspectionKind) => isInspectionEnabled(inspectionKind)),
				),
				eq(executions.provider, credential.provider),
				eq(executions.context, context),
				eq(executions.version, evaluationVersion),
			),
		)
	// One owner selection serves both kinds. Prefer the existing default when both recommend a model.
	// Each run still requires passing evidence for its own kind in customerInspectionGrant.
	rows.sort(
		(leftModel, rightModel) =>
			Number(rightModel.recommended) - Number(leftModel.recommended) ||
			leftModel.inspectionKind.localeCompare(rightModel.inspectionKind),
	)
	return rows.filter(
		(row) =>
			row.verifiedAt &&
			row.rates &&
			inventory.some((model) => supportsInspectionExecution(model, row, credential.provider, context)),
	)
}

// Always project an explicit allowlist. Removal leaves a version tombstone for in-flight owner forms.
export async function inspectionConnectionStateFor(ownerId: string): Promise<InspectionConnectionState> {
	const connection = await currentConnection(ownerId)
	const history = await db
		.select({ action: events.action, provider: events.provider, modelId: events.modelId, createdAt: events.createdAt })
		.from(events)
		.where(eq(events.ownerId, ownerId))
		.orderBy(desc(events.createdAt))
		.limit(20)
	// only current evidence can mark a listed deployment as tested
	const inventory = connection?.inventory ?? []
	const stale = !connection?.checkedAt || connection.stale || Date.now() - connection.checkedAt.getTime() >= 86400000
	const approved = connection?.credential && !stale ? await approvedModels(connection.credential, inventory) : []
	// the account page reads model IDs and decisions only
	const models = inventory.map(({ id }) => {
		const evidence = approved.find((row) => row.modelId === id)
		return { id, tested: !!evidence, recommended: evidence?.recommended ?? false }
	})
	return {
		externalId: externalInspectionId(ownerId),
		version: connection?.version ?? 0,
		provider: connection?.credential ? connection.provider : null,
		monthlyLimitCents: connection?.credential ? connection.monthlyLimitCents : null,
		selectedModel: connection?.selectedModel ?? null,
		models,
		stale,
		events: history.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
	}
}

// A discovery result alone is insufficient. Run synthetic checks before storing any replacement.
async function checkAccess(
	ownerId: string,
	credential: ProviderCredential,
	inventory: InventoryModel[],
	selected?: string,
	signal?: AbortSignal,
): Promise<string | null> {
	const approved = await approvedModels(credential, inventory)
	const recommended = approved.find((model) => model.recommended)
	const evidence = selected ? approved.find((model) => model.modelId === selected) : recommended
	if (selected && !evidence) {
		throw new Error("Model unavailable")
	}
	// a first connection can check access before selecting a model
	const modelId =
		evidence?.modelId ??
		inventory.find((model) => model.efforts?.includes("high"))?.id ??
		inventory.find((model) => model.efforts === null)?.id
	if (!modelId) {
		throw new Error("No reachable model")
	}
	// test the roles required by the current evidence version
	const { template } = await fetchPromptTemplate("check-inspection-access")
	signal?.throwIfAborted()

	// probe every role together under one deadline
	const deadlineSignal = AbortSignal.timeout(ACCESS_CHECK_TIMEOUT_MS)
	const probeSignal = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal
	await Promise.all(
		inspectionRoles.map((role) =>
			probeInspectionRole(
				{
					ownerId,
					credential,
					modelId,
					prompt: writePrompt(template, { role }),
					role,
					effort: evidence ? inspectionEffort(role, evidence.efforts) : undefined,
				},
				probeSignal,
			),
		),
	)
	return evidence?.modelId ?? null
}

async function verifyChange(
	ownerId: string,
	change: Change,
	credential: ProviderCredential,
	prior?: Connection,
	signal?: AbortSignal,
): Promise<{ inventory: InventoryModel[] | null; selectedModel: string | null }> {
	const removing = change.action === "remove"
	let inventory: InventoryModel[] | null = null
	let selectedModel: string | null = null
	if (!removing) {
		try {
			inventory = await discoverInspectionModels(ownerId, credential, signal)
			if (change.action === "refresh" && prior?.stale && prior.selectedModel) {
				// Discovery alone cannot prove that paid requests work after a provider rejected one.
				selectedModel = await checkAccess(ownerId, credential, inventory, prior.selectedModel, signal)
			} else if (change.action === "refresh") {
				const available = await approvedModels(credential, inventory)
				selectedModel =
					available.find((candidateModel) => candidateModel.modelId === prior?.selectedModel)?.modelId ?? null
			} else {
				selectedModel = await checkAccess(
					ownerId,
					credential,
					inventory,
					change.action === "select" ? change.modelId : undefined,
					signal,
				)
			}
		} catch {
			signal?.throwIfAborted()
			// a failed refresh invalidates the checked inventory
			if (change.action === "refresh") {
				await db
					.update(connections)
					.set({ stale: true, checkedAt: new Date() })
					.where(and(eq(connections.ownerId, ownerId), eq(connections.version, change.version)))
			}

			throw new Error("Provider verification failed")
		}
	}

	return { inventory, selectedModel }
}

// The sweep lease serializes discovery. Keep failed lists disabled and wait a day before the next automatic retry.
export async function refreshInspectionInventories(signal: AbortSignal): Promise<void> {
	const due = await db
		.select({ ownerId: connections.ownerId, version: connections.version })
		.from(connections)
		.innerJoin(billingSubscriptions, eq(billingSubscriptions.userId, connections.ownerId))
		.where(
			and(
				eq(billingSubscriptions.inspectionPayer, "customer"),
				sql`${connections.credential} is not null and (${connections.checkedAt} is null or ${connections.checkedAt}<=now()-interval '23 hours 55 minutes')`,
			),
		)
		.orderBy(sql`${connections.checkedAt} asc nulls first`)
		.limit(10)
	// Leave unfinished connections due for the next sweep when this refresh window ends.
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)])
	await runWithConcurrency(due, 3, async ({ ownerId, version }) => {
		if (deadline.aborted) {
			return
		}
		// one unavailable provider must not stop the refresh batch
		await changeInspectionConnection(ownerId, { action: "refresh", version }, deadline).catch(() => undefined)
	})
	signal.throwIfAborted()
}

export async function changeInspectionConnection(ownerId: string, change: Change, signal?: AbortSignal): Promise<void> {
	const prior = await currentConnection(ownerId)
	if ((prior?.version ?? 0) !== change.version) {
		throw new Error("Connection changed")
	}
	// a rotation supplies a new credential
	const credential = change.action === "connect" ? change.credential : prior?.credential
	if (!credential) {
		throw new Error("No provider")
	}
	// keep the current limit when the edit only changes access
	const provider = credential.provider
	const version = change.version + 1
	const monthlyLimitCents = "monthlyLimitCents" in change ? change.monthlyLimitCents : prior?.monthlyLimitCents
	if (!monthlyLimitCents) {
		throw new Error("Missing monthly limit")
	}
	// Revocation must work even if provider verification or billing is unavailable.
	const removing = change.action === "remove"
	const credentialVersion =
		change.action === "connect" || removing ? (prior?.credentialVersion ?? 0) + 1 : prior?.credentialVersion
	const { inventory, selectedModel } = await verifyChange(ownerId, change, credential, prior, signal)
	signal?.throwIfAborted()
	// Recheck billing and serialize even the first insert. Only a successful mutation advances the version.
	await db.transaction(async (tx) => {
		await lockInspectionProvider(tx, ownerId)
		// a concurrent edit may have committed during provider verification
		const [current] = await tx
			.select({ version: connections.version })
			.from(connections)
			.where(eq(connections.ownerId, ownerId))
			.for("update")
		if ((current?.version ?? 0) !== change.version) {
			throw new Error("Connection changed")
		}
		// removing a connection remains possible after a payer change
		if (!removing) {
			const [subscription] = await tx
				.select({ payer: billingSubscriptions.inspectionPayer })
				.from(billingSubscriptions)
				.where(eq(billingSubscriptions.userId, ownerId))
				.for("share")
			// the subscription determines who can retain the connection
			if (subscription?.payer !== "customer") {
				throw new Error("Own key required")
			}
		}
		// removal keeps the version for in-flight attempts
		const values = {
			provider,
			version,
			credentialVersion,
			credential: removing ? null : credential,
			selectedModel,
			inventory,
			monthlyLimitCents,
			checkedAt: removing ? null : new Date(),
			stale: removing,
		}
		await tx
			.insert(connections)
			.values({ ownerId, ...values })
			.onConflictDoUpdate({ target: connections.ownerId, set: values })
		// the audit event distinguishes first connection from rotation
		const action = change.action === "connect" && prior?.credential ? "rotate" : change.action
		await tx.insert(events).values({ ownerId, action, provider, version, modelId: selectedModel })
	})
}
