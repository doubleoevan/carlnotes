// a multi-Topic send shares one transaction, retry identity, and accepted-send charge
import { PERSONAL_SOURCES_SEND_TOPIC_LIMIT, type PersonalSourcesSendResult } from "@carlnotes/contracts/personalSources"
import { type DbTransaction, db } from "./index"
import { type ReceivePersonalSourceEntryOptions, receivePersonalSourceDeliveries } from "./personalSourcesReceive"

// a refused destination rolls back every entry and the one daily charge
class PersonalSourcesSendRefused extends Error {
	constructor(readonly outcome: Exclude<PersonalSourcesSendResult, { status: "accepted" }>) {
		super("Personal sources send refused")
	}
}

/**
 * Stores one send or email in every selected Topic atomically and consumes one allowance for its origin.
 */
export async function receivePersonalSourcesSend(
	{
		topicIds,
		origin = "send",
		...delivery
	}: Omit<ReceivePersonalSourceEntryOptions, "topicId" | "origin" | "existingSourceId"> & {
		topicIds: string[]
		origin?: "send" | "email"
	},
	transaction?: DbTransaction,
): Promise<PersonalSourcesSendResult> {
	// sort the complete destination set for stable retry digests and Topic lock ordering
	const sortedTopicIds = [...new Set(topicIds)].sort()
	if (
		!sortedTopicIds.length ||
		(origin === "send" && sortedTopicIds.length > PERSONAL_SOURCES_SEND_TOPIC_LIMIT) ||
		sortedTopicIds.length !== topicIds.length
	) {
		// reject an empty or invalid selection
		return { status: "not_found" }
	}
	try {
		// a nested savepoint rolls back every destination while the enclosing email transaction can record a refusal
		return await (transaction ?? db).transaction(async (transaction) => {
			// Roll back earlier pages if a later destination refuses the delivery.
			const outcome = await receivePersonalSourceDeliveries(transaction, { ...delivery, origin }, sortedTopicIds)
			if (outcome.status !== "accepted") {
				throw new PersonalSourcesSendRefused(outcome)
			}
			return outcome
		})
	} catch (error) {
		// return the expected delivery outcome
		if (error instanceof PersonalSourcesSendRefused) {
			return error.outcome
		}
		throw error
	}
}
