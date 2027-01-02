// what an inspection Topic's page reads beside every Topic's: its inspection kind, its repository line, what the
// signed-in user may do with its Fix Prompts, its Inspection Findings, and its Inspections, an editor's counts, the
// month's cost for whoever sees the owner's details, its Inspection log, and its Binder's count of field notes with
// whether the user may rate them

import { isAdminRole } from "@carlnotes/contracts/enums"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import {
	canScheduleWeeklyInspections,
	canStartInspectionsOnPush,
	inspectionOwnerFrequency,
} from "@carlnotes/contracts/plans"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { reportCardWithoutMergedFindings } from "@carlnotes/db/inspectionReports"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { toShownReadReasons } from "@carlnotes/pipeline/inspections/missedInspectionChecks"
import { count, desc, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { startOfUtcMonth } from "../topic/quotas"
import { loadInspectionFieldNoteCount } from "./inspectionFieldNotesPage"
import { loadInspectionLog } from "./inspectionLog"

// the inspection fields of a Topic's page
type InspectionTopicPageFields = Pick<
	TopicResponse,
	| "inspectionKind"
	| "inspectionRepository"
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
	if (!isInspectionTopic(topic)) {
		return { inspectionKind: null, inspectionRepository: null }
	}

	// the repository line, and what a signed-in user may do. the checks share the request's one read of the role
	const [inspectionRepository, canEdit, canViewOwnerDetails, inspectionPermissions, canStartInspection] =
		await Promise.all([
			loadInspectionRepositoryLine(topic.id),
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
		inspectionRepository: inspectionRepository && {
			...inspectionRepository,
			accessChange: toOwnerRepositoryAccessChange(topic.ownerId, userId, inspectionRepository),
			canScheduleWeekly: canEdit ? inspectionRepository.canScheduleWeekly : undefined,
			canStartOnPush: canEdit ? inspectionRepository.canStartOnPush : undefined,
			isPrivateRepository: canEdit ? inspectionRepository.isPrivateRepository : undefined,
			isVisibilityLocked: canEdit ? inspectionRepository.isVisibilityLocked : undefined,
			isProviderPaused: userId === topic.ownerId ? inspectionRepository.isProviderPaused : undefined,
			pauseReason: canEdit ? inspectionRepository.pauseReason : null,
			failureReason: canEdit ? inspectionRepository.failureReason : null,
		},
		...inspectionPermissions,
		...(canStartInspection === undefined
			? {}
			: { canStartInspection: canStartInspection && inspectionRepository?.accessChange !== "removed" }),
		...(inspectionCounts ? { inspectionCounts } : {}),
	}
}

// a Topic's Inspection cost this month
async function loadInspectionMonthCost(topicId: string): Promise<number> {
	const [costRow] = await db
		.select({ dollars: toTopicCostSince(topics.id, startOfUtcMonth(new Date())).mapWith(Number) })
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
// has no Inspection Repository
async function loadInspectionRepositoryLine(topicId: string): Promise<InspectionRepositoryLineData | null> {
	// the Inspection Repository, and the Topic's last Inspection
	const [[inspectionRepository], [lastInspection]] = await Promise.all([
		db
			.select({
				githubOwner: authorizedRepositoryColumns.githubOwner,
				githubName: authorizedRepositoryColumns.githubName,
				modulePaths: authorizedRepositoryColumns.modulePaths,
				moduleCount: inspectionRepositories.moduleCount,
				scheduledWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
				pauseReason: inspectionRepositories.pauseReason,
				plan: users.plan,
				ownerRole: users.role,
				kind: inspectionRepositories.inspectionKind,
				grant: inspectionRepositories.githubGrantId,
				repositoryVisibility: inspectionRepositories.repositoryVisibility,
				legacyPublicInspection: inspectionRepositories.legacyPublicInspection,
				scheduledFrequency: inspectionRepositories.scheduledFrequency,
				accessChange: inspectionRepositories.accessChange,
			})
			.from(inspectionRepositories)
			.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
			.where(eq(inspectionRepositories.topicId, topicId)),
		db
			.select({
				commitSha: inspections.commitSha,
				commitSubject: inspections.commitSubject,
				status: inspections.status,
				failureReason: inspections.failureReason,
				readMode: inspections.readMode,
				baseCommitSha: inspections.baseCommitSha,
				readReasons: inspections.readReasons,
				providerPause: inspections.providerPause,
				stage: inspections.stage,
				recoveryMetrics: inspections.recoveryMetrics,
				reportCard: reportCardWithoutMergedFindings,
			})
			.from(inspections)
			.where(eq(inspections.topicId, topicId))
			.orderBy(desc(inspections.startedAt))
			.limit(1),
	])
	if (!inspectionRepository) {
		return null
	}

	// the owner's plan, role and installation stay private
	const { plan, ownerRole, kind, grant, repositoryVisibility, legacyPublicInspection, scheduledFrequency, ...line } =
		inspectionRepository
	const isOwnerAdmin = isAdminRole(ownerRole)
	return {
		...line,
		accessChange: line.accessChange === "moved" || line.accessChange === "removed" ? line.accessChange : undefined,
		// Retired public runs were paused with the old unavailable marker. Their repositories may still be public.
		pauseReason: legacyPublicInspection && line.pauseReason === "unavailable" ? "unknown" : line.pauseReason,
		isPrivateRepository: repositoryVisibility !== "public",
		isVisibilityLocked: line.pauseReason === "unavailable",
		frequency: inspectionOwnerFrequency(plan, kind, !!grant, scheduledFrequency, isOwnerAdmin),
		canScheduleWeekly: canScheduleWeeklyInspections(plan, kind, !!grant),
		canStartOnPush: !line.accessChange && canStartInspectionsOnPush(plan, !!grant, isOwnerAdmin),
		readMode: lastInspection?.readMode,
		baseCommitSha: lastInspection?.baseCommitSha,
		readReasons: lastInspection && toShownReadReasons(lastInspection),
		isProviderPaused: !!lastInspection?.providerPause,
		commitSha: lastInspection?.commitSha ?? null,
		commitSubject: lastInspection?.commitSubject ?? null,
		inspectionStatus: lastInspection?.status ?? null,
		...(lastInspection?.status === "running" && lastInspection.stage === "pinning" ? { isWaitingForRead: true } : {}),
		mediaStage: toMediaStage(lastInspection),
		failureReason: lastInspection?.status === "failed" ? lastInspection.failureReason : null,
	}
}

// the stage of a published Inspection that still records its podcast episode or renders its film
function toMediaStage(
	lastInspection: Pick<typeof inspections.$inferSelect, "status" | "stage"> | undefined,
): InspectionRepositoryLineData["mediaStage"] {
	return lastInspection?.status === "succeeded" &&
		(lastInspection.stage === "recording" || lastInspection.stage === "rendering")
		? lastInspection.stage
		: undefined
}

function toOwnerRepositoryAccessChange(
	ownerId: string,
	userId: string | null,
	inspectionRepository: InspectionRepositoryLineData,
): InspectionRepositoryLineData["accessChange"] {
	return userId === ownerId ? inspectionRepository.accessChange : undefined
}
