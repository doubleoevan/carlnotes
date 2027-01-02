// personal topic eligibility and the lasting boundary around private received context
import { PLANS } from "@carlnotes/contracts/plans"
import { isFixedTopicSetting } from "@carlnotes/contracts/topicKinds"
import { and, eq, inArray, notInArray, or, type SQL } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadUserAccess } from "./quotas"
import { topicPersonalSourceContexts } from "./schema/personalSources"
import { topics } from "./schema/topics"
import { toTopicAccessFilter, toTopicEditRole } from "./topicPermissions"

// cleanup stays available when paid receiving capabilities are lost
export type PersonalSourcesCapability =
	| "personalSources:read"
	| "personalSources:send"
	| "personalSources:import"
	| "personalSources:delete"
	// group email and credential permissions
	| "personalSources:email"
	| "personalSources:apiKey"
	| "personalSources:credentials"
// describe the topic fields used for access checks
type PersonalTopic = Pick<typeof topics.$inferSelect, "id" | "ownerId" | "visibility" | "teamId" | "topicKind">

/**
 * Decides personal sources authority before any general administrative override.
 */
export async function decidePersonalSourcesCapability({
	userId,
	capability,
	topic,
	transaction = db,
}: {
	userId: string | null
	capability: PersonalSourcesCapability
	topic?: PersonalTopic
	transaction?: DbHandle
}): Promise<boolean> {
	// require a signed-in user
	if (!userId) {
		return false
	}
	// allow credential management
	if (capability === "personalSources:credentials") {
		return true
	}
	// check history access for reads and deletions
	if (topic && (capability === "personalSources:read" || capability === "personalSources:delete")) {
		return canAccessPersonalSourcesHistory({ userId, capability, topic, transaction })
	}
	// verify the topic unless managing an api key
	if (
		capability !== "personalSources:apiKey" &&
		(!topic || !(await isPersonalSourcesTopic({ userId, topic, transaction })))
	) {
		return false
	}
	// reserve additional checks for email and api keys
	if (capability !== "personalSources:email" && capability !== "personalSources:apiKey") {
		return true
	}

	return canUsePersonalSourcesPlan(userId, capability, transaction)
}

/** Check paid receiving once for every destination under the sender lock. */
export async function canUsePersonalSourcesPlan(
	userId: string,
	capability: "personalSources:email" | "personalSources:apiKey",
	transaction: DbHandle,
) {
	// Preserve administrator access regardless of plan.
	const userAccess = await loadUserAccess(userId, transaction)
	return (
		userAccess.isAdmin ||
		(capability === "personalSources:apiKey"
			? PLANS[userAccess.plan].canUseAiAgentApiKeys
			: PLANS[userAccess.plan].canEmailCarl)
	)
}

// retain sender cleanup and history access after edit authority ends
async function canAccessPersonalSourcesHistory({
	userId,
	capability,
	topic,
	transaction,
}: {
	userId: string
	capability: "personalSources:read" | "personalSources:delete"
	topic: PersonalTopic
	transaction: DbHandle
}): Promise<boolean> {
	// accept an eligible personal topic
	if (await isPersonalSourcesTopic({ userId, topic, transaction })) {
		return true
	}
	// look up existing context for historical access
	const [personalSourcesContext] = await transaction
		.select({ topicId: topicPersonalSourceContexts.topicId })
		.from(topicPersonalSourceContexts)
		.innerJoin(topics, eq(topics.id, topicPersonalSourceContexts.topicId))
		.where(
			and(
				eq(topicPersonalSourceContexts.topicId, topic.id),
				eq(topicPersonalSourceContexts.userId, userId),
				capability === "personalSources:read"
					? or(eq(topics.visibility, "public"), toTopicAccessFilter(userId))
					: undefined,
			),
		)
		.limit(1)
	return personalSourcesContext !== undefined
}

/**
 * Checks the same edit authority for every Topic visibility.
 */
export async function isPersonalSourcesTopic({
	userId,
	topic,
	transaction = db,
}: {
	userId: string
	topic: PersonalTopic
	transaction?: DbHandle
}): Promise<boolean> {
	// A Topic whose Sources are set by code can't receive personal sources, even if the owner can edit the Topic.
	if (isFixedTopicSetting(topic, "sources")) {
		return false
	}
	const access = await loadUserAccess(userId, transaction)
	return access.isAdmin || (await toTopicEditRole(userId, topic, transaction)) !== null
}

/**
 * Identifies Topics whose legacy generated text still needs private conversion.
 */
export async function hasUnconvertedPersonalSources(
	topicId: string | string[],
	transaction: DbHandle = db,
): Promise<boolean> {
	const [personalSourcesContext] = await transaction
		.select({ topicId: topicPersonalSourceContexts.topicId })
		.from(topicPersonalSourceContexts)
		.where(
			and(
				Array.isArray(topicId)
					? inArray(topicPersonalSourceContexts.topicId, topicId)
					: eq(topicPersonalSourceContexts.topicId, topicId),
				eq(topicPersonalSourceContexts.publicOutputsVersion, 0),
			),
		)
		.limit(1)
	return personalSourcesContext !== undefined
}

/**
 * Returns the ids of the Topics with Personal sources left to convert among the given ones, in one read.
 */
export async function loadUnconvertedPersonalSourcesTopicIds(topicIds: string[]): Promise<Set<string>> {
	// an empty selection needs no database query
	if (topicIds.length === 0) {
		return new Set()
	}

	// the Topics whose generated text predates the private conversion
	const contextRows = await db
		.selectDistinct({ topicId: topicPersonalSourceContexts.topicId })
		.from(topicPersonalSourceContexts)
		.where(
			and(
				inArray(topicPersonalSourceContexts.topicId, topicIds),
				eq(topicPersonalSourceContexts.publicOutputsVersion, 0),
			),
		)
	return new Set(contextRows.map((contextRow) => contextRow.topicId))
}

/**
 * Returns the filter that keeps Topics with no legacy generated text that still needs private conversion.
 */
export function toConvertedPersonalSourcesFilter(): SQL {
	const unconvertedTopicIds = db
		.select({ topicId: topicPersonalSourceContexts.topicId })
		.from(topicPersonalSourceContexts)
		.where(eq(topicPersonalSourceContexts.publicOutputsVersion, 0))
	return notInArray(topics.id, unconvertedTopicIds)
}
