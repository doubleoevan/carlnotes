import { and, eq, getTableColumns, inArray, isNull, type SQL, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import {
	githubAppDeliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
	inspections,
} from "./schema/inspections"
import { topics } from "./schema/topics"
import { users } from "./schema/users"

// every Inspection column but the read evidence, which holds megabytes, and the row type of those columns
const { readEvidence: _readEvidence, ...inspectionColumnsWithoutReadEvidence } = getTableColumns(inspections)

export { inspectionColumnsWithoutReadEvidence }
export type InspectionWithoutReadEvidence = Omit<typeof inspections.$inferSelect, "readEvidence">

type RepositoryName = { githubOwner: string; githubName: string; defaultBranch: string }
/**
 * Keeps the names for an installed private repository in one encrypted field.
 */
export function protectedRepository(
	name: RepositoryName,
	visibility: string,
): RepositoryName & { privateRepository: RepositoryName | null } {
	if (visibility === "public") {
		return { ...name, privateRepository: null }
	}
	return { githubOwner: "selected", githubName: "repository", defaultBranch: "default", privateRepository: name }
}

export function protectedModules(
	modulePaths: string[] | null,
	visibility: string,
): { modulePaths: string[] | null; privateModulePaths: string[] | null } {
	return visibility === "public"
		? { modulePaths, privateModulePaths: null }
		: { modulePaths: null, privateModulePaths: modulePaths }
}

// Public projections keep neutral names. Use these projections only after checking access.
function nameColumn(field: keyof RepositoryName): SQL<string> {
	return sql<string>`case when ${inspectionRepositories.privateRepository} is null then to_jsonb(${inspectionRepositories[field]}) else jsonb_build_object('encrypted',${inspectionRepositories.privateRepository}) end`.mapWith(
		(value: string | { encrypted: string }) =>
			typeof value === "string"
				? value
				: (inspectionRepositories.privateRepository.mapFromDriverValue(value.encrypted) as RepositoryName)[field],
	)
}
function pathColumn(table: typeof inspectionRepositories | typeof inspections): SQL<string[] | null> {
	return sql<string[] | null>`coalesce(${table.privateModulePaths},to_jsonb(${table.modulePaths}))`.mapWith(
		(value: string[] | string | null) =>
			typeof value === "string" ? (table.privateModulePaths.mapFromDriverValue(value) as string[]) : value,
	)
}

// every repository column but the read baseline, which holds megabytes, and whether the repository has one
const { readBaseline: _readBaseline, ...inspectionRepositoryColumnsWithoutReadBaseline } =
	getTableColumns(inspectionRepositories)
export const authorizedRepositoryColumns = {
	...inspectionRepositoryColumnsWithoutReadBaseline,
	hasReadBaseline: sql<boolean>`${inspectionRepositories.readBaseline} is not null`,
	githubOwner: nameColumn("githubOwner"),
	githubName: nameColumn("githubName"),
	defaultBranch: nameColumn("defaultBranch"),
	modulePaths: pathColumn(inspectionRepositories),
}
export const pinnedModulePaths = pathColumn(inspections)

/**
 * Replaces one installation's repository grants after GitHub verifies the signed-in user's repository access.
 */
export async function replaceGitHubRepositoryGrants(
	ownerId: string,
	installationId: number,
	repositories: readonly { id: number; full_name: string; private: boolean }[],
	githubUserId?: number,
): Promise<void> {
	// A repository can shift between pages during enumeration. Write each immutable ID once.
	const selected = new Map(repositories.map((repository) => [repository.id, repository]))
	const rows = Array.from(selected.values(), (repository) => ({
		ownerId,
		installationId,
		githubUserId,
		githubRepositoryId: repository.id,
		fullName: repository.full_name,
		isPrivate: repository.private,
	}))
	await db.transaction(async (tx) => {
		// Serialize simultaneous returns for this owner, including the first connection with no existing grants.
		await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for("update")
		const priorGrants = await tx
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(and(eq(grants.ownerId, ownerId), eq(grants.installationId, installationId), isNull(grants.revokedAt)))
			.returning({ id: grants.id, repositoryId: grants.githubRepositoryId })

		// Keep parameter counts bounded. Reuse the encrypted insert value and preserve each grant's existing ID.
		const batchSize = 500
		for (let start = 0; start < rows.length; start += batchSize) {
			await tx
				.insert(grants)
				.values(rows.slice(start, start + batchSize))
				.onConflictDoUpdate({
					target: [grants.ownerId, grants.githubRepositoryId],
					set: {
						installationId,
						fullName: sql`excluded.full_name`,
						githubUserId: githubUserId ?? null,
						generation: sql`${grants.generation}+1`,
						isPrivate: sql`excluded.is_private`,
						revokedAt: null,
					},
				})
		}

		// Check again still verifies the live repository before resuming a paused Topic.
		// A refreshed selection can omit a repository even when no webhook was received.
		await queueRevokedRepositories(
			tx,
			priorGrants.filter((row) => !selected.has(row.repositoryId)).map((row) => row.id),
		)
		const privateIds = rows.filter((row) => row.isPrivate).map((row) => row.githubRepositoryId)
		await reconnectPrivateRepositories(tx, ownerId, privateIds)
	})
}

/**
 * Recovers a repository URL that went private through an explicit connection. Never converts a live or shared Topic.
 */
export async function reconnectPrivateRepositories(
	handle: DbHandle,
	ownerId: string,
	selected: number[],
): Promise<void> {
	if (!selected.length) {
		return
	}
	// GitHub has already verified the installation for this owner. Use immutable IDs, never display names.
	const paused = await handle
		.select({
			topicId: inspectionRepositories.topicId,
			grantId: grants.id,
			githubOwner: inspectionRepositories.githubOwner,
			githubName: inspectionRepositories.githubName,
			defaultBranch: inspectionRepositories.defaultBranch,
			modulePaths: inspectionRepositories.modulePaths,
		})
		.from(inspectionRepositories)
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.innerJoin(
			grants,
			and(
				eq(grants.ownerId, inspectionRepositories.ownerId),
				eq(grants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
			),
		)
		.where(
			and(
				eq(inspectionRepositories.ownerId, ownerId),
				eq(topics.ownerId, ownerId),
				eq(topics.visibility, "private"),
				eq(inspectionRepositories.pauseReason, "unavailable"),
				eq(inspectionRepositories.repositoryVisibility, "public"),
				inArray(grants.githubRepositoryId, selected),
				eq(grants.isPrivate, true),
				isNull(grants.revokedAt),
			),
		)
		.for("no key update", { of: [topics, inspectionRepositories] })
	for (const { topicId, grantId, githubOwner, githubName, defaultBranch, modulePaths } of paused) {
		await handle
			.update(inspectionRepositories)
			.set({
				githubGrantId: grantId,
				repositoryVisibility: "private",
				...protectedRepository({ githubOwner, githubName, defaultBranch }, "private"),
				...protectedModules(modulePaths, "private"),
				firstPushAt: null,
				latestPushAt: null,
				nextInspectionCheckAt: new Date(),
			})
			.where(eq(inspectionRepositories.topicId, topicId))
	}
}

// Persist work with the revocation. A sweep can finish it after a timeout or a worker restart.
export async function queueRevokedRepositories(
	handle: DbHandle,
	grantIds: string[],
	deliveryId?: string,
): Promise<void> {
	// skip empty grant lists
	if (!grantIds.length) {
		return
	}
	// find repositories belonging to these grants
	const rows = await handle
		.select({ id: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(inArray(inspectionRepositories.githubGrantId, grantIds))
	if (!rows.length) {
		return
	}
	// collect affected topics
	const cleanupTopicIds = rows.map((row) => row.id)
	if (deliveryId) {
		// update the recorded delivery
		await handle.update(githubAppDeliveries).set({ cleanupTopicIds }).where(eq(githubAppDeliveries.id, deliveryId))
	} else {
		await handle.insert(githubAppDeliveries).values({ id: crypto.randomUUID(), cleanupTopicIds })
	}
}
