// selected conversations persist atomically with durable batch and content retry identities
import { PERSONAL_SOURCES_IMPORT_LABELS, type PersonalSourcesImportResult } from "@carlnotes/contracts/personalSources"
import { normalizePersonalSourcesConversation } from "@carlnotes/contracts/personalSourcesImportText"
import {
	type PersonalSourcesImportPayload,
	personalSourcesImportPayload,
} from "@carlnotes/contracts/personalSourcesPayloads"
import { toAuthSecretSignature } from "@carlnotes/server/hmac"
import { personalSourcesReceivingFailure } from "@carlnotes/server/personalSourcesSettings"
import { encryptPrivateText } from "@carlnotes/server/privateText"
import { and, eq, inArray, sql } from "drizzle-orm"
import { type DbTransaction, db } from "./index"
import { decidePersonalSourcesCapability } from "./personalSourcesAuthority"
import { decryptPersonalSourceEntry, invalidatePersonalSourcesContext } from "./personalSourcesLifecycle"
import { toPersonalSourcesLinkFingerprint } from "./personalSourcesLinkQueue"
import { lockPersonalSourcesSender, lockPersonalSourcesTopic } from "./personalSourcesLocks"
import {
	type ReceivePersonalSourceEntryOptions,
	resolvePersonalSource,
	toPersonalSourcesPayloadDigest,
} from "./personalSourcesReceive"
import {
	personalSourceEntries,
	personalSourcesDeliveries,
	personalSourcesLinks,
	topicPersonalSourceContexts,
} from "./schema/personalSources"

/**
 * Accepts an explicit bounded selection without using daily allowance or requiring a connected AI Agent.
 */
export async function importPersonalSourcesConversations({
	userId,
	topicId,
	payload,
}: {
	userId: string
	topicId: string
	payload: PersonalSourcesImportPayload
}): Promise<PersonalSourcesImportResult> {
	// repeat normalization on the server and discard caller-supplied link provenance
	const validatedPayload = personalSourcesImportPayload.parse(payload)
	const normalizedPayload = personalSourcesImportPayload.parse({
		...validatedPayload,
		conversations: validatedPayload.conversations.map(normalizePersonalSourcesConversation),
	})
	const receivingFailure = personalSourcesReceivingFailure()
	if (receivingFailure) {
		return { status: "unavailable", reason: receivingFailure }
	}

	// All refusals precede the first write. A database failure rolls back the complete selection.
	return db.transaction((transaction) =>
		importLockedConversations({ transaction, userId, topicId, payload: normalizedPayload }),
	)
}

// the account lock makes batch retry checks and concrete Source creation consistent across replicas
async function importLockedConversations({
	transaction,
	userId,
	topicId,
	payload,
}: {
	transaction: DbTransaction
	userId: string
	topicId: string
	payload: PersonalSourcesImportPayload
}): Promise<PersonalSourcesImportResult> {
	// require a locked sender before accepting the batch
	if (!(await lockPersonalSourcesSender(transaction, userId))) {
		return { status: "not_found" }
	}
	const batchIdentity = {
		userId,
		topicId,
		senderIdentity: `import-batch:${payload.provider}`,
		requestId: digestImport([topicId, payload.requestId]),
		payloadDigest: digestImport(payload.conversations),
	}
	const [priorBatch] = await transaction
		.select()
		.from(personalSourcesDeliveries)
		.where(
			and(
				eq(personalSourcesDeliveries.userId, userId),
				eq(personalSourcesDeliveries.senderIdentity, batchIdentity.senderIdentity),
				eq(personalSourcesDeliveries.requestId, batchIdentity.requestId),
			),
		)
	if (priorBatch && priorBatch.payloadDigest !== batchIdentity.payloadDigest) {
		return { status: "conflict", reason: "retry_mismatch" }
	}

	// The sender and destination are locked for the entire selection.
	const topic = await lockPersonalSourcesTopic(transaction, topicId)
	if (
		!topic ||
		!(await decidePersonalSourcesCapability({ userId, capability: "personalSources:import", topic, transaction }))
	) {
		return { status: "not_found" }
	}
	// index the provider's conversations by request id
	const senderIdentity = `import:${payload.provider}`
	const entries = new Map<string, ReceivePersonalSourceEntryOptions>()
	for (const conversation of payload.conversations) {
		// Coalesce identical conversations before checking earlier imports.
		const requestId = digestImport([topicId, payload.provider, conversation])
		entries.set(requestId, {
			userId,
			topicId,
			senderIdentity,
			origin: "import",
			requestId,
			config: { delivery: "import", provider: payload.provider },
			authorizeSender: async () => true,
			payload: { ...conversation, sender: PERSONAL_SOURCES_IMPORT_LABELS[payload.provider], senderKind: "import" },
			omittedLinkCount: conversation.omittedLinkCount,
		})
	}
	// Validate every delivery before writing any of them.
	const selection = await checkImportRetries(transaction, userId, topicId, senderIdentity, entries)
	if ("status" in selection) {
		return selection
	}
	const { entryIds, pending } = selection
	await insertImportEntries(transaction, userId, topicId, senderIdentity, pending)
	// the permanent retry record survives entry deletion and contains no transcript or raw fingerprint input
	const firstEntryId = [...entryIds][0]
	if (firstEntryId) {
		// record the batch against its first entry
		await transaction
			.insert(personalSourcesDeliveries)
			.values({ ...batchIdentity, entryId: firstEntryId, queuedLinkCount: 0 })
			.onConflictDoNothing()
	}
	return { status: "accepted", entryIds: [...entryIds] }
}

