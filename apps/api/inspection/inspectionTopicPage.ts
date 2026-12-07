// what an inspection Topic's page reads beside every Topic's: its inspection kind, its repository line, what the
// signed-in user may do with its Fix Prompts, its Inspection Findings, and its Inspections, an editor's counts, the
// month's cost for whoever sees the owner's details, its Audit log, and its Binder's count of field notes with
// whether the user may rate them
import type { TopicRepositoryLine } from "@carlnotes/contracts/inspections"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections, topicRepositories } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { count, desc, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { startOfUtcMonth } from "../topic/quotas"
import { loadInspectionFieldNoteCount } from "./inspectionFieldNotesPage"
import { loadInspectionLog } from "./inspectionLog"
import { toInspectionCostSince } from "./inspectionMonthCost"

// the inspection fields of a Topic's page
type InspectionTopicPageFields = Pick<
	TopicResponse,
	| "inspectionKind"
	| "topicRepository"
	// what the viewer may do, and the counts
	| "canReadFixPrompts"
	| "canUpdateInspectionFindings"
	| "canStartInspection"
	| "inspectionCounts"
> &
	Partial<
		Pick<
			TopicResponse,
			"monthCostDollars" | "inspectionLog" | "inspectionLogCount" | "topicMemoryCount" | "canRateTopicMemories"
		>
	>

// what a signed-in user may do with an inspection Topic's Fix Prompts and Inspection Findings
type InspectionPermissions = Pick<TopicResponse, "canReadFixPrompts" | "canUpdateInspectionFindings">

/**
 * Loads the inspection fields of a Topic's page as the user may see them. A Topic that runs Scans has none. A visitor's
 * read holds no permission, so the visitors' shared copy says nothing about who may act. The Journal's count is the
 * Binder's active field notes, which the Topic's raters rate as they rate topic memories.
 */
export async function loadInspectionTopicPageFields(
	userId: string | null,
	topic: typeof topics.$inferSelect,
): Promise<InspectionTopicPageFields> {
	if (topic.inspectionKind === null) {
		return { inspectionKind: null, topicRepository: null }
	}

	// the repository line, and what a signed-in user may do. the checks share the request's one read of the role
	const [topicRepository, canEdit, canViewOwnerDetails, inspectionPermissions, canStartInspection] = await Promise.all([
		loadTopicRepositoryLine(topic.id),
		isAllowed(userId, "topic:edit", topic),
		isAllowed(userId, "topic:viewOwnerDetails", topic),
		loadInspectionPermissions(userId, topic),
		userId ? isAllowed(userId, "inspection:start", topic) : undefined,
	])

	// the pause reason, the failure reason, and the delete dialog's counts are an editor's alone. an inspection Topic runs
	// no Scans, so its month's cost, which only whoever sees the owner's details reads, is its Inspections'
	const [inspectionCounts, monthCostDollars, inspectionLogFields, topicMemoryCount, canRateTopicMemories] =
		await Promise.all([
			canEdit ? loadInspectionCounts(topic.id) : undefined,
			canViewOwnerDetails ? loadInspectionMonthCost(topic.id) : null,
			loadInspectionLog({ userId, topic, canEdit }),
			loadInspectionFieldNoteCount(topic.id, userId),
			isAllowed(userId, "topicMemory:rate", topic),
		])
	return {
		monthCostDollars,
		...inspectionLogFields,
		topicMemoryCount,
		canRateTopicMemories,
		inspectionKind: topic.inspectionKind,
		topicRepository: topicRepository && {
			...topicRepository,
			pauseReason: canEdit ? topicRepository.pauseReason : null,
			failureReason: canEdit ? topicRepository.failureReason : null,
		},
		...inspectionPermissions,
		...(canStartInspection === undefined ? {} : { canStartInspection }),
		...(inspectionCounts ? { inspectionCounts } : {}),
	}
}

// a Topic's Inspection cost this month
async function loadInspectionMonthCost(topicId: string): Promise<number> {
	const [costRow] = await db
		.select({ dollars: toInspectionCostSince(topics.id, startOfUtcMonth(new Date())).mapWith(Number) })
		.from(topics)
		.where(eq(topics.id, topicId))
	return costRow?.dollars ?? 0
}

// how many Inspection Findings and Inspections a Topic has
async function loadInspectionCounts(topicId: string): Promise<NonNullable<TopicResponse["inspectionCounts"]>> {
	const [[findingCountRow], [inspectionCountRow]] = await Promise.all([
		db.select({ count: count() }).from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId)),
		db.select({ count: count() }).from(inspections).where(eq(inspections.topicId, topicId)),
	])
	return { inspectionFindingCount: findingCountRow?.count ?? 0, inspectionCount: inspectionCountRow?.count ?? 0 }
}

/**
 * Loads whether a signed-in user may read an inspection Topic's Fix Prompts and update its Inspection Findings. A
 * visitor's read holds neither.
 */
export async function loadInspectionPermissions(
	userId: string | null,
	topic: typeof topics.$inferSelect,
): Promise<InspectionPermissions> {
	if (!userId) {
		return {}
	}

	// the two checks share the request's one read of the role
	const [canReadFixPrompts, canUpdateInspectionFindings] = await Promise.all([
		isAllowed(userId, "fixPrompt:read", topic),
		isAllowed(userId, "inspectionFinding:update", topic),
	])
	return { canReadFixPrompts, canUpdateInspectionFindings }
}

// an inspection Topic's repository line with the workspaces each Inspection reads and every reason, or null if the Topic
// has no Topic Repository
async function loadTopicRepositoryLine(topicId: string): Promise<TopicRepositoryLine | null> {
	// the Topic Repository, and the Topic's last Inspection
	const [[topicRepository], [lastInspection]] = await Promise.all([
		db
			.select({
				githubOwner: topicRepositories.githubOwner,
				githubName: topicRepositories.githubName,
				modulePaths: topicRepositories.modulePaths,
				moduleCount: topicRepositories.moduleCount,
				scheduledWeekOfMonth: topicRepositories.scheduledWeekOfMonth,
				pauseReason: topicRepositories.pauseReason,
			})
			.from(topicRepositories)
			.where(eq(topicRepositories.topicId, topicId)),
		db
			.select({
				commitSha: inspections.commitSha,
				commitSubject: inspections.commitSubject,
				status: inspections.status,
				failureReason: inspections.failureReason,
			})
			.from(inspections)
			.where(eq(inspections.topicId, topicId))
			.orderBy(desc(inspections.startedAt))
			.limit(1),
	])
	if (!topicRepository) {
		return null
	}

	// a failure reason belongs to a failed Inspection alone
	return {
		...topicRepository,
		commitSha: lastInspection?.commitSha ?? null,
		commitSubject: lastInspection?.commitSubject ?? null,
		inspectionStatus: lastInspection?.status ?? null,
		failureReason: lastInspection?.status === "failed" ? lastInspection.failureReason : null,
	}
}
