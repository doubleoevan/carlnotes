import { and, eq, inArray, isNotNull, isNull, ne, notExists, or, type SQL } from "drizzle-orm"
import { db } from "./index"
import { toConvertedPersonalSourcesFilter } from "./personalSourcesAuthority"
import { loadUserAccess } from "./quotas"
import { githubRepositoryGrants, inspectionRepositories } from "./schema/inspections"
import { topics } from "./schema/topics"
import { toTopicAccessFilter } from "./topicPermissions"

type GatedTopic = Pick<typeof topics.$inferSelect, "id" | "visibility">

export async function isInspectionAccessRevoked(topic: GatedTopic): Promise<boolean> {
	const [unavailable] = await revokedInspectionQuery(topic)
	return !!unavailable
}

// Both the single read and the batched read reject missing or revoked grants.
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
					and(isNotNull(repository.githubGrantId), or(isNull(grant.id), isNotNull(grant.revokedAt))),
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

// Keep the current grant and private-source rules in the same query as the returned content.
export function toReadableTopicFilter(userId: string | null, isAdmin = false): SQL | undefined {
	const access = userId
		? or(eq(topics.visibility, "public"), toTopicAccessFilter(userId))
		: eq(topics.visibility, "public")
	return or(
		and(isNotNull(topics.inspectionKind), access, toInspectionRepositoryGrantFilter()),
		and(
			isNull(topics.inspectionKind),
			isAdmin ? undefined : access,
			or(
				ne(topics.visibility, "private"),
				userId ? eq(topics.ownerId, userId) : undefined,
				toConvertedPersonalSourcesFilter(),
			),
		),
	)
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
