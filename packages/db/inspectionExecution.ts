import { DEFAULT_INSPECTION_MODEL, type InspectionKind, type InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type ExecutionEvidence,
	evaluationVersion,
	type InspectionProviderPause,
	type ProviderCredential,
	supportsInspectionExecution,
} from "@carlnotes/contracts/inspectionProviders"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { and, eq, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { billingSubscriptions } from "./schema/billing"
import {
	inspectionModelCalls as calls,
	inspectionConnections as connections,
	inspectionConnectionEvents as events,
	inspectionRepositories,
	inspections,
	inspectionExecutionModels as models,
} from "./schema/inspections"

type CustomerGrant = {
	ownerId: string
	version: number
	credential: ProviderCredential
	modelId: string
	efforts: ExecutionEvidence["efforts"]
	rates: InspectionModelAttempt["rates"]
	monthlyLimitCents: number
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
): Promise<CustomerGrant | null> {
	const [connection] = await handle.select().from(connections).where(eq(connections.ownerId, ownerId))
	if (
		!connection?.credential ||
		!connection.selectedModel ||
		connection.stale ||
		!connection.checkedAt ||
		Date.now() - connection.checkedAt.getTime() >= 86400000
	) {
		return null
	}
	const { credential, selectedModel: modelId, monthlyLimitCents, credentialVersion: version } = connection
	const aiModel = connection.inventory?.find((item) => item.id === modelId)
	if (!aiModel || credential.provider !== connection.provider) {
		return null
	}
	const context = providerContext(credential)
	const [evidence] = await handle
		.select()
		.from(models)
		.where(
			and(
				eq(models.inspectionKind, inspectionKind),
				eq(models.version, evaluationVersion),
				eq(models.provider, credential.provider),
				eq(models.context, context),
				eq(models.modelId, modelId),
			),
		)
	if (
		!evidence?.verifiedAt ||
		!evidence.rates ||
		!supportsInspectionExecution(aiModel, evidence, credential.provider, context)
	) {
		return null
	}
	const rates = evidence.rates
	if (
		![
			rates.inputCostPerToken,
			rates.outputCostPerToken,
			rates.cacheReadInputTokenCost,
			rates.cacheCreationInputTokenCost,
		].every((rate) => Number.isFinite(rate) && rate >= 0) ||
		!rates.inputCostPerToken ||
		!rates.outputCostPerToken
	) {
		return null
	}
	return { ownerId, version, credential, modelId, efforts: evidence.efforts, rates, monthlyLimitCents }
}

export async function loadInspectionBillingPin(
	ownerId: string,
	handle: DbHandle,
	inspectionKind: InspectionKind = "performance",
): Promise<
	Pick<typeof inspections.$inferInsert, "inspectionPayer" | "provider" | "providerModelId" | "credentialVersion">
> {
	const inspectionPayer = await loadInspectionPayer(ownerId, handle)
	if (inspectionPayer === "platform") {
		return { inspectionPayer }
	}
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

// A stale job must never acquire a different key, model or payer on a retry.
export async function inspectionGrant(inspectionId: string, handle: DbHandle = db): Promise<CustomerGrant | null> {
	return (await loadInspectionExecution(inspectionId, handle)).grant
}

/** Check the payer and load the Topic’s model for this activity. */
export async function loadInspectionExecution(
	inspectionId: string,
	handle: DbHandle = db,
): Promise<{ grant: CustomerGrant | null; inspectionModel: InspectionModel }> {
	const [pin] = await handle
		.select({
			ownerId: inspections.ownerId,
			inspectionPayer: inspections.inspectionPayer,
			inspectionKind: inspections.inspectionKind,
			provider: inspections.provider,
			modelId: inspections.providerModelId,
			version: inspections.credentialVersion,
			status: inspections.status,
			paused: inspections.providerPause,
			inspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspections)
		.leftJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(eq(inspections.id, inspectionId))
	if (
		!pin?.ownerId ||
		pin.paused ||
		pin.status !== "running" ||
		(await loadInspectionPayer(pin.ownerId, handle)) !== pin.inspectionPayer
	) {
		throw new Error("Inspection payer unavailable")
	}
	if (pin.inspectionPayer === "platform") {
		return { grant: null, inspectionModel: pin.inspectionModel ?? DEFAULT_INSPECTION_MODEL }
	}
	const grant = await customerInspectionGrant(pin.ownerId, handle, pin.inspectionKind)
	if (
		!grant ||
		grant.credential.provider !== pin.provider ||
		grant.version !== pin.version ||
		grant.modelId !== pin.modelId
	) {
		throw new Error("Inspection provider unavailable")
	}
	return { grant, inspectionModel: DEFAULT_INSPECTION_MODEL }
}

// Stop further dispatches atomically. A late error cannot invalidate a newly connected account.
export async function pauseInspectionProvider(inspectionId: string, reason: InspectionProviderPause): Promise<void> {
	await db.transaction(async (tx) => {
		const [run] = await tx
			.update(inspections)
			.set({ providerPause: reason, providerPausedAt: new Date() })
			.where(
				and(
					eq(inspections.id, inspectionId),
					eq(inspections.inspectionPayer, "customer"),
					eq(inspections.status, "running"),
					sql`${inspections.providerPause} is null`,
				),
			)
			.returning({
				ownerId: inspections.ownerId,
				version: inspections.credentialVersion,
				provider: inspections.provider,
			})
		// Neither a missing receipt nor a local limit proves the credentials are invalid.
		if (reason === "limit" || reason === "unconfirmed" || !run?.ownerId || !run.version || !run.provider) {
			return
		}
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
		if (changed) {
			await tx
				.insert(events)
				.values({ ownerId: run.ownerId, provider: run.provider, version: changed.version, action: "failed" })
		}
	})
}

// Include unfinished work across month boundaries. Finished work retains only unresolved requests and billed usage.
export async function reserveInspectionModels(
	inspectionId: string,
	ownerId: string,
	maximum: number,
	minimum: number,
): Promise<number | null> {
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`inspection-provider:${ownerId}`},0))`)
		const grant = await inspectionGrant(inspectionId, tx)
		if (!grant) {
			return null
		}
		if (grant.ownerId !== ownerId) {
			throw new Error("Inspection owner changed")
		}
		const committed = await customerCommittedCents(tx, ownerId, inspectionId)
		const cents = Math.min(maximum, grant.monthlyLimitCents - committed)
		if (cents < minimum) {
			return 0
		}
		await tx
			.update(inspections)
			.set({ customerHoldCents: cents })
			.where(and(eq(inspections.id, inspectionId), eq(inspections.ownerId, ownerId), eq(inspections.status, "running")))
		return cents
	})
}

// Under the owner's provider lock, count settled calls in their own UTC month. Only outstanding obligations
// cross the month boundary. Pending dispatches use part of a running hold, never an additional reservation.
export async function customerCommittedCents(handle: DbHandle, ownerId: string, replacingId?: string): Promise<number> {
	const monthStart = sql`date_trunc('month',now(),'UTC')`
	const settled = sql`(select ceil(coalesce(sum((${calls.measurement}->>'costDollars')::numeric),0)*100)
		from ${calls} where ${calls.inspectionId}=${inspections.id} and ${calls.startedAt}>=${monthStart})`
	const pending = sql`(select coalesce(sum(${calls.pendingCents}),0) from ${calls} where ${calls.inspectionId}=${inspections.id})`
	const remaining = sql`case when ${inspections.status}='running' and ${inspections.id} is distinct from ${replacingId ?? null}
		then ${inspections.customerHoldCents}-${inspections.customerModelCents} else 0 end`
	const [total] = await handle
		.select({ cents: sql<number>`coalesce(sum(${settled}+greatest(${pending},${remaining})),0)`.mapWith(Number) })
		.from(inspections)
		.where(and(eq(inspections.ownerId, ownerId), eq(inspections.inspectionPayer, "customer")))
	return total?.cents ?? 0
}
