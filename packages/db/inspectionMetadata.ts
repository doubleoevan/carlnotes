import { and, eq, getTableColumns, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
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

// whether an Inspection has read evidence, asked without reading it
export const hasReadEvidence = sql<boolean>`${inspections.readEvidence} is not null`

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
 * Block new work independently of permission to read existing results.
 */
export function isInspectionBlocked(
	repository: Pick<typeof inspectionRepositories.$inferSelect, "pausedAt" | "accessChange">,
): boolean {
	return (
		!!repository.pausedAt ||
		(!!repository.accessChange && repository.accessChange !== "moved" && repository.accessChange !== "recovered")
	)
}

/**
 * Keep the public result readable during verification and after a deliberate disconnection.
 */
export function toClosedRepositoryFilter(): SQL {
	const repository = inspectionRepositories
	return sql`(${repository.pauseReason} = 'unavailable'
		or ${repository.accessChange} in ('lost', 'private', 'deleted', 'unavailable')
		or (${repository.githubGrantId} is not null and (${grants.id} is null or
			(${grants.revokedAt} is not null and (${repository.repositoryVisibility} <> 'public'
			or coalesce(${repository.accessChange}, '') not in ('checking', 'checkingArchive', 'removed'))))))`
}

type RestoredInspectionTopic = {
	previousTopic: Pick<typeof topics.$inferSelect, "name" | "visibility" | "ownerId" | "teamId">
	savedTopic: Pick<typeof topics.$inferSelect, "id" | "name" | "visibility">
}

/**
 * Replaces one installation's repository grants after GitHub verifies the signed-in user's repository access.
 */
export async function replaceGitHubRepositoryGrants(
	ownerId: string,
	installationId: number,
	repositories: readonly { id: number; full_name: string; private: boolean }[],
	githubUserId?: number,
): Promise<RestoredInspectionTopic[]> {
	// A repository can shift between pages during enumeration. Write each immutable ID once.
	const repositoriesById = new Map(repositories.map((repository) => [repository.id, repository]))
	const grantRows = Array.from(repositoriesById.values(), (repository) => ({
		ownerId,
		installationId,
		githubUserId,
		githubRepositoryId: repository.id,
		fullName: repository.full_name,
		isPrivate: repository.private,
	}))
	return db.transaction(async (transaction) => {
		// Serialize simultaneous returns for this owner, including the first connection with no existing grants.
		await transaction.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for("update")
		const priorGrants = await transaction
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(and(eq(grants.ownerId, ownerId), eq(grants.installationId, installationId), isNull(grants.revokedAt)))
			.returning({ id: grants.id, repositoryId: grants.githubRepositoryId })

		// Keep parameter counts bounded. Reuse the encrypted insert value and preserve each grant's existing ID.
		const batchSize = 500
		for (let batchStart = 0; batchStart < grantRows.length; batchStart += batchSize) {
			await transaction
				.insert(grants)
				.values(grantRows.slice(batchStart, batchStart + batchSize))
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

		// A refreshed selection can omit a repository even when no webhook was received.
		await queueRevokedRepositories(
			transaction,
			priorGrants
				.filter((priorGrant) => !repositoriesById.has(priorGrant.repositoryId))
				.map((priorGrant) => priorGrant.id),
		)
		return reconnectInspectionRepositories(transaction, ownerId, [...repositoriesById.keys()])
	})
}

/**
 * Returns the prior Topic visibility after confirming the repository is public.
 */
export function toRestoredTopicVisibility(
	repository: Pick<typeof inspectionRepositories.$inferSelect, "inspectionKind" | "visibilityBeforePause">,
): typeof topics.$inferSelect.visibility | null {
	const visibilityBeforePause = repository.visibilityBeforePause
	return visibilityBeforePause === "public" && repository.inspectionKind === "security"
		? "private"
		: visibilityBeforePause
}

/**
 * Reattach only this owner's verified repositories, including a public transfer with no remaining grant.
 */
export async function reconnectInspectionRepositories(
	database: DbHandle,
	ownerId: string,
	selectedRepositoryIds: number[],
): Promise<RestoredInspectionTopic[]> {
	if (!selectedRepositoryIds.length) {
		return []
	}

	// Lock each Topic with its repository before changing access.
	const matchingRepositories = await database
		.select({
			topicId: inspectionRepositories.topicId,
			grantId: grants.id,
			fullName: grants.fullName,
			isPrivate: grants.isPrivate,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			defaultBranch: authorizedRepositoryColumns.defaultBranch,
			modulePaths: authorizedRepositoryColumns.modulePaths,
			topicName: topics.name,
			teamId: topics.teamId,
			topicVisibility: topics.visibility,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
			inspectionKind: inspectionRepositories.inspectionKind,
			visibilityBeforePause: inspectionRepositories.visibilityBeforePause,
			pauseReason: inspectionRepositories.pauseReason,
			accessChange: inspectionRepositories.accessChange,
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
				eq(inspectionRepositories.legacyPublicInspection, false),
				or(
					isNotNull(inspectionRepositories.githubGrantId),
					inArray(inspectionRepositories.accessChange, ["moved", "recovered"]),
					eq(inspectionRepositories.pauseReason, "unavailable"),
				),
				inArray(grants.githubRepositoryId, selectedRepositoryIds),
				isNull(grants.revokedAt),
			),
		)
		.for("no key update", { of: [topics, inspectionRepositories] })

	// Reconnect each matching Inspection kind in the same transaction.
	const repositoriesToMakePrivate = matchingRepositories.filter(
		(repository) =>
			repository.isPrivate && repository.repositoryVisibility === "public" && repository.pauseReason !== "unavailable",
	)
	const blockedGrantIds = [...new Set(repositoriesToMakePrivate.map((repository) => repository.grantId))]
	if (blockedGrantIds.length) {
		// Do not reopen a public Topic while privacy cleanup is still pending.
		await database.update(grants).set({ revokedAt: new Date() }).where(inArray(grants.id, blockedGrantIds))
		await queueRevokedRepositories(database, blockedGrantIds, undefined, "private")
	}
	// Collect changes for cache and search refreshes after the transaction commits.
	const restoredTopics: RestoredInspectionTopic[] = []
	for (const repository of matchingRepositories) {
		if (blockedGrantIds.includes(repository.grantId) || !canReconnectRepository(repository)) {
			continue
		}
		await reconnectRepository(repository)
	}
	return restoredTopics

	function canReconnectRepository(repository: (typeof matchingRepositories)[number]): boolean {
		// Keep private code out of shared Topics.
		if (
			repository.isPrivate &&
			repository.repositoryVisibility === "public" &&
			repository.topicVisibility !== "private"
		) {
			return false
		}
		// Skip unchanged selections so they keep their existing schedule.
		return (
			!!repository.accessChange ||
			repository.pauseReason === "unavailable" ||
			repository.fullName !== `${repository.githubOwner}/${repository.githubName}`
		)
	}

	async function reconnectRepository(repository: (typeof matchingRepositories)[number]): Promise<void> {
		// Preserve pauses for size or archiving.
		const isRepositoryUnavailable = repository.pauseReason === "unavailable"

		// Keep private repository details encrypted even if GitHub now lists the repository as public.
		const { githubOwner, githubName } = parseVerifiedRepositoryName(repository.fullName)
		const repositoryVisibility = repository.isPrivate ? "private" : repository.repositoryVisibility
		const shouldSkipMissedStarts = isRepositoryUnavailable || !!repository.accessChange
		// Clear any delivery window that belongs to the old installation.
		const reconnectedAt = new Date()
		await database
			.update(inspectionRepositories)
			.set({
				githubGrantId: repository.grantId,
				repositoryVisibility,
				accessChange: null,
				...protectedRepository(
					{ githubOwner, githubName, defaultBranch: repository.defaultBranch },
					repositoryVisibility,
				),
				...protectedModules(repository.modulePaths, repositoryVisibility),
				...(isRepositoryUnavailable ? { pauseReason: null, pausedAt: null, visibilityBeforePause: null } : {}),
				...(shouldSkipMissedStarts
					? {
							firstPushAt: null,
							latestPushAt: null,
							scheduleResumedAt: reconnectedAt,
							nextInspectionCheckAt: reconnectedAt,
							commitCheckedAt: null,
						}
					: {}),
			})
			.where(eq(inspectionRepositories.topicId, repository.topicId))

		// Keep older Topics private if the pause saved no sharing setting.
		const restoredTopicVisibility =
			isRepositoryUnavailable && repositoryVisibility === "public" ? toRestoredTopicVisibility(repository) : null
		if (restoredTopicVisibility && restoredTopicVisibility !== repository.topicVisibility) {
			await database
				.update(topics)
				.set({ visibility: restoredTopicVisibility })
				.where(eq(topics.id, repository.topicId))
			// Keep both visibility settings for the cache refresh after commit.
			restoredTopics.push({
				previousTopic: {
					name: repository.topicName,
					visibility: repository.topicVisibility,
					ownerId,
					teamId: repository.teamId,
				},
				savedTopic: { id: repository.topicId, name: repository.topicName, visibility: restoredTopicVisibility },
			})
		}
	}
}

function parseVerifiedRepositoryName(fullName: string): { githubOwner: string; githubName: string } {
	const [githubOwner, githubName] = fullName.split("/")
	if (!githubOwner || !githubName) {
		throw new Error("Invalid verified repository name")
	}
	return { githubOwner, githubName }
}

// Persist work with the revocation. A sweep can finish it after a timeout or a worker restart.
export async function queueRevokedRepositories(
	database: DbHandle,
	grantIds: string[],
	deliveryId?: string,
	accessChange: "private" | "deleted" | "checking" | "checkingArchive" = "checking",
): Promise<void> {
	// skip empty grant lists
	if (!grantIds.length) {
		return
	}
	// Block private content immediately. Check public access only for repositories stored as public.
	const isPrivacyLossConfirmed = accessChange === "private" || accessChange === "deleted"
	const affectedTopics = await database
		.update(inspectionRepositories)
		.set({
			githubGrantId: grants.id,
			accessChange: isPrivacyLossConfirmed
				? accessChange
				: sql`case when ${inspectionRepositories.repositoryVisibility} = 'public'
				then ${accessChange}::text else 'lost' end`,
		})
		.from(grants)
		.where(
			and(
				inArray(grants.id, grantIds),
				eq(grants.ownerId, inspectionRepositories.ownerId),
				eq(grants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
				or(
					eq(inspectionRepositories.githubGrantId, grants.id),
					isPrivacyLossConfirmed ? inArray(inspectionRepositories.accessChange, ["moved", "recovered"]) : undefined,
				),
			),
		)
		.returning({ id: inspectionRepositories.topicId })
	if (!affectedTopics.length) {
		return
	}
	// collect affected topics
	const cleanupTopicIds = affectedTopics.map((topic) => topic.id)
	if (deliveryId) {
		// update the recorded delivery
		await database.update(githubAppDeliveries).set({ cleanupTopicIds }).where(eq(githubAppDeliveries.id, deliveryId))
	} else {
		await database.insert(githubAppDeliveries).values({ id: crypto.randomUUID(), cleanupTopicIds })
	}
}
