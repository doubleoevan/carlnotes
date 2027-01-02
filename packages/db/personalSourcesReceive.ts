// Authorize and confirm one sender's deliveries under the same lock.
import type {
	AiAgentSourceConfig,
	PersonalSourceEntryPayload,
	PersonalSourcesSendResult,
} from "@carlnotes/contracts/personalSources"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { appUrl } from "@carlnotes/server/appUrl"
import { toAuthSecretSignature } from "@carlnotes/server/hmac"
import { and, inArray } from "drizzle-orm"
import { type DbTransaction, db } from "./index"
import { canUsePersonalSourcesPlan } from "./personalSourcesAuthority"
import { decryptPersonalSourceEntry } from "./personalSourcesLifecycle"
import { lockPersonalSourcesSender, lockPersonalSourcesTopics } from "./personalSourcesLocks"
import { readPersonalSourcesAllowance } from "./personalSourcesQuota"
import {
	chargePersonalSourcesConfirmation,
	loadPriorDeliveries,
	loadWaitingLinkCounts,
	resolvePersonalSources,
	writePersonalSourceEntries,
} from "./personalSourceWrites"
import type { personalSourcesDeliveries } from "./schema/personalSources"
import { topics } from "./schema/topics"
import { toPersonalSourcesTopicFilter } from "./topicPermissions"

const DESTINATIONS_PER_WRITE = 200
type Confirmation = Extract<PersonalSourcesSendResult, { status: "accepted" }>
type Refusal = Exclude<PersonalSourcesSendResult, Confirmation>
type Delivery = Omit<ReceivePersonalSourceEntryOptions, "topicId">

// authenticated adapters supply the delivery identity
export type ReceivePersonalSourceEntryOptions = {
	// who sent the delivery, to which Topic, and how it arrived
	userId: string
	topicId: string
	senderIdentity: string
	requestId: string
	origin: "send" | "email" | "import"
	// the entry and the source it files under
	config: AiAgentSourceConfig | Record<string, never>
	payload: PersonalSourceEntryPayload
	omittedLinkCount?: number
	existingSourceId?: string
	// the adapter's check, under the sender's lock, that the sender is still connected
	authorizeSender: (transaction: DbTransaction) => Promise<boolean>
}

/**
 * Accepts one encrypted delivery with its quota and retry record in the same transaction.
 */
export async function receivePersonalSourceEntry(
	options: ReceivePersonalSourceEntryOptions,
	transaction?: DbTransaction,
): Promise<PersonalSourcesSendResult> {
	// Preserve the original single-entry retry identity and response.
	const receive = (tx: DbTransaction) => receivePersonalSourceDeliveries(tx, options, [options.topicId], false)
	return transaction ? receive(transaction) : db.transaction(receive)
}

/** Share the sender lock, connection check, clock and charge across a sorted selection. */
export async function receivePersonalSourceDeliveries(
	transaction: DbTransaction,
	delivery: Delivery,
	topicIds: string[],
	isBatch = true,
): Promise<PersonalSourcesSendResult> {
	if (
		!(await lockPersonalSourcesSender(transaction, delivery.userId)) ||
		!(await delivery.authorizeSender(transaction))
	) {
		return { status: "disconnected" }
	}
	// Check the common daily budget and email entitlement under the sender lock.
	const allowance = await readPersonalSourcesAllowance({ userId: delivery.userId, transaction })
	const canReceive =
		delivery.origin !== "email" ||
		(await canUsePersonalSourcesPlan(delivery.userId, "personalSources:email", transaction))
	const confirmations: Confirmation[] = []

	// Bound mail fan-out while preserving refusal order and the savepoint around the whole send.
	for (let start = 0; start < topicIds.length; start += DESTINATIONS_PER_WRITE) {
		const pageTopicIds = topicIds.slice(start, start + DESTINATIONS_PER_WRITE)
		const result = await receivePage({
			transaction,
			delivery,
			topicIds: pageTopicIds,
			// Bind retries to the whole selection even for later pages.
			batchTopicIds: isBatch ? topicIds : undefined,
			isFirstPage: start === 0,
			canReceive,
			allowance,
		})
		// Propagate refusals to the savepoint around the entire delivery.
		if (!Array.isArray(result)) {
			return result
		}
		confirmations.push(...result)
	}

	// Keep the original response shape for callers delivering one entry directly.
	const first = confirmations[0]
	if (!first) {
		throw new Error("An accepted send requires a confirmation")
	}
	// Include all destinations only on the multi-Topic endpoint.
	if (!isBatch) {
		return first
	}
	return {
		...first,
		confirmations: confirmations.map(({ topic, entryId, queuedLinkCount }) => ({ topic, entryId, queuedLinkCount })),
	}
}

type DeliveryPage = {
	transaction: DbTransaction
	delivery: Delivery
	topicIds: string[]
	batchTopicIds?: string[]
	isFirstPage: boolean
	canReceive: boolean
	allowance: Awaited<ReturnType<typeof readPersonalSourcesAllowance>>
}

