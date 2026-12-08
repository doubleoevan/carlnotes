import { INSPECTION_RECORDING_RESERVATION_CENTS } from "@carlnotes/contracts/inspections"
import { inspectionBillingPin, inspectionPayer, reserveInspectionModels } from "@carlnotes/db/inspectionExecution"
import { authorizedRepositoryColumns, pinnedModulePaths, protectedModules } from "@carlnotes/db/inspectionMetadata"
// the one start of an Inspection, for a manual start, the create of an inspection Topic, and the sweep: the refusals,
// the insert of its running row, its reservation, and the start of its workflow, in that order. the create runs the
// three steps itself, so that its refusals come before its transaction and its reservation after the commit

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	type InspectionFailureReason,
	type InspectionStartRefusal,
	type InspectionTrigger,
	toInspectionReservationCents,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import {
	INSPECTION_TASK_QUEUE,
	INSPECTION_WORKFLOW,
	type InspectionWorkflowInput,
	toInspectionWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { type DbHandle, db } from "@carlnotes/db"
import { hasInspectionPlan, loadMonthlyBudgetCutoffStatus } from "@carlnotes/db/authorization"
import { loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	reserveWholeUserSpend,
} from "@carlnotes/models/spendReservations"
import { reportError } from "@carlnotes/server/monitoring"
import { podcastEpisodeSpeechModel } from "@carlnotes/server/podcastEpisodeSettings"
import { and, desc, eq, sql } from "drizzle-orm"
import { isTemporalTransportFailure, readWorkflowStatus, startWorkflowOnce } from "../temporalClient"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import { toModulePathsHash } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import type { RepositoryReader } from "./repositoryReader"

// why a start is refused: a start refusal, or an admin's pause of recording, of topic videos, or of speech, which the
// api reports as paused with its own status
export type InspectionStartRefusalKind = InspectionStartRefusal | "switchedOff"

// a refused start, with the cents short if the start gate refused it
export type InspectionStartRefused = { status: "refused"; refusal: InspectionStartRefusalKind; shortCents?: number }

// a start's result: the Inspection it started, the one already under way, a refusal, or a workflow that could not start
export type InspectionStartResult =
	| { status: "started"; inspectionId: string }
	| { status: "underWay"; inspectionId: string }
	| { status: "unavailable" }
	| InspectionStartRefused

// what the refusals read of a start: the billed owner, the trigger, the kind and its estimate, the Inspection Repository's
// pause, and, for a manual start, whether the default branch and the module paths are the last succeeded Inspection's
export type InspectionStartCheck = {
	repositoryId?: number
	ownerId: string
	trigger: InspectionTrigger
	inspectionKind: InspectionKind
	estimateCents: number
	isRepositoryPaused: boolean
	loadIsUnchanged?: () => Promise<boolean>
}

// the running row a start inserts, with the Inspection Repository's kind, visibility, owner name, and module paths as now
export type RunningInspectionRow = {
	readMode?: "full" | "incremental"
	readReasons?: string[]
	confirmedCommitSha?: string
	baseCommitSha?: string | null
	readEstimateCents?: number
	changedBytes?: number
	selectionBytes?: number
	readAlias?: string
	topicId: string
	ownerId: string
	inspectionKind: InspectionKind
	trigger: InspectionTrigger
	startedByUserId: string | null
	// the repository as the start reads it, which the pin writes again
	repositoryVisibility: string
	githubOwner: string
	modulePaths: string[] | null
}

// the Inspection a reservation and a workflow start are for
type StartedInspection = Pick<RunningInspectionRow, "topicId" | "ownerId" | "inspectionKind" | "readMode"> & {
	inspectionId: string
	estimateCents: number
}

// a start of an existing inspection Topic by an editor or by the sweep, and the reader the unchanged check reads with
type StartInspectionOptions = {
	quote?: InspectionReadQuote
	topicId: string
	trigger: Exclude<InspectionTrigger, "creation">
	startedByUserId: string | null
	reader?: RepositoryReader
}

/**
 * Starts an Inspection of an existing inspection Topic: the Inspection already under way if there is one, then the
 * refusals, the running row, the reservation, and the workflow. The Topic's owner is billed, whoever started it.
 */
export async function startInspection({
	topicId,
	trigger,
	startedByUserId,
	quote,
	reader,
}: StartInspectionOptions): Promise<InspectionStartResult | { status: "previewRequired" }> {
	// the Inspection Repository and the Topic's estimate
	const [inspectionRepository] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	const estimateCents = quote?.estimateCents ?? (await loadInspectionEstimateCents(topicId))
	if (!inspectionRepository || estimateCents === null) {
		throw new Error(`not an inspection Topic: ${topicId}`)
	}

	// an Inspection under way is returned before the refusals, because its reservation would read as short of budget
	const underWayInspectionId = await loadUnderWayInspectionId(topicId)
	if (underWayInspectionId) {
		return { status: "underWay", inspectionId: underWayInspectionId }
	}

	// the refusals, each with no row and no charge
	const refused = await checkInspectionStart({
		repositoryId: inspectionRepository.githubRepositoryId,
		ownerId: inspectionRepository.ownerId,
		trigger,
		inspectionKind: inspectionRepository.inspectionKind,
		estimateCents,
		isRepositoryPaused: inspectionRepository.pausedAt !== null,
		loadIsUnchanged: async () =>
			!quote?.ownerFull &&
			isUnchangedCommit({ inspectionRepository, reader: reader ?? (await inspectionRepositoryReader(topicId)) }),
	})
	if (refused) {
		return refused
	}

	// the running row, or the Inspection that another start put under way a moment before
	const insertedInspection = await db.transaction(async (transaction) => {
		// Serialize admission with a repository pause after the earlier network and budget checks.
		const [current] = await transaction
			.select(authorizedRepositoryColumns)
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
			.for("no key update")
		// A caller without a preview cannot turn a possible incremental read into a full charge.
		if (trigger === "manual" && !quote && current?.readBaseline != null) {
			return "previewRequired" as const
		}
		if (
			!current ||
			current.pausedAt !== null ||
			current.ownerId !== inspectionRepository.ownerId ||
			(quote &&
				(!matchesReadQuote(current, quote, startedByUserId) ||
					(await inspectionPayer(current.ownerId, transaction)) !== quote.payer))
		) {
			return null
		}
		return insertRunningInspection(
			{
				topicId,
				ownerId: inspectionRepository.ownerId,
				inspectionKind: inspectionRepository.inspectionKind,
				trigger,
				startedByUserId,
				repositoryVisibility: inspectionRepository.repositoryVisibility,
				githubOwner: inspectionRepository.githubOwner,
				modulePaths: current.modulePaths,
				readEstimateCents: estimateCents,
				...(quote
					? {
							readMode: quote.mode,
							changedBytes: quote.changedBytes,
							selectionBytes: quote.totalBytes,
							readReasons: quote.reasons,
							readAlias: quote.alias,
							confirmedCommitSha: quote.commitSha,
							baseCommitSha: quote.mode === "incremental" ? quote.baseline : null,
						}
					: {}),
			},
			transaction,
		)
	})
	if (insertedInspection === "previewRequired") {
		return { status: insertedInspection }
	}
	if (!insertedInspection) {
		return { status: "refused", refusal: "repositoryPaused" }
	}
	if (insertedInspection.isAlreadyUnderWay) {
		return { status: "underWay", inspectionId: insertedInspection.inspectionId }
	}

	// the reservation and the workflow
	return reserveAndStartInspection({
		inspectionId: insertedInspection.inspectionId,
		readMode: quote?.mode,
		topicId,
		ownerId: inspectionRepository.ownerId,
		inspectionKind: inspectionRepository.inspectionKind,
		estimateCents,
	})
}

/**
 * Returns the refusal of a start, or null if it may start, in this order: the owner's plan, a paused Inspection Repository,
 * an admin's pause, an unchanged commit for a manual start, a spent budget and then the manual Inspections cutoff for a
 * manual or creation start, and last the start gate, the owner's remaining budget less their open reservations against
 * the estimate.
 */
export async function checkInspectionStart({
	repositoryId,
	ownerId,
	trigger,
	inspectionKind,
	estimateCents,
	isRepositoryPaused,
	loadIsUnchanged,
}: InspectionStartCheck): Promise<InspectionStartRefused | null> {
	// an owner whose plan inspects no repository, and a paused Inspection Repository
	if (!(await hasInspectionPlan(ownerId, "execution", repositoryId))) {
		return { status: "refused", refusal: "planWithoutInspections" }
	}
	if (isRepositoryPaused) {
		return { status: "refused", refusal: "repositoryPaused" }
	}

	// an admin's pause, because an Inspection always records a podcast episode and a topic video
	if (await isInspectionSwitchedOff()) {
		return { status: "refused", refusal: "switchedOff" }
	}

	// a manual start that would read what the last succeeded Inspection read
	if (trigger === "manual" && (await loadIsUnchanged?.())) {
		return { status: "refused", refusal: "unchanged" }
	}

	// a spent budget, then the manual Inspections cutoff, for a start a user asked for
	if (trigger !== "scheduled") {
		const cutoffStatus = await loadMonthlyBudgetCutoffStatus(ownerId, "manualInspections")
		if (cutoffStatus !== "allowed") {
			return { status: "refused", refusal: cutoffStatus === "budget" ? "budgetSpent" : "paused" }
		}
	}

	// the start gate, the estimate or the least that leaves the finding pass the minimum estimate
	const startCents =
		(await inspectionPayer(ownerId)) === "customer"
			? INSPECTION_RECORDING_RESERVATION_CENTS
			: toInspectionStartCents(inspectionKind, estimateCents)
	const unreservedCents = await loadUnreservedBudgetCents(ownerId)
	if (unreservedCents < startCents) {
		return { status: "refused", refusal: "short", shortCents: startCents - unreservedCents }
	}
	return null
}

/**
 * Inserts an Inspection's running row, or returns the Inspection under way that the one-running index holds it to.
 */
export async function insertRunningInspection(
	runningInspectionRow: RunningInspectionRow,
	handle: DbHandle = db,
): Promise<{ inspectionId: string; isAlreadyUnderWay: boolean }> {
	// the insert, which the partial unique index on a Topic's running row turns into nothing if one is under way
	const [insertedRow] = await handle
		.insert(inspections)
		.values({
			...runningInspectionRow,
			...(await inspectionBillingPin(runningInspectionRow.ownerId, handle)),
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
	return insertRunningInspection(runningInspectionRow, handle)
}

// The workflow manages a combined limit. Only the platform portion goes into its monthly spend reservation.
async function holdInspectionSpend(
	{ inspectionId, ownerId, inspectionKind, estimateCents, readMode }: StartedInspection,
	reservationId: string,
): Promise<{ reservedCents: number; reservation: Awaited<ReturnType<typeof reserveWholeUserSpend>> }> {
	const availableCents = await loadUnreservedBudgetCents(ownerId)
	const minimum = toInspectionStartCents(inspectionKind, estimateCents)
	// Fund the changed selection and rechecks without holding the whole monthly fund for a small incremental read.
	const full = toInspectionReservationCents(inspectionKind)
	const maximum = readMode === "incremental" ? Math.min(full, minimum + estimateCents) : full
	const media = INSPECTION_RECORDING_RESERVATION_CENTS
	const customerHold = await reserveInspectionModels(inspectionId, ownerId, maximum - media, minimum - media)
	const platformHold = customerHold === null ? Math.min(maximum, availableCents) : media
	const reservedCents = platformHold + (customerHold ?? 0)
	const reservation =
		customerHold !== 0 && availableCents >= (customerHold === null ? minimum : media)
			? await reserveWholeUserSpend({
					userId: ownerId,
					kind: "inspection",
					reservationId,
					maxDollars: platformHold / 100,
				})
			: "rejected"
	return { reservedCents, reservation }
}

/**
 * Reserves a started Inspection's spend and starts its workflow. A rejected reservation marks the row failed and is
 * refused as short, and a workflow that does not start marks the row failed and releases the reservation.
 */
export async function reserveAndStartInspection({
	inspectionId,
	topicId,
	ownerId,
	inspectionKind,
	estimateCents,
	readMode,
}: StartedInspection): Promise<InspectionStartResult> {
	// the lower of the kind's reservation and what the owner has left unreserved, held under the workflow's id
	const reservationId = toInspectionWorkflowId(inspectionId)
	let reservedCents: number
	let reservation: Awaited<ReturnType<typeof reserveWholeUserSpend>>
	try {
		const hold = await holdInspectionSpend(
			{ inspectionId, topicId, ownerId, inspectionKind, estimateCents, readMode },
			reservationId,
		)
		reservedCents = hold.reservedCents
		reservation = hold.reservation
	} catch (error) {
		// A failed Redis response can arrive after Redis acquired the reservation.
		reportError(error, "inspection", { inspectionId })
		return failUnstartedInspection({ inspectionId, topicId, ownerId, failureReason: "reservationRejected" })
	}

	// a reservation that another paid action took first fails the row, with the cents now short
	if (reservation === "rejected") {
		await failInspection({ inspectionId, topicId, failureReason: "reservationRejected" })
		const shortCents =
			toInspectionStartCents(inspectionKind, estimateCents) - (await loadUnreservedBudgetCents(ownerId))
		return { status: "refused", refusal: "short", ...(shortCents > 0 ? { shortCents } : {}) }
	}

	// the workflow. one that does not start fails the row and releases the reservation
	try {
		await startInspectionWorkflow({ inspectionId, reservedCents })
	} catch (error) {
		reportError(error, "inspection", { inspectionId })
		// A deadline can hide a successful start. Keep its reservation until Temporal confirms the id is absent.
		let workflowStatus: string | null
		try {
			workflowStatus = await readWorkflowStatus(reservationId)
		} catch (statusError) {
			// The reaper reconciles the row once Temporal answers again.
			reportError(statusError, "inspection", { inspectionId })
			return { status: "unavailable" }
		}
		if (workflowStatus === null) {
			// A timed-out start may still reach Temporal after this lookup. Let the reaper reconcile it.
			if (isTemporalTransportFailure(error)) {
				return { status: "unavailable" }
			}
			return failUnstartedInspection({ inspectionId, topicId, ownerId, failureReason: "workflowStartFailed" })
		}
	}

	// the Topic's status read shows the new Inspection on the next poll
	await clearStatusReads("inspection", topicId)
	return { status: "started", inspectionId }
}

// Neither cleanup depends on the other. Report each failure and let the reaper recover an unwritten row.
async function failUnstartedInspection({
	inspectionId,
	topicId,
	ownerId,
	failureReason,
}: Pick<StartedInspection, "inspectionId" | "topicId" | "ownerId"> & {
	failureReason: InspectionFailureReason
}): Promise<InspectionStartResult> {
	const results = await Promise.allSettled([
		failInspection({ inspectionId, topicId, failureReason }),
		releaseUserSpendReservation({ userId: ownerId, reservationId: toInspectionWorkflowId(inspectionId) }),
	])
	for (const result of results) {
		if (result.status === "rejected") {
			reportError(result.reason, "inspection", { inspectionId })
		}
	}
	return { status: "unavailable" }
}

/**
 * Starts an Inspection's workflow on its queue under its own id, which a second start of one row finds already started.
 */
export async function startInspectionWorkflow(workflowInput: InspectionWorkflowInput): Promise<void> {
	await startWorkflowOnce({
		workflow: INSPECTION_WORKFLOW,
		taskQueue: INSPECTION_TASK_QUEUE,
		workflowId: toInspectionWorkflowId(workflowInput.inspectionId),
		args: [workflowInput],
	})
}

/**
 * Whether an admin's pause of podcast episode recording, of topic videos, or of speech stops every Inspection's start.
 */
export async function isInspectionSwitchedOff(): Promise<boolean> {
	const { isPodcastEpisodeRecordingPaused, isTopicVideoRenderingPaused } = await loadSpendControlSettings()
	return isPodcastEpisodeRecordingPaused || isTopicVideoRenderingPaused || podcastEpisodeSpeechModel() === null
}

// the id of the Topic's Inspection under way, if one is
async function loadUnderWayInspectionId(topicId: string, handle: DbHandle = db): Promise<string | null> {
	const [underWayRow] = await handle
		.select({ inspectionId: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "running")))
	return underWayRow?.inspectionId ?? null
}

// whether the default branch is at the last succeeded Inspection's commit with the module paths it read, unless its
// pass stopped at its Budget or its step limit. a commit that cannot be read is left to the pin, which pauses for it
async function isUnchangedCommit({
	inspectionRepository,
	reader,
}: {
	inspectionRepository: typeof inspectionRepositories.$inferSelect
	reader: RepositoryReader
}): Promise<boolean> {
	// the last succeeded Inspection
	const [lastSucceeded] = await db
		.select({
			commitSha: inspections.commitSha,
			modulePaths: pinnedModulePaths,
			isPassStoppedAtBudget: inspections.isPassStoppedAtBudget,
		})
		.from(inspections)
		.where(and(eq(inspections.topicId, inspectionRepository.topicId), eq(inspections.status, "succeeded")))
		.orderBy(desc(inspections.startedAt))
		.limit(1)

	// none, a pass that stopped at a limit, and other module paths all read something new
	if (
		!lastSucceeded?.commitSha ||
		lastSucceeded.isPassStoppedAtBudget ||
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
 * Marks an Inspection failed with its reason, keeping the stage it reached, and clears the Topic's status read.
 */
export async function failInspection({
	inspectionId,
	topicId,
	failureReason,
}: {
	inspectionId: string
	topicId: string
	failureReason: InspectionFailureReason
}): Promise<void> {
	await db
		.update(inspections)
		.set({ status: "failed", failureReason })
		.where(and(eq(inspections.status, "running"), eq(inspections.id, inspectionId)))
	await clearStatusReads("inspection", topicId)
}

function matchesReadQuote(
	row: typeof inspectionRepositories.$inferSelect,
	quote: InspectionReadQuote,
	userId: string | null,
): boolean {
	return (
		quote.topicId === row.topicId &&
		quote.ownerId === row.ownerId &&
		(!quote.ownerFull || row.ownerId === userId) &&
		quote.selection === toModulePathsHash(row.modulePaths) &&
		quote.baseline === row.inspectedCommitSha
	)
}
