import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type ExecutionEvidence,
	evaluationVersion,
	type InspectionProviderPause,
	inspectionOpusVersion,
	isCustomerInspectionModelAllowed,
	type ProviderCredential,
	supportsInspectionExecution,
	toDefaultInspectionModel,
} from "@carlnotes/contracts/inspectionProviders"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { and, eq, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import { billingSubscriptions } from "./schema/billing"
import { inspectionChatAttempts } from "./schema/inspectionChat"
import {
	inspectionModelCalls as calls,
	inspectionConnections as connections,
	inspectionConnectionEvents as events,
	inspectionRepositories,
	inspectionSteps,
	inspections,
	inspectionExecutionModels as models,
} from "./schema/inspections"

// the grant a customer-paid inspection runs on, with the owner's credential at its version
type CustomerGrant = {
	ownerId: string
	version: number
	credential: ProviderCredential
	// the granted model, its efforts and rates, and the monthly limit
	modelId: string
	efforts: ExecutionEvidence["efforts"]
	rates: InspectionModelAttempt["rates"]
	monthlyLimitCents: number
	requiresOpus55?: boolean
}

export async function loadInspectionPayer(ownerId: string, handle: DbHandle = db): Promise<"customer" | "platform"> {
	const [subscription] = await handle
		.select({ inspectionPayer: billingSubscriptions.inspectionPayer })
		.from(billingSubscriptions)
		.where(eq(billingSubscriptions.userId, ownerId))
	return subscription?.inspectionPayer ?? "platform"
}

// Discovery, evaluation and the owner's selection must all agree on the same deployment.
export async function customerInspectionGrant(
	ownerId: string,
	handle: DbHandle = db,
	inspectionKind: InspectionKind = "performance",
	excludedAiModelId?: string,
	requiresOpus55 = false,
): Promise<CustomerGrant | null> {
	// the owner's connection, which needs a credential and a selected model
	const [connection] = await handle.select().from(connections).where(eq(connections.ownerId, ownerId))
	if (
		!connection?.credential ||
		!connection.selectedModel ||
		// a stale connection, or one checked more than a day ago
		connection.stale ||
		!connection.checkedAt ||
		Date.now() - connection.checkedAt.getTime() >= 86400000
	) {
		return null
	}

	// the credential's provider must match the connection's
	const { credential: inspectionCredential, selectedModel, monthlyLimitCents, credentialVersion } = connection
	if (inspectionCredential.provider !== connection.provider) {
		return null
	}

	// this kind's evidence for every model the account's provider and context reach
	const context = providerContext(inspectionCredential)
	const evidenceRows = await handle
		.select()
		.from(models)
		.where(
			and(
				eq(models.inspectionKind, inspectionKind),
				eq(models.version, evaluationVersion),
				eq(models.provider, inspectionCredential.provider),
				eq(models.context, context),
			),
		)

	// the selected model, or for Security without a selected Opus model, the account's recommended Opus models in id
	// order, so every read picks the same one
	const isSelectedModelAllowed = isCustomerInspectionModelAllowed(
		inspectionKind,
		inspectionCredential.provider,
		selectedModel,
	)
	const modelIds =
		isSelectedModelAllowed && !excludedAiModelId && !requiresOpus55
			? [selectedModel]
			: evidenceRows
					// Restrict alternates to recommended deployments on the pinned account.
					.filter(
						(evidenceRow) =>
							evidenceRow.modelId !== excludedAiModelId &&
							(!requiresOpus55 || inspectionOpusVersion(evidenceRow.modelId) === "5-5") &&
							evidenceRow.recommended &&
							isCustomerInspectionModelAllowed(inspectionKind, inspectionCredential.provider, evidenceRow.modelId),
					)
					.map((evidenceRow) => evidenceRow.modelId)
					.sort()

	// the first model the inventory lists with passing evidence and chargeable rates
	for (const modelId of modelIds) {
		const aiModel = connection.inventory?.find((inventoryModel) => inventoryModel.id === modelId)
		const modelEvidence = evidenceRows.find((evidenceRow) => evidenceRow.modelId === modelId)

		// the grant for a listed model with verified evidence, chargeable rates, and execution support
		if (
			aiModel &&
			modelEvidence?.verifiedAt &&
			modelEvidence.rates &&
			isChargeable(modelEvidence.rates) &&
			supportsInspectionExecution(aiModel, modelEvidence, inspectionCredential.provider, context)
		) {
			return {
				ownerId,
				version: credentialVersion,
				credential: inspectionCredential,
				modelId,
				efforts: modelEvidence.efforts,
				rates: modelEvidence.rates,
				monthlyLimitCents,
			}
		}
	}
	return null
}

// whether every rate is a finite non-negative number, with input and output priced
function isChargeable(modelRates: InspectionModelAttempt["rates"]): boolean {
	return (
		[
			modelRates.inputCostPerToken,
			modelRates.outputCostPerToken,
			modelRates.cacheReadInputTokenCost,
			modelRates.cacheCreationInputTokenCost,
		].every((tokenRate) => Number.isFinite(tokenRate) && tokenRate >= 0) &&
		modelRates.inputCostPerToken > 0 &&
		modelRates.outputCostPerToken > 0
	)
}

export async function loadInspectionBillingPin(
	ownerId: string,
	handle: DbHandle,
	inspectionKind: InspectionKind = "performance",
): Promise<
	Pick<typeof inspections.$inferInsert, "inspectionPayer" | "provider" | "providerModelId" | "credentialVersion">
> {
	// a platform payer pins nothing else
	const inspectionPayer = await loadInspectionPayer(ownerId, handle)
	if (inspectionPayer === "platform") {
		return { inspectionPayer }
	}

	// a customer payer pins the grant's provider, model, and credential version
	const grant = await customerInspectionGrant(ownerId, handle, inspectionKind)
	if (!grant) {
		throw new Error("Inspection provider unavailable")
	}
	return {
		inspectionPayer,
		provider: grant.credential.provider,
		providerModelId: grant.modelId,
		credentialVersion: grant.version,
	}
}

// Identify durable recording requests independently of the encrypted payload.
export const PENDING_INSPECTION_SCRIPT_STEP_KEY = "report-script-pending"
export const PENDING_INSPECTION_FILM_STEP_KEY = "report-film-pending"

// Limit late recording work to an explicit delivery request.
export const hasPendingInspectionScript = sql<boolean>`(${inspections.status}='succeeded' and ${inspections.stage}='done'
 and ${inspections.progressRevision} is not null and exists(select 1 from ${inspectionSteps}
 where ${inspectionSteps.inspectionId}=${inspections.id} and ${inspectionSteps.stepKey}=${PENDING_INSPECTION_SCRIPT_STEP_KEY}))`

class InspectionEntitlementLost extends Error {}

// Wait for a failed reservation to release its row and provider locks before saving the pause.
async function withProviderPause<T>(inspectionId: string, run: () => Promise<T>): Promise<T> {
	try {
		return await run()
	} catch (error) {
		if (!(error instanceof InspectionEntitlementLost)) {
			throw error
		}
		// Keep valid credentials when only the selected model changed.
		await pauseInspectionProvider(inspectionId, "entitlement", { isConnectionKept: true })
		throw new Error("Inspection provider paused")
	}
}

export function withInspectionReservation<T>(
	inspectionId: string,
	reserve: (transaction: DbTransaction) => Promise<T>,
): Promise<T> {
	return withProviderPause(inspectionId, () => db.transaction(reserve))
}

// Defer a lost entitlement to the reservation boundary while a lock is held.
export async function inspectionGrant(
	inspectionId: string,
	transaction?: DbTransaction,
): Promise<CustomerGrant | null> {
	const execution = transaction
		? await readInspectionExecution(inspectionId, transaction)
		: await loadInspectionExecution(inspectionId)
	return execution.grant
}

/** Check the payer and load the Topic’s model for this activity. */
export function loadInspectionExecution(
	inspectionId: string,
	handle: DbHandle = db,
): ReturnType<typeof readInspectionExecution> {
	return withProviderPause(inspectionId, () => readInspectionExecution(inspectionId, handle))
}

async function readInspectionExecution(
	inspectionId: string,
	handle: DbHandle,
): Promise<{
	grant: CustomerGrant | null
	inspectionModel: InspectionModel
	inspectionKind: InspectionKind
	scriptReservationOwnerId?: string
}> {
	// the Inspection's pinned payer, provider, model, and credential version, with its original platform model
	const [inspectionRow] = await handle
		.select({
			ownerId: inspections.ownerId,
			inspectionPayer: inspections.inspectionPayer,
			inspectionKind: inspections.inspectionKind,
			provider: inspections.provider,
			modelId: inspections.providerModelId,
			version: inspections.credentialVersion,
			status: inspections.status,
			stage: inspections.stage,
			progressRevision: inspections.progressRevision,
			paused: inspections.providerPause,
			requiresOpus55: sql<boolean>`${inspections.recoveryMetrics}->>'opusRetentionFallback'='1'`,
			isScriptPending: hasPendingInspectionScript,
			isPlatformSponsored: inspections.isPlatformSponsored,
			pinnedInspectionModel: inspections.pinnedInspectionModel,
			topicInspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspections)
		.leftJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(eq(inspections.id, inspectionId))

	// allow recording to finish after the Inspection publishes its report
	const isFinishingRecording =
		inspectionRow?.status === "succeeded" &&
		inspectionRow.progressRevision != null &&
		inspectionRow.stage === "recording"

	// require the same payer for active work and pending script retries
	if (
		!inspectionRow?.ownerId ||
		inspectionRow.paused ||
		(inspectionRow.status !== "running" && !inspectionRow.isScriptPending && !isFinishingRecording) ||
		(await loadInspectionPayer(inspectionRow.ownerId, handle)) !== inspectionRow.inspectionPayer
	) {
		throw new Error("Inspection payer unavailable")
	}
	// apply the same settlement fence in child and enrichment activities.
	const inspectionAttemptContext = inspectionAttempt.getStore()
	if (inspectionAttemptContext && inspectionRow.progressRevision != null) {
		inspectionAttemptContext.durable = true
	}
	// Use the Topic only for older executions without a pin.
	const { inspectionKind } = inspectionRow
	if (inspectionRow.inspectionPayer === "platform") {
		return {
			grant: null,
			...(inspectionRow.isScriptPending &&
				!inspectionRow.isPlatformSponsored && { scriptReservationOwnerId: inspectionRow.ownerId }),
			inspectionModel:
				inspectionRow.pinnedInspectionModel ??
				inspectionRow.topicInspectionModel ??
				toDefaultInspectionModel(inspectionKind, defaultInspectionModel()),
			inspectionKind,
		}
	}

	// the owner's current grant
	const ownerInspectionGrant = await customerInspectionGrant(inspectionRow.ownerId, handle, inspectionKind)

	// pause a Security Inspection whose account no longer reaches its pinned model, which leaves the credentials valid
	const isPinnedModelLost =
		!ownerInspectionGrant ||
		ownerInspectionGrant.credential.provider !== inspectionRow.provider ||
		ownerInspectionGrant.modelId !== inspectionRow.modelId
	if (inspectionKind === "security" && isPinnedModelLost) {
		throw new InspectionEntitlementLost()
	}

	// refuse a grant whose provider, credential version, or model differs from the pin
	if (isPinnedModelLost || ownerInspectionGrant.version !== inspectionRow.version) {
		throw new Error("Inspection provider unavailable")
	}

	// Security runs Claude Opus, and every other kind runs the default model
	return {
		grant: inspectionRow.requiresOpus55 ? { ...ownerInspectionGrant, requiresOpus55: true } : ownerInspectionGrant,
		inspectionModel: toDefaultInspectionModel(inspectionKind, defaultInspectionModel()),
		inspectionKind,
	}
}

// Stop further dispatches atomically. A late error cannot invalidate a newly connected account.
export async function pauseInspectionProvider(
	inspectionId: string,
	inspectionProviderPause: InspectionProviderPause,
	{ isConnectionKept = false }: { isConnectionKept?: boolean } = {},
): Promise<void> {
	await db.transaction(async (tx) => {
		const [run] = await tx
			.update(inspections)
			.set({ providerPause: inspectionProviderPause, providerPausedAt: new Date() })
			.where(
				and(
					eq(inspections.id, inspectionId),
					eq(inspections.inspectionPayer, "customer"),
					sql`(${inspections.status}='running' or ${hasPendingInspectionScript} or (${inspections.status}='succeeded' and ${inspections.stage}='recording'))`,
					sql`${inspections.providerPause} is null`,
				),
			)
			.returning({
				ownerId: inspections.ownerId,
				version: inspections.credentialVersion,
				provider: inspections.provider,
			})
		// Neither a missing receipt, a local limit, nor a model outside the Security allowlist proves the credentials are
		// invalid.
		const isCredentialFailureUnproven =
			isConnectionKept || inspectionProviderPause === "limit" || inspectionProviderPause === "unconfirmed"
		if (isCredentialFailureUnproven || !run?.ownerId || !run.version || !run.provider) {
			return
		}

		// mark the connection stale at its next version
		const [changed] = await tx
			.update(connections)
			.set({ stale: true, version: sql`${connections.version}+1`, checkedAt: new Date() })
			.where(
				and(
					eq(connections.ownerId, run.ownerId),
					eq(connections.credentialVersion, run.version),
					eq(connections.provider, run.provider),
				),
			)
			.returning({ version: connections.version })

		// record a failed event at the connection's new version
		if (changed) {
			await tx
				.insert(events)
				.values({ ownerId: run.ownerId, provider: run.provider, version: changed.version, action: "failed" })
		}
	})
}

/**
 * Serializes edits and reservations against one provider account.
 */
export async function lockInspectionProvider(handle: DbHandle, ownerId: string): Promise<void> {
	await handle.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`inspection-provider:${ownerId}`},0))`)
}

// Include unfinished work across month boundaries. Finished work retains only unresolved requests and billed usage.
export async function reserveInspectionModels(
	inspectionId: string,
	ownerId: string,
	maxHoldCents: number,
	minHoldCents: number,
): Promise<number | null> {
	return withInspectionReservation(inspectionId, async (tx) => {
		// take the owner's provider lock and load the grant, which must still belong to the owner
		await lockInspectionProvider(tx, ownerId)
		const grant = await inspectionGrant(inspectionId, tx)
		if (!grant) {
			return null
		}
		if (grant.ownerId !== ownerId) {
			throw new Error("Inspection owner changed")
		}

		// hold what is left of the monthly limit up to the maximum, or nothing below the minimum
		const committed = await customerCommittedCents(tx, ownerId, inspectionId)
		const cents = Math.min(maxHoldCents, grant.monthlyLimitCents - committed)
		if (cents < minHoldCents) {
			return 0
		}

		// save the hold on the running Inspection
		await tx
			.update(inspections)
			.set({ customerHoldCents: cents })
			.where(and(eq(inspections.id, inspectionId), eq(inspections.ownerId, ownerId), eq(inspections.status, "running")))
		return cents
	})
}

// Under the owner's provider lock, count settled calls in their own UTC month. Only outstanding obligations
// cross the month boundary. Keep the unused allowance until the last billable stage ends.
export async function customerCommittedCents(
	handle: DbHandle,
	ownerId: string,
	inspectionIdForHoldReplacement?: string,
): Promise<number> {
	// each Inspection's settled cost this month, its pending cents, and its unused hold
	const monthStart = sql`date_trunc('month',now(),'UTC')`
	const settledInspectionCents = sql`(select ceil(coalesce(sum((${calls.measurement}->>'costDollars')::numeric),0)*100)
		from ${calls} where ${calls.inspectionId}=${inspections.id} and ${calls.startedAt}>=${monthStart})`
	const pendingInspectionCents = sql`(select coalesce(sum(${calls.pendingCents}),0) from ${calls} where ${calls.inspectionId}=${inspections.id})`
	const unusedInspectionHoldCents = sql`case when
		(${inspections.status}='running' or (${inspections.status}='succeeded' and ${inspections.stage}='recording' and ${inspections.progressRevision} is not null))
		and ${inspections.id} is distinct from ${inspectionIdForHoldReplacement ?? null}
		then ${inspections.customerHoldCents}-${inspections.customerModelCents} else 0 end`

	// the settled cost plus the larger of the pending cents and the unused hold, over the owner's customer-paid
	// Inspections
	const [inspectionCommitment] = await handle
		.select({
			cents:
				sql<number>`coalesce(sum(${settledInspectionCents}+greatest(${pendingInspectionCents},${unusedInspectionHoldCents})),0)`.mapWith(
					Number,
				),
		})
		.from(inspections)
		.where(and(eq(inspections.ownerId, ownerId), eq(inspections.inspectionPayer, "customer")))
	// chat holds are independent of the Inspection whose report a member reads
	const [chatCommitment] = await handle
		.select({
			cents:
				sql<number>`coalesce(sum(${inspectionChatAttempts.pendingCents}),0) + ceil(coalesce(sum(${inspectionChatAttempts.costDollars}) filter (where ${inspectionChatAttempts.startedAt} >= ${monthStart}),0)*100)`.mapWith(
					Number,
				),
		})
		.from(inspectionChatAttempts)
		.where(
			and(
				eq(inspectionChatAttempts.ownerId, ownerId),
				sql`(${inspectionChatAttempts.startedAt} >= ${monthStart} or ${inspectionChatAttempts.pendingCents} > 0)`,
			),
		)
	return (inspectionCommitment?.cents ?? 0) + (chatCommitment?.cents ?? 0)
}