async function receivePage({
	transaction,
	delivery,
	topicIds,
	batchTopicIds,
	isFirstPage,
	canReceive,
	allowance,
}: DeliveryPage): Promise<Refusal | Confirmation[]> {
	const { userId, senderIdentity, requestId, origin } = delivery
	const locked = await lockPersonalSourcesTopics(transaction, topicIds)
	// Keep the original request ID on the first destination only.
	const requests = topicIds.map((topicId, index) => ({
		topicId,
		// Derive a stable identity for every subsequent destination.
		requestId:
			isFirstPage && index === 0
				? requestId
				: toAuthSecretSignature({
						value: JSON.stringify([requestId, topicId]),
						purpose: "personal sources send batch",
						encoding: "hex",
					}),
	}))

	// Check prior acceptance before refusing a new request over quota.
	const priorByRequest = await loadPriorDeliveries(
		transaction,
		userId,
		senderIdentity,
		requests.map((request) => request.requestId),
	)

	// Accept a retry even when the account has filled its last slot.
	const shouldCharge = isFirstPage && origin !== "import" && !priorByRequest.has(requestId)
	if (shouldCharge && !allowance.isAvailable) {
		return { status: "quota", resetAt: allowance.resetAt }
	}
	if (!canReceive) {
		return { status: "not_found" }
	}

	// Check current edit rights for both new and replayed destinations before decryption.
	const permitted = await transaction
		.select({ id: topics.id })
		.from(topics)
		.where(and(inArray(topics.id, topicIds), toPersonalSourcesTopicFilter(userId)))
	const allowedIds = new Set(permitted.map((row) => row.id))
	// Resolve duplicate and missing destinations in request order.
	const prepared = prepareDeliveries({ delivery, batchTopicIds, requests, locked, allowedIds, priorByRequest })
	if ("status" in prepared) {
		return prepared
	}
	const { pending, confirmations } = prepared

	// Preserve the stored counts of retries and fill only the new destinations.
	if (!pending.length) {
		return confirmations
	}
	const counts = await writePersonalSourceEntries(transaction, delivery, pending, allowance.now)
	if (!counts) {
		return { status: "not_found" }
	}
	// Charge only the first new destination across the entire request.
	if (shouldCharge) {
		await chargePersonalSourcesConfirmation(transaction, delivery, allowance.day)
	}
	for (const confirmation of confirmations) {
		confirmation.queuedLinkCount = counts.get(confirmation.topic.id) ?? confirmation.queuedLinkCount
	}
	return confirmations
}

type DeliveryRequest = { topicId: string; requestId: string }
type PriorDelivery = { delivery: typeof personalSourcesDeliveries.$inferSelect; encryptedPayload: string | null }

function prepareDeliveries({
	delivery,
	batchTopicIds,
	requests,
	locked,
	allowedIds,
	priorByRequest,
}: {
	delivery: Delivery
	batchTopicIds?: string[]
	requests: DeliveryRequest[]
	locked: Map<string, typeof topics.$inferSelect>
	allowedIds: Set<string>
	priorByRequest: Map<string, PriorDelivery>
}):
	| Refusal
	| { pending: (DeliveryRequest & { entryId: string; payloadDigest: string })[]; confirmations: Confirmation[] } {
	const pending = []
	const confirmations: Confirmation[] = []

	// Resolve refusals in the original sorted order, even when a later Topic is missing.
	for (const request of requests) {
		const topic = locked.get(request.topicId)
		if (!topic || !allowedIds.has(topic.id)) {
			return { status: "not_found" }
		}
		const payloadDigest = toPersonalSourcesPayloadDigest({ ...delivery, ...request }, batchTopicIds)
		const prior = priorByRequest.get(request.requestId)

		// Assign new IDs before writing so that return order cannot change receipt identities.
		if (!prior) {
			const entryId = crypto.randomUUID()
			pending.push({ ...request, payloadDigest, entryId })
			confirmations.push(
				toPersonalSourcesConfirmation({ topic, entryId, title: delivery.payload.title, queuedLinkCount: 0 }),
			)
			continue
		}

		// A changed retry or a removed entry must never recreate content.
		if (prior.delivery.payloadDigest !== payloadDigest || prior.delivery.topicId !== topic.id) {
			return { status: "conflict", reason: "retry_mismatch" }
		}
		// Recover the original title only from an entry the sender still retains.
		const payload = prior.encryptedPayload ? decryptPersonalSourceEntry(prior.encryptedPayload) : null
		if (!payload) {
			return { status: "conflict", reason: "removed" }
		}
		confirmations.push(toPersonalSourcesConfirmation({ ...prior.delivery, topic, title: payload.title }))
	}

	return { pending, confirmations }
}

/** Resolve the single provider Source for an import. */
export async function resolvePersonalSource(transaction: DbTransaction, options: ReceivePersonalSourceEntryOptions) {
	const id = (await resolvePersonalSources(transaction, options, [options.topicId])).get(options.topicId)
	return id ? { id } : undefined
}

// bind a retry digest to the complete accepted content and destination
export function toPersonalSourcesPayloadDigest(
	options: ReceivePersonalSourceEntryOptions,
	batchTopicIds?: string[],
): string {
	return toAuthSecretSignature({
		value: JSON.stringify([
			options.topicId,
			options.origin,
			options.payload.title,
			options.payload.text,
			options.payload.sender,
			options.payload.senderKind,
			options.payload.links,
			options.payload.chatUrl,
			...(batchTopicIds ? [batchTopicIds] : []),
		]),
		purpose: "personal sources retries",
		encoding: "hex",
	})
}

/** Count waiting links on a single destination. */
export async function countWaitingPersonalSourcesLinks(
	transaction: DbTransaction,
	{ topicId, userId }: { topicId: string; userId: string },
) {
	return (await loadWaitingLinkCounts(transaction, userId, [topicId])).get(topicId) ?? 0
}

// cards and text share a confirmation without private transcript or chat-reference fields
function toPersonalSourcesConfirmation({
	topic,
	entryId,
	title,
	queuedLinkCount,
}: {
	topic: typeof topics.$inferSelect
	entryId: string
	title: string
	queuedLinkCount: number
}): Confirmation {
	return {
		status: "accepted",
		topic: { id: topic.id, name: topic.name, url: `${appUrl()}${toTopicPath(topic)}` },
		entryId,
		title,
		queuedLinkCount,
	}
}
