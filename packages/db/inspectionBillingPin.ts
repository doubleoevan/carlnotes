// who pays for an Inspection, and the model grant that a customer's own provider key gives
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type ExecutionEvidence,
	evaluationVersion,
	inspectionOpusVersion,
	isCustomerInspectionModelAllowed,
	type ProviderCredential,
	supportsInspectionExecution,
} from "@carlnotes/contracts/inspectionProviders"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { DAY_MS } from "@carlnotes/contracts/time"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { and, eq } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { billingSubscriptions } from "./schema/billing"
import {
	inspectionConnections as connections,
	inspectionExecutionModels as models,
} from "./schema/inspectionRepositories"
import type { inspections } from "./schema/inspections"

// the model grant of a customer-paid Inspection, with the billed user's credential and its version
export type CustomerInspectionGrant = {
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

/**
 * Returns who pays for the model calls of a Topic owner's Inspections: the owner's provider account or the platform.
 */
export async function loadInspectionPayer(topicOwnerId: string, handle: DbHandle = db): Promise<InspectionPayer> {
	const [billingSubscription] = await handle
		.select({ inspectionPayer: billingSubscriptions.inspectionPayer })
		.from(billingSubscriptions)
		.where(eq(billingSubscriptions.userId, topicOwnerId))
	return billingSubscription?.inspectionPayer ?? "platform"
}

/**
 * Returns the payer and the billed user of a new Inspection. The person who starts an Inspection on the platform's
 * models is the billed user. The Topic's owner is the billed user of a scheduled Inspection and of every Inspection on
 * the owner's own key.
 */
export async function loadInspectionBilling(
	{ topicOwnerId, startedByUserId }: { topicOwnerId: string; startedByUserId: string | null },
	handle: DbHandle = db,
): Promise<{ inspectionPayer: InspectionPayer; billedUserId: string }> {
	const inspectionPayer = await loadInspectionPayer(topicOwnerId, handle)
	const isBilledToStarter = inspectionPayer === "platform" && startedByUserId !== null
	return { inspectionPayer, billedUserId: isBilledToStarter ? startedByUserId : topicOwnerId }
}

/**
 * Checks whether a person may start a full Inspection. On the Topic owner's own key only the owner may start one.
 */
export function canStartFullInspection({
	userId,
	topicOwnerId,
	inspectionPayer,
}: {
	userId: string | null
	topicOwnerId: string
	inspectionPayer: InspectionPayer
}): boolean {
	return userId === topicOwnerId || inspectionPayer === "platform"
}

type CustomerInspectionGrantOptions = {
	// the model that a running Inspection started with. it replaces the model that the billed user selected
	pinnedModelId?: string | null
	// the model that an alternate replaces, and whether the alternate must be Opus 5.5
	excludedAiModelId?: string
	requiresOpus55?: boolean
}

/**
 * Returns the model grant that a customer-paid Inspection runs on, or null if the connection can't run one.
 * Discovery, evaluation and the selection must agree on the same deployment.
 */
export async function customerInspectionGrant(
	billedUserId: string,
	handle: DbHandle = db,
	inspectionKind: InspectionKind = "performance",
	{ pinnedModelId, excludedAiModelId, requiresOpus55 = false }: CustomerInspectionGrantOptions = {},
): Promise<CustomerInspectionGrant | null> {
	// read the billed user's connection, which needs a credential and a model
	const [inspectionConnection] = await handle.select().from(connections).where(eq(connections.ownerId, billedUserId))
	const requestedModelId = pinnedModelId ?? inspectionConnection?.selectedModel
	if (
		!inspectionConnection?.credential ||
		!requestedModelId ||
		// a stale connection, or one checked more than a day ago
		inspectionConnection.stale ||
		!inspectionConnection.checkedAt ||
		Date.now() - inspectionConnection.checkedAt.getTime() >= DAY_MS
	) {
		return null
	}

	// the credential's provider must match the connection's
	const { credential: inspectionCredential, monthlyLimitCents, credentialVersion: version } = inspectionConnection
	if (inspectionCredential.provider !== inspectionConnection.provider) {
		return null
	}

	// load this kind's evidence for every model that the account's provider and context reach
	const credentialContext = providerContext(inspectionCredential)
	const evidenceRows = await handle
		.select()
		.from(models)
		.where(
			and(
				eq(models.inspectionKind, inspectionKind),
				eq(models.version, evaluationVersion),
				eq(models.provider, inspectionCredential.provider),
				eq(models.context, credentialContext),
			),
		)

	// try the requested model. Security without a requested Opus model tries the account's recommended Opus models
	// keep the models in the order of their ids, so that every read picks the same model
	const isRequestedModelAllowed = isCustomerInspectionModelAllowed(
		inspectionKind,
		inspectionCredential.provider,
		requestedModelId,
	)
	const candidateModelIds =
		isRequestedModelAllowed && !excludedAiModelId && !requiresOpus55
			? [requestedModelId]
			: evidenceRows
					// take only the recommended models that this kind of Inspection allows, without the excluded model
					.filter(
						(evidenceRow) =>
							evidenceRow.modelId !== excludedAiModelId &&
							(!requiresOpus55 || inspectionOpusVersion(evidenceRow.modelId) === "5-5") &&
							evidenceRow.recommended &&
							isCustomerInspectionModelAllowed(inspectionKind, inspectionCredential.provider, evidenceRow.modelId),
					)
					.map((evidenceRow) => evidenceRow.modelId)
					.sort()

	// return the grant of the first candidate model that can run an Inspection
	for (const candidateModelId of candidateModelIds) {
		const aiModel = inspectionConnection.inventory?.find((inventoryModel) => inventoryModel.id === candidateModelId)
		const modelEvidence = evidenceRows.find((evidenceRow) => evidenceRow.modelId === candidateModelId)

		// the model needs a place in the inventory, verified evidence, chargeable rates and support for Inspections
		if (
			aiModel &&
			modelEvidence?.verifiedAt &&
			modelEvidence.rates &&
			areModelRatesChargeable(modelEvidence.rates) &&
			supportsInspectionExecution(aiModel, modelEvidence, inspectionCredential.provider, credentialContext)
		) {
			return {
				ownerId: billedUserId,
				version,
				credential: inspectionCredential,
				modelId: candidateModelId,
				efforts: modelEvidence.efforts,
				rates: modelEvidence.rates,
				monthlyLimitCents,
			}
		}
	}
	return null
}

// returns true if every rate is a finite non-negative number and input and output have a price
function areModelRatesChargeable(modelRates: InspectionModelAttempt["rates"]): boolean {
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

/**
 * Returns the payer columns that a new Inspection saves, with the Topic owner's provider, model and credential version.
 * Throws an error if the owner's own key pays and no grant can run.
 */
export async function loadInspectionBillingPin(
	topicOwnerId: string,
	handle: DbHandle,
	inspectionKind: InspectionKind = "performance",
): Promise<
	Pick<typeof inspections.$inferInsert, "inspectionPayer" | "provider" | "providerModelId" | "credentialVersion">
> {
	// an Inspection that the platform pays for saves only its payer
	const inspectionPayer = await loadInspectionPayer(topicOwnerId, handle)
	if (inspectionPayer === "platform") {
		return { inspectionPayer }
	}

	// an Inspection that the customer pays for also saves the grant's provider, model and credential version
	const customerGrant = await customerInspectionGrant(topicOwnerId, handle, inspectionKind)
	if (!customerGrant) {
		throw new Error("Inspection provider unavailable")
	}
	return {
		inspectionPayer,
		provider: customerGrant.credential.provider,
		providerModelId: customerGrant.modelId,
		credentialVersion: customerGrant.version,
	}
}
