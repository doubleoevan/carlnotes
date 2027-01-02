import { type InspectionKind, isInspectionEnabled } from "@carlnotes/contracts/enums"
import type { InspectionStartRefusal, InspectionTrigger } from "@carlnotes/contracts/inspections"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { type DbHandle, db } from "@carlnotes/db"
import { loadInspectionBillingPin, loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import {
	authorizedRepositoryColumns,
	isInspectionBlocked,
	pinnedModulePaths,
	protectedModules,
} from "@carlnotes/db/inspectionMetadata"
import { hasInspectionPlan } from "@carlnotes/db/inspectionPlan"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { and, desc, eq, sql } from "drizzle-orm"
import { reserveAndStartInspection, UNADMITTED_FINDING_BUDGET_CENTS } from "./dispatchInspection"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import type { RepositoryReader } from "./repositoryReader"

// why a start is refused: a start refusal, or an admin's pause of recording, of topic videos, or of speech, which the
// api reports as paused with its own status
export type InspectionStartRefusalKind = InspectionStartRefusal | "switchedOff"

// an Inspection Repository's row without its read baseline. a start never loads the read baseline
type InspectionRepositoryRow = Omit<typeof inspectionRepositories.$inferSelect, "readBaseline">

// a refused start, with the cents short if the start gate refused it
export type InspectionStartRefused = {
	status: "refused"
	refusal: InspectionStartRefusalKind
	shortCents?: number
}

// a start's result: the Inspection it started, the one already under way, a refusal, or a workflow that could not start
export type InspectionStartResult =
	| { status: "started"; inspectionId: string }
	| { status: "underWay"; inspectionId: string }
	| { status: "unavailable" }
	| InspectionStartRefused

// what the refusals read of a start: the billed user, the trigger, the kind, the estimate and the repository's pause. a
// manual start also compares the commit and the module paths with the last succeeded Inspection
export type InspectionStartCheck = {
	isPreview?: boolean
	inspectionPayer?: InspectionPayer
	repositoryId?: number
	billedUserId: string
	// check the trigger, estimate and pause state
	trigger: InspectionTrigger
	inspectionKind: InspectionKind
	estimateCents: number
	isRepositoryPaused: boolean
	loadIsUnchanged?: () => Promise<boolean>
}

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

// a start of an existing inspection Topic by an editor or by the sweep, and the reader the unchanged check reads with
type StartInspectionOptions = {
	scheduleResumedAt?: Date | null
	quote?: InspectionReadQuote
	topicId: string
	trigger: Exclude<InspectionTrigger, "creation">
	startedByUserId: string | null
	reader?: RepositoryReader
}

/**
 * Starts an Inspection of an existing inspection Topic: the Inspection already under way if there is one, then the
 * refusals, the running row, the reservation, and the workflow. Inspections use the Topic owner’s budget.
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
	const refused = await checkInspectionStart({
		repositoryId: inspectionRepository.githubRepositoryId,
		billedUserId: inspectionRepository.ownerId,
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
		// Require a new preview if the model changed or a manual start skipped a baseline quote.
		if (
			quote
				? quote.inspectionModel !== lockedRepository?.inspectionModel
				: trigger === "manual" && lockedRepository?.hasReadBaseline
		) {
			return "previewRequired" as const
		}
		// recheck the locked repository and owner
		if (
			!lockedRepository ||
			isInspectionBlocked(lockedRepository) ||
			(trigger === "scheduled" &&
				(lockedRepository.scheduleResumedAt?.getTime() !== scheduleResumedAt?.getTime() ||
					(await isSchedulePaused(topicId, transaction)))) ||
			lockedRepository.ownerId !== inspectionRepository.ownerId ||
			lockedRepository.inspectionModel !== inspectionRepository.inspectionModel ||
			// validate the quote and current inspection settings
			(quote &&
				(!matchesReadQuote(lockedRepository, quote, startedByUserId) ||
					!(await matchesInspectionPayer(lockedRepository, quote, transaction))))
		) {
			return null
		}
		// insert the running inspection
		return insertRunningInspection(
			{
				topicId,
				billedUserId: inspectionRepository.ownerId,
				inspectionKind: inspectionRepository.inspectionKind,
				trigger,
				startedByUserId,
				repositoryVisibility: inspectionRepository.repositoryVisibility,
				githubOwner: inspectionRepository.githubOwner,
				modulePaths: lockedRepository.modulePaths,
				pinnedInspectionModel: lockedRepository.inspectionModel,
				readEstimateCents: estimateCents,
				...quotedFields(quote),
			},
			transaction,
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
		billedUserId: inspectionRepository.ownerId,
		inspectionKind: inspectionRepository.inspectionKind,
		estimateCents,
	})
}

export async function checkInspectionStart({
	isPreview,
	estimateCents,
	inspectionPayer,
	repositoryId,
	billedUserId,
	trigger,
	inspectionKind,
	isRepositoryPaused,
	loadIsUnchanged,
}: InspectionStartCheck): Promise<InspectionStartRefused | null> {
	if (!isInspectionEnabled(inspectionKind)) {
		return { status: "refused", refusal: "switchedOff" }
	}
	// an owner whose plan inspects no repository, and a paused Inspection Repository
	if (!(await hasInspectionPlan(billedUserId, "execution", repositoryId, { inspectionKind }))) {
		return {
			status: "refused",
			refusal: "planWithoutInspections",
		}
	}
	if (isRepositoryPaused) {
		return { status: "refused", refusal: "repositoryPaused" }
	}

	// a manual start that would read what the last succeeded Inspection read
	if (trigger === "manual" && (await loadIsUnchanged?.())) {
		return { status: "refused", refusal: "unchanged" }
	}

	// Let the owner compare platform prices before committing any funds.
	if (isPreview && inspectionPayer === "platform") {
		return null
	}

	// Reject a short Budget before inserting a run. A connected model needs only the platform recording hold.
	const availableCents = await loadUnreservedBudgetCents(billedUserId)
	const requiredCents = toInspectionStartCents(inspectionKind, estimateCents)
	// Check the customer’s platform share separately from the provider grant.
	if (availableCents < requiredCents) {
		const payer = inspectionPayer ?? (await loadInspectionPayer(billedUserId))
		if (payer === "platform" || availableCents < INSPECTION_RECORDING_RESERVATION_CENTS) {
			return { status: "refused", refusal: "short" }
		}
	}
	return null
}

/**
 * Inserts an Inspection's running row, or returns the Inspection under way that the one-running index holds it to.
 */
export async function insertRunningInspection(
	runningInspectionRow: RunningInspectionRow,
	handle: DbHandle = db,
	inspectionBillingPin?: Awaited<ReturnType<typeof loadInspectionBillingPin>>,
): Promise<{ inspectionId: string; isAlreadyUnderWay: boolean }> {
	// the insert, which the partial unique index on a Topic's running row turns into nothing if one is under way
	const [insertedRow] = await handle
		.insert(inspections)
		.values({
			...runningInspectionRow,
			// Keep an interrupted new admission distinct from a legacy workflow without a quote.
			findingBudgetCents: UNADMITTED_FINDING_BUDGET_CENTS,
			...(inspectionBillingPin ??
				(await loadInspectionBillingPin(
					runningInspectionRow.billedUserId,
					handle,
					runningInspectionRow.inspectionKind,
				))),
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

// checks whether the Topic's schedule is paused now. a takeover or the owner can pause it after the sweep's read
async function isSchedulePaused(topicId: string, handle: DbHandle): Promise<boolean> {
	const [topicRow] = await handle
		.select({ schedulePausedAt: topics.schedulePausedAt })
		.from(topics)
		.where(eq(topics.id, topicId))
	return Boolean(topicRow?.schedulePausedAt)
}

// Only a complete read blocks another manual inspection of the same commit and module paths.
async function isUnchangedCommit({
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

function matchesReadQuote(row: InspectionRepositoryRow, quote: InspectionReadQuote, userId: string | null): boolean {
	return (
		// verify the quoted topic and owner
		quote.policyKey === inspectionPolicyKey(row.inspectionKind) &&
		quote.topicId === row.topicId &&
		quote.ownerId === row.ownerId &&
		(!quote.ownerFull || row.ownerId === userId) &&
		// compare the selection and baseline
		quote.selection === toModulePathsHash(row.modulePaths, row.inspectionKind) &&
		quote.baseline === row.inspectedCommitSha &&
		(quote.repositoryRevision === undefined || quote.repositoryRevision === row.updatedAt?.getTime())
	)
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

async function matchesInspectionPayer(
	row: { ownerId: string },
	quote: InspectionReadQuote,
	handle: DbHandle,
): Promise<boolean> {
	return (await loadInspectionPayer(row.ownerId, handle)) === quote.payer
}
