import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionTrigger, toDefaultInspectionEstimateCents } from "@carlnotes/contracts/inspections"
import { type DbHandle, db } from "@carlnotes/db"
import { loadInspectionBilling, loadInspectionBillingPin } from "@carlnotes/db/inspectionBillingPin"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns, isInspectionBlocked, protectedModules } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { and, eq, sql } from "drizzle-orm"
import { reserveAndStartInspection, UNADMITTED_FINDING_BUDGET_CENTS } from "./dispatchInspection"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import {
	checkInspectionStart,
	hasTopicScheduleChanged,
	type InspectionRepositoryRow,
	type InspectionStartRefused,
	isUnchangedCommit,
	matchesReadQuote,
	needsNewReadPreview,
} from "./inspectionStartChecks"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import type { RepositoryReader } from "./repositoryReader"

// a start's result: the Inspection it started, the one already under way, a refusal, or a workflow that could not start
export type InspectionStartResult =
	| { status: "started"; inspectionId: string }
	| { status: "underWay"; inspectionId: string }
	| { status: "unavailable" }
	| InspectionStartRefused

// the running row a start inserts, with the Inspection Repository's kind, visibility, owner name, and module paths as now
export type RunningInspectionRow = {
	pinnedInspectionModel?: InspectionRepositoryRow["inspectionModel"]
	readMode?: "full" | "incremental"
	readReasons?: string[]
	// pin the comparison commits
	confirmedCommitSha?: string
	baseCommitSha?: string | null
	// record the estimated cost and byte counts
	readEstimateCents?: number
	changedBytes?: number
	selectionBytes?: number
	readAlias?: string
	// identify the Topic, the billed user and the trigger
	topicId: string
	billedUserId: string
	inspectionKind: InspectionKind
	trigger: InspectionTrigger
	startedByUserId: string | null
	// the repository as the start reads it, which the pin writes again
	repositoryVisibility: string
	githubOwner: string
	modulePaths: string[] | null
}

/**
 * Describes a start of an existing inspection Topic by an editor or by the sweep, and the reader that the check for an
 * unchanged commit reads with.
 */
export type StartInspectionOptions = {
	scheduleResumedAt?: Date | null
	quote?: InspectionReadQuote
	topicId: string
	trigger: Exclude<InspectionTrigger, "creation">
	startedByUserId: string | null
	reader?: RepositoryReader
}

/**
 * Starts an Inspection of an existing inspection Topic: the Inspection already under way if there is one, then the
 * refusals, the running row, the reservation, and the workflow. On the platform's models a manual start uses the Budget
 * of the person who starts it. Every other start uses the Budget of the Topic's owner.
 */
