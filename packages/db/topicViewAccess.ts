import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { and, eq, inArray, isNull, ne, not, notExists, or, type SQL } from "drizzle-orm"
import { db } from "./index"
import { toClosedRepositoryFilter } from "./inspectionMetadata"
import { toConvertedPersonalSourcesFilter } from "./personalSourcesAuthority"
import { loadUserAccess } from "./quotas"
import { githubRepositoryGrants, inspectionRepositories } from "./schema/inspections"
import { topics } from "./schema/topics"
import { inspectionTopicFilter, scanTopicFilter } from "./topicKindFilters"
import { toTopicAccessFilter } from "./topicPermissions"

type GatedTopic = Pick<typeof topics.$inferSelect, "id" | "visibility">

export async function isInspectionAccessRevoked(topic: GatedTopic): Promise<boolean> {
	const [unavailable] = await revokedInspectionQuery(topic)
	return !!unavailable
}

// Apply the same repository rules to direct reads, lists and scores.
// biome-ignore lint/nursery/useExplicitReturnType: the caller composes this Drizzle subquery with notExists.
function revokedInspectionQuery(topic?: GatedTopic) {
	const grant = githubRepositoryGrants
	const repository = inspectionRepositories
	return db
		.select({ topicId: repository.topicId })
		.from(repository)
		.leftJoin(
			grant,
			and(
				eq(grant.id, repository.githubGrantId),
				eq(grant.ownerId, repository.ownerId),
				eq(grant.githubRepositoryId, repository.githubRepositoryId),
			),
		)
		.where(
			and(
				eq(repository.topicId, topic?.id ?? topics.id),
				or(
					toClosedRepositoryFilter(),
					and(
						ne(repository.repositoryVisibility, "public"),
						or(
							isNull(repository.githubGrantId),
							!topic
								? eq(topics.visibility, "public")
								: topic.visibility === "public"
									? eq(repository.topicId, topic?.id ?? topics.id)
									: undefined,
						),
					),
				),
			),
		)
}

/** Checks the repository grant independently of who may open the Topic. */
export function toInspectionRepositoryGrantFilter(): SQL {
	return notExists(revokedInspectionQuery())
}

/**
 * Include recovery links only in the owner's own list, never in ordinary content queries.
 */
export function toTopicListingFilter(userId: string, isAdmin = false): SQL | undefined {
	return or(toReadableTopicFilter(userId, isAdmin), and(eq(topics.ownerId, userId), inspectionTopicFilter))
}

/**
 * Returns the Topic IDs whose owner cards must omit private content.
 */
export async function loadClosedInspectionTopicIds(
	topicRows: Pick<typeof topics.$inferSelect, "id" | "topicKind">[],
): Promise<Set<string>> {
	// Check only the Inspections on this page.
	const inspectionTopicIds = topicRows.filter(isInspectionTopic).map((topicRow) => topicRow.id)
	if (!inspectionTopicIds.length) {
		return new Set()
	}
	// Find all closed Topics in one query.
	const closedTopics = await db
		.select({ id: topics.id })
		.from(topics)
		.where(and(inArray(topics.id, inspectionTopicIds), not(toInspectionRepositoryGrantFilter())))
	return new Set(closedTopics.map((topicRow) => topicRow.id))
}

// Keep the current grant and private-source rules in the same query as the returned content.
export function toReadableTopicFilter(userId: string | null, isAdmin = false): SQL | undefined {
	const access = userId
		? or(eq(topics.visibility, "public"), toTopicAccessFilter(userId))
		: eq(topics.visibility, "public")
	return or(
		and(inspectionTopicFilter, access, toInspectionRepositoryGrantFilter()),
		and(
			scanTopicFilter,
			isAdmin ? undefined : access,
			or(
				ne(topics.visibility, "private"),
				userId ? eq(topics.ownerId, userId) : undefined,
				toConvertedPersonalSourcesFilter(),
			),
		),
	)
}

/**
 * Returns the ids of the topics the user may view among the given ones, in one read. It applies the rule of the
 * topic:view capability.
 */
export async function loadViewableTopicIds(userId: string, topicIds: string[]): Promise<Set<string>> {
	// an empty selection needs no database query
	if (topicIds.length === 0) {
		return new Set()
	}

	// read the user's access and filter the requested topics
	const { isAdmin } = await loadUserAccess(userId)
	const viewableTopicRows = await db
		.select({ id: topics.id })
		.from(topics)
		.where(and(inArray(topics.id, topicIds), toReadableTopicFilter(userId, isAdmin)))
	return new Set(viewableTopicRows.map((viewableTopicRow) => viewableTopicRow.id))
}

// Resolve the same non-public view gate in bulk for image references.
export async function loadViewableNonPublicTopicIds(userId: string, topicIds: string[]): Promise<Set<string>> {
	if (!topicIds.length) {
		return new Set<string>()
	}
	// read the user’s access and filter the requested topics
	const access = await loadUserAccess(userId)
	const visible = await db
		.select({ id: topics.id })
		.from(topics)
		.where(
			and(inArray(topics.id, topicIds), ne(topics.visibility, "public"), toReadableTopicFilter(userId, access.isAdmin)),
		)
	return new Set(visible.map((row) => row.id))
}