// fingerprints never reveal low-entropy transcript or conversation ids through an unkeyed hash
function digestImport(content: unknown): string {
	return toAuthSecretSignature({ value: JSON.stringify(content), purpose: "personal sources import", encoding: "hex" })
}

type PendingImportEntry = { entry: ReceivePersonalSourceEntryOptions; entryId: string; payloadDigest: string }
async function checkImportRetries(
	transaction: DbTransaction,
	userId: string,
	topicId: string,
	senderIdentity: string,
	entries: Map<string, ReceivePersonalSourceEntryOptions>,
): Promise<PersonalSourcesImportResult | { entryIds: Set<string>; pending: PendingImportEntry[] }> {
	// A deleted or unreadable prior entry still prevents replay. Check all conflicts before writing.
	const priorRows = await transaction
		.select({ delivery: personalSourcesDeliveries, encryptedPayload: personalSourceEntries.encryptedPayload })
		.from(personalSourcesDeliveries)
		.leftJoin(personalSourceEntries, eq(personalSourceEntries.id, personalSourcesDeliveries.entryId))
		.where(
			and(
				eq(personalSourcesDeliveries.userId, userId),
				eq(personalSourcesDeliveries.senderIdentity, senderIdentity),
				inArray(personalSourcesDeliveries.requestId, [...entries.keys()]),
			),
		)
	const priorByRequest = new Map(priorRows.map((row) => [row.delivery.requestId, row]))
	const entryIds = new Set<string>()
	const pending = []
	for (const entry of entries.values()) {
		// Preserve selection order for both new deliveries and retries.
		const prior = priorByRequest.get(entry.requestId)
		const payloadDigest = toPersonalSourcesPayloadDigest(entry)
		// check the previous delivery for a conflicting request
		if (prior) {
			if (prior.delivery.topicId !== topicId || prior.delivery.payloadDigest !== payloadDigest) {
				return { status: "conflict", reason: "retry_mismatch" }
			}
			// verify that the stored payload is available
			if (!prior.encryptedPayload || !decryptPersonalSourceEntry(prior.encryptedPayload)) {
				return { status: "conflict", reason: "removed" }
			}
			// reuse the earlier entry id
			entryIds.add(prior.delivery.entryId)
		} else {
			// assign an id to a new entry
			const entryId = crypto.randomUUID()
			entryIds.add(entryId)
			pending.push({ entry, entryId, payloadDigest })
		}
	}

	return { entryIds, pending }
}

async function insertImportEntries(
	transaction: DbTransaction,
	userId: string,
	topicId: string,
	senderIdentity: string,
	pending: PendingImportEntry[],
): Promise<void> {
	if (pending[0]) {
		// Each import uses one source and advances the context revision once.
		const source = await resolvePersonalSource(transaction, pending[0].entry)
		if (!source) {
			throw new Error("Could not resolve the import source")
		}
		// ensure a context exists for the sender
		await transaction
			.insert(topicPersonalSourceContexts)
			.values({ topicId, userId, publicOutputsVersion: 1 })
			.onConflictDoNothing()
		// insert the pending entries
		await transaction.insert(personalSourceEntries).values(
			pending.map(({ entry, entryId }) => ({
				id: entryId,
				sourceId: source.id,
				topicId,
				userId,
				origin: entry.origin,
				encryptedPayload: encryptPrivateText(JSON.stringify(entry.payload)),
				omittedLinkCount: entry.omittedLinkCount ?? 0,
				receivedAt: sql`clock_timestamp()`,
			})),
		)
		// Keep large lists of link fingerprints under the database parameter limit.
		const links = pending.flatMap(({ entry, entryId }) =>
			entry.payload.links.map((url, position) => ({
				entryId,
				position,
				fingerprint: toPersonalSourcesLinkFingerprint(url),
			})),
		)
		// write links in batches
		for (let offset = 0; offset < links.length; offset += 1000) {
			await transaction
				.insert(personalSourcesLinks)
				.values(links.slice(offset, offset + 1000))
				.onConflictDoNothing()
		}
		// invalidate the context and record deliveries
		await invalidatePersonalSourcesContext(transaction, { topicId, userId })
		await transaction.insert(personalSourcesDeliveries).values(
			pending.map(({ entry, entryId, payloadDigest }) => ({
				userId,
				topicId,
				senderIdentity,
				requestId: entry.requestId,
				payloadDigest,
				entryId,
				queuedLinkCount: 0,
			})),
		)
	}
}
