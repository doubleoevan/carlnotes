// exercise the retention policy with real foreign keys, transactions and encrypted JSON
import { isDeepStrictEqual } from "node:util"
import { db } from "@carlnotes/db"
import { clearTopicInspectionContent } from "@carlnotes/db/inspectionRetention"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { markPartialRead } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { eq, sql } from "drizzle-orm"
import { loadAdminInspectionWeeks } from "../adminInspectionWeeks"
import { assertNoProtectedMarkers } from "./storageCanary"

type SeedInspectionRetentionCasesOptions = {
	topicOwnerId: string
	teamNonMemberId: string
	inspectionTopicId: string
	privateInspectionId: string
	inspectionEvidenceMarker: string
}

/**
 * Creates each kind of Inspection, a detached row, and another owner's live Inspection.
 */
export async function seedInspectionRetentionCases({
	topicOwnerId,
	teamNonMemberId,
	inspectionTopicId,
	privateInspectionId,
	inspectionEvidenceMarker,
}: SeedInspectionRetentionCasesOptions): Promise<void> {
	const severityCounts = { critical: 0, high: 2, medium: 4, low: 1 }
	const inspectionFixtureFields: typeof inspections.$inferInsert = {
		billedUserId: topicOwnerId,
		inspectionKind: "performance",
		trigger: "manual",
		status: "succeeded",
		repositoryVisibility: "private",
		githubOwner: "selected",
		commitSubject: inspectionEvidenceMarker,
		readEvidence: { map: inspectionEvidenceMarker },
		privateModulePaths: [inspectionEvidenceMarker],
		cost: "0.875000",
		customerModelCents: 15,
		commitSha: "abc",
		confirmedCommitSha: "def",
		baseCommitSha: "base",
		providerModelId: inspectionEvidenceMarker,
		readAlias: "alias",
		readReasons: ["full"],
		findingUsage: {
			turnCount: 1,
			compactionCount: 0,
			inputTokens: 50,
			outputTokens: 22,
			cacheReadTokens: 1,
			cacheWriteTokens: 2,
		},
		reportCard: {
			score: 95,
			severityCounts,
			fixedCount: 1,
			dismissedCount: 0,
			subjects: [{ subject: "stackHealth", score: 91, severityCounts }],
		},
		findingCounts: { newCount: 1, stillOpenCount: 2, reopenedCount: 3, fixedCount: 4 },
		inspectionPackageChanges: {
			incomplete: false,
			rows: [],
			fixGuidanceByPackageChangeActionId: { action: inspectionEvidenceMarker },
		},
	}
	const [otherOwnerTopic] = await db.insert(topics).values({ ownerId: teamNonMemberId, name: "Other" }).returning()
	if (!otherOwnerTopic) {
		throw new Error("Missing control Topic")
	}
	await db.insert(inspections).values([
		{ ...inspectionFixtureFields, id: privateInspectionId, topicId: inspectionTopicId },
		{ ...inspectionFixtureFields, topicId: inspectionTopicId, inspectionKind: "security", status: "running" },
		{ ...inspectionFixtureFields, topicId: inspectionTopicId, inspectionKind: "upgrades" },
		{
			...inspectionFixtureFields,
			topicId: inspectionTopicId,
			inspectionKind: "quality",
			repositoryVisibility: "public",
			githubOwner: "public-owner",
			privateModulePaths: null,
			modulePaths: ["src"],
		},
		{
			...inspectionFixtureFields,
			billedUserId: teamNonMemberId,
			topicId: otherOwnerTopic.id,
			startedByUserId: topicOwnerId,
			commitSubject: "other",
			privateModulePaths: ["control"],
			readEvidence: { map: "other" },
			providerModelId: null,
			inspectionPackageChanges: null,
		},
		inspectionFixtureFields,
	])

	// a later transaction failure must leave both the Topic and the original evidence readable
	const deletionRollback = new Error("intentional rollback")
	await db
		.transaction(async (deletionTransaction) => {
			// lock the Topic just as the deletion transaction does
			await deletionTransaction
				.select({ id: topics.id })
				.from(topics)
				.where(eq(topics.id, inspectionTopicId))
				.for("update")
			await clearTopicInspectionContent(deletionTransaction, inspectionTopicId)
			// a concurrent FK check needs a key share lock until this transaction ends
			const isInspectionStartBlocked = await db
				.transaction(async (inspectionStartTransaction) => {
					await inspectionStartTransaction.execute(sql`set local lock_timeout = '150ms'`)
					await inspectionStartTransaction
						.insert(inspections)
						.values({ ...inspectionFixtureFields, topicId: inspectionTopicId })
				})
				.then(
					() => false,
					(startFailure: unknown) => {
						const inspectionStartError = startFailure instanceof Error ? startFailure.cause : startFailure
						return (
							typeof inspectionStartError === "object" &&
							inspectionStartError !== null &&
							"code" in inspectionStartError &&
							inspectionStartError.code === "55P03"
						)
					},
				)
			if (!isInspectionStartBlocked) {
				throw new Error("Expected a blocked Inspection start")
			}
			throw deletionRollback
		})
		// propagate any failure besides the deliberate rollback
		.catch((deletionError) => {
			if (deletionError !== deletionRollback) {
				throw deletionError
			}
		})
	// a rollback preserves both totals and the original evidence
	const [inspectionAfterRollback] = await db.select().from(inspections).where(eq(inspections.id, privateInspectionId))
	await checkInspectionSpend(topicOwnerId)
	// check the original evidence after the transaction rolls back
	if (
		inspectionAfterRollback?.commitSubject !== inspectionEvidenceMarker ||
		!isDeepStrictEqual(inspectionAfterRollback.readEvidence, { map: inspectionEvidenceMarker })
	) {
		throw new Error("Failed deletion rollback")
	}
}