export async function startInspection({
	topicId,
	trigger,
	startedByUserId,
	quote,
	reader,
	scheduleResumedAt,
}: StartInspectionOptions): Promise<InspectionStartResult | { status: "previewRequired" }> {
	// the Inspection Repository and the Topic's estimate
	const [inspectionRepository] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!inspectionRepository) {
		throw new Error(`not an inspection Topic: ${topicId}`)
	}

	// Keep scheduled reads available without comparable history.
	const estimateCents =
		quote?.estimateCents ??
		(await loadInspectionEstimateCents(topicId).catch(() => null)) ??
		toDefaultInspectionEstimateCents({ ...inspectionRepository, defaultInspectionModel: defaultInspectionModel() })
	// Reuse the running Inspection before testing a new start.
	const underWayInspectionId = await loadUnderWayInspectionId(topicId)
	if (underWayInspectionId) {
		return { status: "underWay", inspectionId: underWayInspectionId }
	}

	// the refusals, each with no row and no charge
	const topicOwnerId = inspectionRepository.ownerId
	const { inspectionPayer, billedUserId } = await loadInspectionBilling({ topicOwnerId, startedByUserId })
	const refused = await checkInspectionStart({
		repositoryId: inspectionRepository.githubRepositoryId,
		inspectionPayer,
		topicOwnerId,
		billedUserId,
		trigger,
		inspectionKind: inspectionRepository.inspectionKind,
		estimateCents,
		isRepositoryPaused: isInspectionBlocked(inspectionRepository),
		loadIsUnchanged: async () =>
			!quote?.ownerFull &&
			isUnchangedCommit({ inspectionRepository, reader: reader ?? (await inspectionRepositoryReader(topicId)) }),
	})
	if (refused) {
		return refused
	}

	// the running row, or the Inspection that another start put under way a moment before
	const insertedInspection = await db.transaction(async (transaction) => {
		// Serialize admission with a repository pause after the earlier network and eligibility checks.
		const [lockedRepository] = await transaction
			.select(authorizedRepositoryColumns)
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
			.for("no key update")

		// a start that needs a new estimate
		if (lockedRepository && needsNewReadPreview({ lockedRepository, quote, trigger, startedByUserId })) {
			return "previewRequired" as const
		}

		// recheck the repository, its owner and its schedule
		if (
			!lockedRepository ||
			isInspectionBlocked(lockedRepository) ||
			lockedRepository.ownerId !== topicOwnerId ||
			(await hasTopicScheduleChanged({ trigger, lockedRepository, scheduleResumedAt, handle: transaction }))
		) {
			return null
		}

		// recheck the quote, or the saved model of a start without a quote
		const isStillQuoted = quote
			? matchesReadQuote(lockedRepository, quote, startedByUserId)
			: lockedRepository.inspectionModel === inspectionRepository.inspectionModel
		if (!isStillQuoted) {
			return null
		}

		// recheck the payer, because the owner can connect or remove a key meanwhile
		const inspectionBillingPin = await loadInspectionBillingPin(
			topicOwnerId,
			transaction,
			inspectionRepository.inspectionKind,
		)
		const checkedPayers = [inspectionPayer, quote?.payer ?? inspectionPayer]
		if (checkedPayers.some((checkedPayer) => checkedPayer !== inspectionBillingPin.inspectionPayer)) {
			return null
		}

		// insert the running inspection
		return insertRunningInspection(
			{
				topicId,
				billedUserId,
				inspectionKind: inspectionRepository.inspectionKind,
				trigger,
				startedByUserId,
				repositoryVisibility: inspectionRepository.repositoryVisibility,
				githubOwner: inspectionRepository.githubOwner,
				modulePaths: lockedRepository.modulePaths,
				pinnedInspectionModel: quote?.inspectionModel ?? lockedRepository.inspectionModel,
				readEstimateCents: estimateCents,
				...quotedFields(quote),
			},
			transaction,
			inspectionBillingPin,
		)
	})
	// report that a preview is required
	if (insertedInspection === "previewRequired") {
		return { status: insertedInspection }
	}
	// refuse a missing insertion
	if (!insertedInspection) {
		return { status: "refused", refusal: "repositoryPaused" }
	}
	// report an existing inspection
	if (insertedInspection.isAlreadyUnderWay) {
		return { status: "underWay", inspectionId: insertedInspection.inspectionId }
	}

	// the reservation and the workflow
	return reserveAndStartInspection({
		inspectionId: insertedInspection.inspectionId,
		readMode: quote?.mode,
		topicId,
		billedUserId,
		inspectionKind: inspectionRepository.inspectionKind,
		estimateCents,
	})
}

/**
 * Inserts an Inspection's running row, or returns the Inspection under way that the one-running index holds it to. The
 * billing pin is the one of the Topic's owner, who may not be the billed user.
 */
export async function insertRunningInspection(
	runningInspectionRow: RunningInspectionRow,
	handle: DbHandle,
	inspectionBillingPin: Awaited<ReturnType<typeof loadInspectionBillingPin>>,
): Promise<{ inspectionId: string; isAlreadyUnderWay: boolean }> {
	// the insert, which the partial unique index on a Topic's running row turns into nothing if one is under way
	const [insertedRow] = await handle
		.insert(inspections)
		.values({
			...runningInspectionRow,
			// Keep an interrupted new admission distinct from a legacy workflow without a quote.
			findingBudgetCents: UNADMITTED_FINDING_BUDGET_CENTS,
			...inspectionBillingPin,
			...protectedModules(runningInspectionRow.modulePaths, runningInspectionRow.repositoryVisibility),
			githubOwner:
				runningInspectionRow.repositoryVisibility === "public" ? runningInspectionRow.githubOwner : "selected",
			status: "running",
		})
		.onConflictDoNothing({ target: inspections.topicId, where: sql.raw("status = 'running'") })
		.returning({ inspectionId: inspections.id })
	if (insertedRow) {
		return { inspectionId: insertedRow.inspectionId, isAlreadyUnderWay: false }
	}

	// the Inspection under way. one that ended between the insert and this read leaves room for the insert again
	const underWayInspectionId = await loadUnderWayInspectionId(runningInspectionRow.topicId, handle)
	if (underWayInspectionId) {
		return { inspectionId: underWayInspectionId, isAlreadyUnderWay: true }
	}
	return insertRunningInspection(runningInspectionRow, handle, inspectionBillingPin)
}

// the id of the Topic's Inspection under way, if one is
async function loadUnderWayInspectionId(topicId: string, handle: DbHandle = db): Promise<string | null> {
	const [underWayRow] = await handle
		.select({ inspectionId: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "running")))
	return underWayRow?.inspectionId ?? null
}

// Persist the same selection, payer evidence and commit that the preview confirmed.
function quotedFields(quote?: InspectionReadQuote): Partial<RunningInspectionRow> {
	if (!quote) {
		return {}
	}
	return {
		readMode: quote.mode,
		changedBytes: quote.changedBytes,
		selectionBytes: quote.totalBytes,
		readReasons: quote.reasons,
		readAlias: quote.alias,
		confirmedCommitSha: quote.commitSha,
		baseCommitSha: quote.mode === "incremental" ? quote.baseline : null,
	}
}
