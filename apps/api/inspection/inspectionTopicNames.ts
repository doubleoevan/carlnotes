import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { toInspectionTopicName } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { toTopicRoleFilter } from "@carlnotes/db/contentFilters"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm"

type InspectionTopicIdentity = Pick<
	typeof topics.$inferSelect,
	"id" | "name" | "visibility" | "topicKind" | "inspectionKind"
>
// Older private inspections used both forms as automatic titles. Never replace an owner's custom title.
function hasDefaultInspectionName(topic: InspectionTopicIdentity): boolean {
	return (
		// require a nonpublic inspection topic
		topic.visibility !== "public" &&
		isInspectionTopic(topic) &&
		// recognize the supported default names
		((topic.inspectionKind === "quality" && topic.name === "Quality inspection") ||
			(topic.inspectionKind === "performance" && topic.name === "Private performance inspection") ||
			topic.name === `${INSPECTION_KIND_NAMES[topic.inspectionKind]} inspection`)
	)
}

/** Keep the neutral storage value when the editor posts the generated title unchanged. */
export async function toStoredInspectionTopicName(
	topic: InspectionTopicIdentity,
	submittedName: string,
): Promise<string> {
	const names = await loadPrivateInspectionNames([topic])
	return submittedName === names.get(topic.id) ? topic.name : submittedName
}

// Check the current owner and repository grant before decoding private metadata.
function privateInspectionRepositories() {
	return db
		.select({
			id: inspectionRepositories.topicId,
			githubName: authorizedRepositoryColumns.githubName,
			kind: inspectionRepositories.inspectionKind,
			name: topics.name,
		})
		.from(inspectionRepositories)
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.innerJoin(
			githubRepositoryGrants,
			and(
				eq(githubRepositoryGrants.id, inspectionRepositories.githubGrantId),
				eq(githubRepositoryGrants.ownerId, inspectionRepositories.ownerId),
				eq(githubRepositoryGrants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
				isNull(githubRepositoryGrants.revokedAt),
			),
		)
}

/** Restrict names in the weekly cost table to private inspections the admin owns or shares through a team. */
export async function loadAdminPrivateInspectionNames(
	adminId: string,
	topicIds: string[],
): Promise<Map<string, string>> {
	if (!topicIds.length) {
		return new Map()
	}
	const rows = await privateInspectionRepositories().where(
		and(
			inArray(inspectionRepositories.topicId, topicIds),
			ne(inspectionRepositories.repositoryVisibility, "public"),
			sql`${inspectionRepositories.pauseReason} is distinct from 'unavailable'`,
			ne(topics.visibility, "public"),
			toTopicRoleFilter(adminId),
		),
	)
	return new Map(
		rows.map((row) => [
			row.id,
			hasDefaultInspectionName({
				id: row.id,
				visibility: "private",
				name: row.name,
				topicKind: "inspection",
				inspectionKind: row.kind,
			})
				? toInspectionTopicName(row, row.kind)
				: row.name,
		]),
	)
}

/** Resolve a generic private title only on an authorized read, after checking the repository grant. */
export async function loadPrivateInspectionNames(
	inspectionTopics: InspectionTopicIdentity[],
): Promise<Map<string, string>> {
	const ids = inspectionTopics.filter(hasDefaultInspectionName).map((topic) => topic.id)
	if (!ids.length) {
		return new Map()
	}
	const rows = await privateInspectionRepositories().where(
		and(inArray(inspectionRepositories.topicId, ids), ne(inspectionRepositories.repositoryVisibility, "public")),
	)
	return new Map(rows.map((row) => [row.id, toInspectionTopicName(row, row.kind)]))
}
