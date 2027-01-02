import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionTokenCounts, ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import type { InspectionProvider, ProviderCredential } from "@carlnotes/contracts/inspectionProviders"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { and, eq, isNull } from "drizzle-orm"
import { db } from "./index"
import { customerInspectionGrant, loadInspectionPayer } from "./inspectionBillingPin"
import { customerCommittedCents, lockInspectionProvider } from "./inspectionExecution"
import { inspectionChatAttempts } from "./schema/inspectionChat"
import { topics } from "./schema/topics"

// a missing tested selection keeps the turn on the customer route
export type CustomerChat = {
	logicalCallId: string
	topicId: string
	ownerId: string
	inspectionKind: InspectionKind
	// a missing selection prevents a dispatch on this turn
	testedSelection: {
		provider: InspectionProvider
		providerModelId: string
		credentialVersion: number
		rates: ModelTokenPrices
	} | null
}
export type CustomerChatRole = (typeof inspectionChatAttempts.$inferSelect)["role"]

/**
 * Pins the owner's tested selection for the lifetime of a turn or room post.
 */
export async function loadCustomerChat(
	inspectionTopic: Pick<typeof topics.$inferSelect, "id" | "ownerId" | "topicKind" | "inspectionKind"> | null,
): Promise<CustomerChat | undefined> {
	if (!isInspectionTopic(inspectionTopic) || (await loadInspectionPayer(inspectionTopic.ownerId)) === "platform") {
		return undefined
	}

	// an unreadable credential follows the same failed-turn path as a missing grant
	const customerInspectionGrantResult = await customerInspectionGrant(
		inspectionTopic.ownerId,
		db,
		inspectionTopic.inspectionKind,
	).catch(() => null)
	return {
		logicalCallId: crypto.randomUUID(),
		topicId: inspectionTopic.id,
		ownerId: inspectionTopic.ownerId,
		inspectionKind: inspectionTopic.inspectionKind,
		testedSelection: customerInspectionGrantResult
			? {
					provider: customerInspectionGrantResult.credential.provider,
					providerModelId: customerInspectionGrantResult.modelId,
					credentialVersion: customerInspectionGrantResult.version,
					rates: customerInspectionGrantResult.rates,
				}
			: null,
	}
}

/**
 * Rechecks the Topic and grant and holds this attempt's maximum before any provider request.
 */
export async function reserveInspectionChatAttempt(
	customerChat: CustomerChat,
	chatRole: CustomerChatRole,
	pendingCents: number,
): Promise<{ id: string; credential: ProviderCredential }> {
	const { ownerId, topicId, inspectionKind, logicalCallId, testedSelection } = customerChat
	if (!testedSelection || !Number.isSafeInteger(pendingCents) || pendingCents <= 0) {
		throw new Error("Inspection chat unavailable")
	}

	// share the lock order used by Inspections and credential changes
	return db.transaction(async (transaction) => {
		await lockInspectionProvider(transaction, ownerId)
		const [inspectionTopic] = await transaction
			.select({ id: topics.id })
			.from(topics)
			.where(and(eq(topics.id, topicId), eq(topics.ownerId, ownerId), eq(topics.inspectionKind, inspectionKind)))
		// a change of ownership invalidates the turn
		if (!inspectionTopic || (await loadInspectionPayer(ownerId, transaction)) !== "customer") {
			throw new Error("Inspection payer changed")
		}

		// a rotated credential belongs to a later turn
		const customerInspectionGrantResult = await customerInspectionGrant(ownerId, transaction, inspectionKind)
		if (
			!customerInspectionGrantResult ||
			customerInspectionGrantResult.version !== testedSelection.credentialVersion ||
			customerInspectionGrantResult.modelId !== testedSelection.providerModelId ||
			customerInspectionGrantResult.credential.provider !== testedSelection.provider ||
			// a price change also invalidates the upper bound calculated by the model client
			JSON.stringify(customerInspectionGrantResult.rates) !== JSON.stringify(testedSelection.rates)
		) {
			throw new Error("Inspection provider unavailable")
		}
		// both chat and Inspections draw on this allowance
		if (
			(await customerCommittedCents(transaction, ownerId)) + pendingCents >
			customerInspectionGrantResult.monthlyLimitCents
		) {
			throw new Error("Inspection model limit reached")
		}

		// an attempt exists even if the provider refuses the request
		const attemptId = crypto.randomUUID()
		await transaction.insert(inspectionChatAttempts).values({
			id: attemptId,
			ownerId,
			topicId,
			logicalCallId,
			inspectionKind,
			role: chatRole,
			pendingCents,
			...testedSelection,
		})
		return { id: attemptId, credential: customerInspectionGrantResult.credential }
	})
}

type InspectionChatSettlement = {
	id: string
	ownerId: string
	receipt: string | null
	tokens: InspectionTokenCounts | null
	costDollars: number | null
	status: "succeeded" | "failed" | "pending"
}

/**
 * Settles once, leaving an uncertain charge open for a late receipt.
 */
export async function settleInspectionChatAttempt({
	id: attemptId,
	ownerId,
	receipt: receiptHash,
	tokens,
	costDollars,
	status,
}: InspectionChatSettlement): Promise<void> {
	await db.transaction(async (transaction) => {
		// the same receipt can arrive on a different request after a lost response
		await lockInspectionProvider(transaction, ownerId)
		const [unsettledAttempt] = await transaction
			.select({ provider: inspectionChatAttempts.provider })
			.from(inspectionChatAttempts)
			.where(
				and(
					eq(inspectionChatAttempts.id, attemptId),
					eq(inspectionChatAttempts.ownerId, ownerId),
					isNull(inspectionChatAttempts.costDollars),
				),
			)
		if (!unsettledAttempt) {
			return
		}

		// only a measured charge can claim a receipt
		const [matchingReceiptAttempt] =
			receiptHash && costDollars !== null
				? await transaction
						.select({ id: inspectionChatAttempts.id })
						.from(inspectionChatAttempts)
						.where(
							and(
								eq(inspectionChatAttempts.ownerId, ownerId),
								eq(inspectionChatAttempts.provider, unsettledAttempt.provider),
								eq(inspectionChatAttempts.receipt, receiptHash),
							),
						)
				: []
		const attemptSettlement = matchingReceiptAttempt
			? { status: "duplicate" as const, receipt: null, tokens: null, costDollars: "0", pendingCents: 0 }
			: {
					status,
					tokens,
					...(costDollars === null ? {} : { receipt: receiptHash, costDollars: String(costDollars), pendingCents: 0 }),
				}
		await transaction
			.update(inspectionChatAttempts)
			.set({ ...attemptSettlement, finishedAt: new Date() })
			.where(
				and(
					eq(inspectionChatAttempts.id, attemptId),
					eq(inspectionChatAttempts.ownerId, ownerId),
					isNull(inspectionChatAttempts.costDollars),
				),
			)
	})
}