type VerifyDetachedInspectionRetentionOptions = Pick<
	SeedInspectionRetentionCasesOptions,
	"topicOwnerId" | "inspectionTopicId" | "inspectionEvidenceMarker"
>

/**
 * Verifies a stale activity cannot restore content after the Topic was detached.
 */
export async function verifyDetachedInspectionRetention({
	topicOwnerId,
	inspectionTopicId,
	inspectionEvidenceMarker,
}: VerifyDetachedInspectionRetentionOptions): Promise<void> {
	const detachedInspections = await db.select().from(inspections).where(eq(inspections.billedUserId, topicOwnerId))
	const runningInspection = detachedInspections.find((retainedInspection) => retainedInspection.status === "running")
	if (!runningInspection || detachedInspections.length !== 5) {
		throw new Error("Missing retained Inspection")
	}
	await markPartialRead({
		inspectionId: runningInspection.id,
		topicId: inspectionTopicId,
		topicOwnerId,
		billedUserId: topicOwnerId,
		inspectionKind: "security",
		cost: runningInspection.cost,
		startedAt: runningInspection.startedAt,
		modulePaths: null,
		commitSha: "abc",
		repository: { githubOwner: "chosen", githubName: "project", githubRepositoryId: 1, visibility: "private" },
	})

	// numeric accounting can still settle even after the content writers lose access
	await db.update(inspections).set({ customerModelCents: 16 }).where(eq(inspections.id, runningInspection.id))
	const settledInspections = await db.select().from(inspections).where(eq(inspections.billedUserId, topicOwnerId))
	assertNoProtectedMarkers({
		checkLocation: "detached Inspections",
		observedContent: JSON.stringify(settledInspections),
		forbiddenMarkers: [inspectionEvidenceMarker],
	})
	// inspect the decoded fields for retained encrypted copies
	for (const retainedInspection of settledInspections) {
		if (
			retainedInspection.topicId ||
			retainedInspection.modulePaths ||
			retainedInspection.privateModulePaths ||
			retainedInspection.commitSha ||
			retainedInspection.readReasons ||
			// the required owner field uses the existing neutral placeholder
			retainedInspection.githubOwner !== "selected" ||
			retainedInspection.readEvidence ||
			retainedInspection.inspectionPackageChanges
		) {
			throw new Error("Unexpected retained content")
		}
		// the evidence may disappear without altering the grades it produced
		if (
			retainedInspection.reportCard?.subjects[0]?.score !== 91 ||
			retainedInspection.findingUsage?.inputTokens !== 50 ||
			retainedInspection.findingCounts?.newCount !== 1
		) {
			throw new Error("Missing retained fields")
		}
	}
	// the settlement must leave spend reports readable
	await checkInspectionSpend(topicOwnerId)
	if (!settledInspections.some((retainedInspection) => retainedInspection.customerModelCents === 16)) {
		throw new Error("Unexpected retained spend")
	}
}

// the other owner contributes one additional Inspection to the admin totals
async function checkInspectionSpend(topicOwnerId: string): Promise<void> {
	const ownerMonthlySpend = await monthlySpendDollars(topicOwnerId)
	const inspectionWeeks = await loadAdminInspectionWeeks()
	// the admin rounds each kind separately to whole cents
	const inspectionCount = inspectionWeeks.reduce(
		(totalInspections, inspectionWeek) => totalInspections + inspectionWeek.inspectionCount,
		0,
	)
	const inspectionCostCents = inspectionWeeks.reduce(
		(totalCostCents, inspectionWeek) => totalCostCents + inspectionWeek.costCents,
		0,
	)
	if (ownerMonthlySpend.inspectionDollars !== 4.375 || inspectionCount !== 6 || inspectionCostCents !== 527) {
		throw new Error("Inspection spend totals changed")
	}
}
