// whether an Inspection may start: the refusals, and whether its quote and its schedule still hold
import { type InspectionKind, isInspectionEnabled } from "@carlnotes/contracts/enums"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionStartRefusal,
	type InspectionTrigger,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { type DbHandle, db } from "@carlnotes/db"
import { canStartFullInspection } from "@carlnotes/db/inspectionBillingPin"
import { pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { isInspectionCoveredByPlans } from "@carlnotes/db/inspectionPlan"
import type { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"
import { and, desc, eq } from "drizzle-orm"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { RepositoryReader } from "./repositoryReader"
import type { StartInspectionOptions } from "./startInspection"

// why a start is refused: a start refusal, or an admin's pause of recording, of topic videos, or of speech, which the
// api reports as paused with its own status
export type InspectionStartRefusalKind = InspectionStartRefusal | "switchedOff"

// an Inspection Repository's row without its read baseline. a start never loads the read baseline
export type InspectionRepositoryRow = Omit<typeof inspectionRepositories.$inferSelect, "readBaseline">

// a refused start, with the cents short if the start gate refused it
export type InspectionStartRefused = {
	status: "refused"
	refusal: InspectionStartRefusalKind
	shortCents?: number
}

// what the refusals read of a start: the payer, the Topic's owner, the billed user, the trigger, the kind, the estimate
// and the repository's pause. a manual start also compares the commit and the module paths with the last succeeded
// Inspection
export type InspectionStartCheck = {
	isPreview?: boolean
	inspectionPayer: InspectionPayer
	repositoryId?: number
	topicOwnerId: string
	billedUserId: string
	// check the trigger, estimate and pause state
	trigger: InspectionTrigger
	inspectionKind: InspectionKind
	estimateCents: number
	isRepositoryPaused: boolean
	loadIsUnchanged?: () => Promise<boolean>
}

/**
 * Checks whether an Inspection may start: the switch, the plans, a pause, an unchanged commit and the Budget, in this
 * order. Returns the first refusal, or null.
 */
export async function checkInspectionStart({
	isPreview,
	estimateCents,
	inspectionPayer,
	repositoryId,
	topicOwnerId,
	billedUserId,
	trigger,
	inspectionKind,
	isRepositoryPaused,
	loadIsUnchanged,
}: InspectionStartCheck): Promise<InspectionStartRefused | null> {
	if (!isInspectionEnabled(inspectionKind)) {
		return { status: "refused", refusal: "switchedOff" }
	}
	// a plan that doesn't cover the Inspection, and a paused Inspection Repository
	const planCheck = { topicOwnerId, billedUserId, githubRepositoryId: repositoryId, inspectionKind }
	if (!(await isInspectionCoveredByPlans(planCheck))) {
		return { status: "refused", refusal: "planWithoutInspections" }
	}
	if (isRepositoryPaused) {
		return { status: "refused", refusal: "repositoryPaused" }
	}

	// a manual start that would read what the last succeeded Inspection read
	if (trigger === "manual" && (await loadIsUnchanged?.())) {
		return { status: "refused", refusal: "unchanged" }
	}

	// Let the creator compare platform prices before committing any funds.
	if (isPreview && inspectionPayer === "platform") {
		return null
	}

	// Reject a short Budget before inserting a row. A connected model needs only the platform recording hold.
	const availableCents = await loadUnreservedBudgetCents(billedUserId)
	const requiredCents = toInspectionStartCents(inspectionKind, estimateCents)
	// Check the customer’s platform share separately from the provider grant.
	const isBudgetShort =
		availableCents < requiredCents &&
		(inspectionPayer === "platform" || availableCents < INSPECTION_RECORDING_RESERVATION_CENTS)
	return isBudgetShort ? { status: "refused", refusal: "short" } : null
}

/**
 * Checks whether a start needs a new read preview. Without a quote nobody but the Topic's owner starts, because that
 * person would pay a price that they never saw. A scheduled start needs one if the saved model changed after its quote.
 */
export function needsNewReadPreview({
	lockedRepository,
	quote,
	trigger,
	startedByUserId,
}: Pick<StartInspectionOptions, "quote" | "trigger" | "startedByUserId"> & {
	lockedRepository: Pick<InspectionRepositoryRow, "ownerId" | "inspectionModel"> & { hasReadBaseline: boolean }
}): boolean {
	if (trigger === "manual") {
		return !quote && (lockedRepository.hasReadBaseline || startedByUserId !== lockedRepository.ownerId)
	}
	return quote !== undefined && quote.inspectionModel !== lockedRepository.inspectionModel
}

/**
 * Checks for a scheduled start whether the Topic's schedule changed or was paused after the sweep's read, by a takeover
 * or by the owner.
 */
export async function hasTopicScheduleChanged({
	trigger,
	lockedRepository: { topicId, scheduleResumedAt: lockedResumedAt },
	scheduleResumedAt,
	handle,
}: Pick<StartInspectionOptions, "trigger" | "scheduleResumedAt"> & {
	lockedRepository: Pick<InspectionRepositoryRow, "topicId" | "scheduleResumedAt">
	handle: DbHandle
}): Promise<boolean> {
	// a manual start ignores the schedule
	if (trigger !== "scheduled") {
		return false
	}

	// a schedule that was resumed since has another time
	if (lockedResumedAt?.getTime() !== scheduleResumedAt?.getTime()) {
		return true
	}

	// a schedule that was paused since
	const [topicRow] = await handle
		.select({ schedulePausedAt: topics.schedulePausedAt })
		.from(topics)
		.where(eq(topics.id, topicId))
	return Boolean(topicRow?.schedulePausedAt)
}

/**
 * Checks whether the last succeeded Inspection read the same commit and module paths. Only a complete read counts.
 */
export async function isUnchangedCommit({
	inspectionRepository,
	reader,
}: {
	inspectionRepository: InspectionRepositoryRow
	reader: RepositoryReader
}): Promise<boolean> {
	// the last succeeded Inspection
	const [lastSucceeded] = await db
		.select({
			commitSha: inspections.commitSha,
			modulePaths: pinnedModulePaths,
			isPassStoppedAtBudget: inspections.isPassStoppedAtBudget,
			readReasons: inspections.readReasons,
			// Older Tech Stack reports recorded coverage only on the encrypted package list.
			...(inspectionRepository.inspectionKind === "upgrades"
				? { inspectionPackageChanges: inspections.inspectionPackageChanges }
				: {}),
		})
		.from(inspections)
		.where(and(eq(inspections.topicId, inspectionRepository.topicId), eq(inspections.status, "succeeded")))
		.orderBy(desc(inspections.startedAt))
		.limit(1)

	// allow another read of the same commit after incomplete checks
	if (
		!lastSucceeded?.commitSha ||
		lastSucceeded.isPassStoppedAtBudget ||
		lastSucceeded.readReasons?.includes("incomplete") ||
		lastSucceeded.inspectionPackageChanges?.incomplete ||
		// check whether the selected modules match
		!isSameModulePaths(lastSucceeded.modulePaths, inspectionRepository.modulePaths)
	) {
		return false
	}

	// the default branch's commit now
	try {
		return (await reader.readDefaultBranchCommit(inspectionRepository)) === lastSucceeded.commitSha
	} catch {
		return false
	}
}

/**
 * Whether two module path lists name the same modules, where null is the whole repository.
 */
export function isSameModulePaths(inspectedPaths: string[] | null, currentPaths: string[] | null): boolean {
	const toKey = (modulePaths: string[] | null): string =>
		modulePaths === null ? "null" : JSON.stringify([...modulePaths].sort())
	return toKey(inspectedPaths) === toKey(currentPaths)
}

/**
 * Checks whether a quote still fits the repository's row: the rules, the owner, the selection and the baseline.
 */
export function matchesReadQuote(
	row: InspectionRepositoryRow,
	quote: InspectionReadQuote,
	userId: string | null,
): boolean {
	return (
		// verify the quoted topic and owner
		quote.policyKey === inspectionPolicyKey(row.inspectionKind) &&
		quote.topicId === row.topicId &&
		quote.ownerId === row.ownerId &&
		(!quote.ownerFull || canStartFullInspection({ userId, topicOwnerId: row.ownerId, inspectionPayer: quote.payer })) &&
		// compare the selection and baseline
		quote.selection === toModulePathsHash(row.modulePaths, row.inspectionKind) &&
		quote.baseline === row.inspectedCommitSha &&
		(quote.repositoryRevision === undefined || quote.repositoryRevision === row.updatedAt?.getTime())
	)
}
