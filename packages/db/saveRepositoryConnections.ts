import { toChunks } from "@carlnotes/contracts/arrays"
import { eq, inArray, sql } from "drizzle-orm"
import type { DbHandle } from "./index"
import { inspectionRepositories as repositories } from "./schema/inspectionRepositories"
import { topics } from "./schema/topics"

type RepositoryConnection = Pick<
	typeof repositories.$inferSelect,
	| "topicId"
	| "githubOwner"
	| "githubName"
	| "defaultBranch"
	| "privateRepository"
	| "modulePaths"
	| "privateModulePaths"
	| "repositoryVisibility"
> & { grantId: string; wasUnavailable: boolean; resetSchedule: boolean }
type RestoredTopic = Pick<typeof topics.$inferSelect, "id" | "visibility">

function connectionValues(row: RepositoryConnection) {
	// Bind private identifiers through the encrypted column types even when public fields are placeholders.
	const privateRepository = sql.param(row.privateRepository, repositories.privateRepository)
	const privateModulePaths = sql.param(row.privateModulePaths, repositories.privateModulePaths)
	const modulePaths = sql.param(row.modulePaths, repositories.modulePaths)
	return sql`(${row.topicId}::text,${row.grantId}::text,${row.repositoryVisibility}::text,
		${row.githubOwner}::text,${row.githubName}::text,${row.defaultBranch}::text,
		${privateRepository}::jsonb,${modulePaths}::text[],${privateModulePaths}::jsonb,${row.wasUnavailable}::boolean,${row.resetSchedule}::boolean)`
}

/** Write the changes for verified, locked repositories before restoring any Topic visibility. */
export async function saveRepositoryConnections(
	database: DbHandle,
	connections: RepositoryConnection[],
	restoredTopics: RestoredTopic[],
) {
	const reconnectedAt = new Date().toISOString()
	for (const batch of toChunks(connections, 500)) {
		// Preserve archive and size pauses and reset delivery windows only after access changes.
		const rows = sql.join(batch.map(connectionValues), sql`,`)
		await database
			.update(repositories)
			.set({
				githubGrantId: sql`verified.grant_id`,
				repositoryVisibility: sql`verified.visibility`,
				accessChange: null,
				githubOwner: sql`verified.owner`,
				githubName: sql`verified.name`,
				defaultBranch: sql`verified.branch`,
				privateRepository: sql`verified.private_name`,
				modulePaths: sql`verified.modules`,
				privateModulePaths: sql`verified.private_paths`,
				pauseReason: sql`case when not verified.unavailable then ${repositories.pauseReason} end`,
				pausedAt: sql`case when not verified.unavailable then ${repositories.pausedAt} end`,
				visibilityBeforePause: sql`case when not verified.unavailable then ${repositories.visibilityBeforePause} end`,
				firstPushAt: sql`case when not verified.resume then ${repositories.firstPushAt} end`,
				latestPushAt: sql`case when not verified.resume then ${repositories.latestPushAt} end`,
				commitCheckedAt: sql`case when not verified.resume then ${repositories.commitCheckedAt} end`,
				scheduleResumedAt: sql`case when verified.resume then ${reconnectedAt}::timestamptz else ${repositories.scheduleResumedAt} end`,
				nextInspectionCheckAt: sql`case when verified.resume then ${reconnectedAt}::timestamptz else ${repositories.nextInspectionCheckAt} end`,
			})
			.from(
				sql`(values ${rows}) as verified(topic_id,grant_id,visibility,owner,name,branch,private_name,modules,private_paths,unavailable,resume)`,
			)
			.where(eq(repositories.topicId, sql`verified.topic_id`))
	}

	// Group writes independently of the original refresh order.
	for (const [visibility, changed] of Map.groupBy(restoredTopics, (topic) => topic.visibility)) {
		for (const batch of toChunks(changed, 500)) {
			await database
				.update(topics)
				.set({ visibility })
				.where(
					inArray(
						topics.id,
						batch.map((topic) => topic.id),
					),
				)
		}
	}
}
