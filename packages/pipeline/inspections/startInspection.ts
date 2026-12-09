import { type InspectionKind, isInspectionEnabled } from "@carlnotes/contracts/enums"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionStartRefusal,
	type InspectionTrigger,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import { type DbHandle, db } from "@carlnotes/db"
import { hasInspectionPlan, loadMonthlyBudgetCutoffStatus } from "@carlnotes/db/authorization"
import { canFundFreePublicInspection, loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { inspectionBillingPin, inspectionPayer } from "@carlnotes/db/inspectionExecution"
import { authorizedRepositoryColumns, pinnedModulePaths, protectedModules } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"
import { podcastEpisodeSpeechModel } from "@carlnotes/server/podcastEpisodeSettings"
import { and, desc, eq, sql } from "drizzle-orm"
import { reserveAndStartInspection } from "./dispatchInspection"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import { toModulePathsHash } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import type { RepositoryReader } from "./repositoryReader"

// why a start is refused: a start refusal, or an admin's pause of recording, of topic videos, or of speech, which the
// api reports as paused with its own status
export type InspectionStartRefusalKind = InspectionStartRefusal | "switchedOff"

// a refused start, with the cents short if the start gate refused it
export type InspectionStartRefused = {
	status: "refused"
	refusal: InspectionStartRefusalKind
	shortCents?: number
	usesFreePublicInspectionAllowance?: boolean
}

// a start's result: the Inspection it started, the one already under way, a refusal, or a workflow that could not start
export type InspectionStartResult =
	| { status: "started"; inspectionId: string }
	| { status: "underWay"; inspectionId: string }
	| { status: "unavailable" }
	| InspectionStartRefused

// what the refusals read of a start: the billed owner, the trigger, the kind and its estimate, the Inspection Repository's
// pause, and, for a manual start, whether the default branch and the module paths are the last succeeded Inspection's
export type InspectionStartCheck = {
	usesFreePublicInspectionAllowance?: boolean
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
	usesFreePublicInspectionAllowance?: boolean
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
 * refusals, the running row, the reservation, and the workflow. Paid inspections bill the Topic’s owner. The platform funds the free monthly read.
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
		usesFreePublicInspectionAllowance: inspectionRepository.usesFreePublicInspectionAllowance,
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
			current.usesFreePublicInspectionAllowance !== inspectionRepository.usesFreePublicInspectionAllowance ||
			(quote &&
				(!matchesReadQuote(current, quote, startedByUserId) || !(await matchesPayer(current, quote, transaction))))
		) {
			return null
		}
		if (
			current.usesFreePublicInspectionAllowance &&
			!(await canFundFreePublicInspection(toInspectionStartCents(current.inspectionKind, estimateCents), transaction))
		) {
			return "daily" as const
		}
		return insertRunningInspection(
			{
				topicId,
				ownerId: inspectionRepository.ownerId,
				inspectionKind: inspectionRepository.inspectionKind,
				usesFreePublicInspectionAllowance: inspectionRepository.usesFreePublicInspectionAllowance,
				trigger,
				startedByUserId,
				repositoryVisibility: inspectionRepository.repositoryVisibility,
				githubOwner: inspectionRepository.githubOwner,
				modulePaths: current.modulePaths,
				readEstimateCents: estimateCents,
				...quotedFields(quote),
			},
			transaction,
		)
	})
	if (insertedInspection === "daily") {
		return { status: "refused", refusal: "paused" }
	}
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
		usesFreePublicInspectionAllowance: inspectionRepository.usesFreePublicInspectionAllowance,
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
	usesFreePublicInspectionAllowance,
	ownerId,
	trigger,
	inspectionKind,
	estimateCents,
	isRepositoryPaused,
	loadIsUnchanged,
}: InspectionStartCheck): Promise<InspectionStartRefused | null> {
	if (!isInspectionEnabled(inspectionKind)) {
		return { status: "refused", refusal: "switchedOff" }
	}
	// an owner whose plan inspects no repository, and a paused Inspection Repository
	if (
		usesFreePublicInspectionAllowance
			? inspectionKind !== "quality" || trigger === "manual"
			: !(await hasInspectionPlan(ownerId, "execution", repositoryId, inspectionKind))
	) {
		return {
			status: "refused",
			refusal: "planWithoutInspections",
			...(usesFreePublicInspectionAllowance ? { usesFreePublicInspectionAllowance } : {}),
		}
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

	if (usesFreePublicInspectionAllowance) {
		return (await canFundFreePublicInspection(toInspectionStartCents(inspectionKind, estimateCents)))
			? null
			: { status: "refused", refusal: "paused" }
	}
	return paidStartRefusal(ownerId, trigger, inspectionKind, estimateCents)
}
async function paidStartRefusal(
	ownerId: string,
	trigger: InspectionTrigger,
	inspectionKind: InspectionKind,
	estimateCents: number,
): Promise<InspectionStartRefused | null> {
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
			...(runningInspectionRow.usesFreePublicInspectionAllowance
				? {
						readEstimateCents: toInspectionStartCents(
							runningInspectionRow.inspectionKind,
							runningInspectionRow.readEstimateCents ?? 0,
						),
					}
				: {}),
			...(await inspectionBillingPin(
				runningInspectionRow.ownerId,
				handle,
				runningInspectionRow.inspectionKind,
				runningInspectionRow.usesFreePublicInspectionAllowance,
			)),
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

async function matchesPayer(
	row: { usesFreePublicInspectionAllowance: boolean; ownerId: string },
	quote: InspectionReadQuote,
	handle: DbHandle,
): Promise<boolean> {
	return (
		(row.usesFreePublicInspectionAllowance ? "platform" : await inspectionPayer(row.ownerId, handle)) === quote.payer
	)
}
