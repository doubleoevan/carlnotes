import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import type { InspectionReadPreviewInput } from "@carlnotes/contracts/inspectionWork"
import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns, isInspectionBlocked } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { eq } from "drizzle-orm"
import {
	INSPECTION_READ_PREVIEW_POLL_WAIT_MS,
	INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS,
	INSPECTION_READ_PREVIEW_TIMEOUT_MS,
} from "../stageTimeouts"
import { ReadPreviewWaitEndedError, runInspectionReadPreviewWorkflow } from "../temporalClient"
import { splitDesignerFiles } from "./dotnetTreeRules"
import { estimateFileNotes } from "./estimateFileNotes"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { planInspectionRead, shouldUseFileNotes } from "./inspectionReadEvidence"
import { limitInspectionMap } from "./inspectionRepositoryMap"
import { inspectionPolicyKey, inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { readInspectionSnapshot, toModulePathsHash } from "./inspectionSnapshot"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { InspectionSourceReaderOptions } from "./inspectionSourceReader"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { measureRepository } from "./measureRepository"
import type { RepositoryMetadata, RepositoryReader } from "./repositoryReader"
import { loadReadBillingIdentity, loadReadQuotes, saveReadQuotes, toReadQuotesKey } from "./storedReadQuotes"

export type InspectionReadQuote = {
	inspectionModel: PreviewRepository["inspectionModel"]
	policyKey?: string
	topicId: string
	ownerId: string
	ownerFull: boolean
	// identify the snapshot and read mode
	mode: "full" | "incremental"
	selection: string
	commitSha: string
	alias: string
	// quote the cost and funding split
	estimateCents: number
	payer: "customer" | "platform"
	platformHoldCents: number
	customerHoldCents: number
	// explain the byte estimate and baseline
	changedBytes: number
	totalBytes: number
	reasons: string[]
	baseline: string | null
}

/**
 * Previews real evidence without buying model work. Never trusts browser-provided costs, paths or a webhook diff.
 * A person's start reuses the quote it confirms and waits a few seconds at most for any other quote.
 */
export async function previewInspectionRead(
	topicId: string,
	userId: string | null,
	ownerFull: boolean,
): Promise<InspectionReadQuote | null> {
	// the sweep waits for the whole preview
	const inspectionQuotes = await previewInspectionReadOptions(topicId, userId, {
		ownerFull,
		includeFullInspection: userId !== null,
		pendingWait: userId === null ? undefined : "final",
	})
	return inspectionQuotes === "pending" ? null : (inspectionQuotes?.quote ?? null)
}

/**
 * Describes a preview of the next read and a full read on one snapshot. Only the owner can request a full read.
 */
type InspectionReadOptions = { ownerFull: boolean; includeFullInspection?: boolean }
export type InspectionQuotes = { quote: InspectionReadQuote; fullInspection?: InspectionReadQuote }

// the largest selection that the sweep reads itself and that the read preview queue takes. the inspections worker reads
// a larger selection in one of the slots of its finding passes
const SMALL_SELECTION_LIMIT_BYTES = 50_000_000

// the sweep's own reads run one at a time, because its job has the memory for one selection
const runOneSweepRead = createConcurrencyLimiter(1)

// the source reader's limits for a read of the sweep. 50 MB of source take about a third of the seconds and half of the
// memory on one CPU. a crafted repository cannot use up the job's memory
const SWEEP_READER_LIMITS = { timeLimitMs: 45_000, memoryLimitBytes: 512 * 1024 * 1024 }

/**
 * Previews a Topic's next read. A person's preview runs on the inspections worker, so the api never holds a
 * repository's files. A client that polls gets "pending" while the preview runs. The sweep reads a small selection in
 * its own process.
 */
export async function previewInspectionReadOptions(
	topicId: string,
	userId: string | null,
	{ ownerFull, includeFullInspection = false, pendingWait }: InspectionReadOptions & { pendingWait?: PendingWait },
): Promise<InspectionQuotes | "pending" | null> {
	// a Topic that cannot be inspected has no quote
	const previewRepository = await loadPreviewRepository(topicId, userId, ownerFull)
	if (!previewRepository) {
		return null
	}
	try {
		// reuse the quotes that this person already has for the same commit, selection, payer and model
		const storedQuotes = userId ? await loadStoredQuotes(previewRepository, userId, ownerFull) : null
		if (storedQuotes) {
			return storedQuotes
		}

		// read a small selection here for the sweep. a person's preview goes by the size the repository last had, because
		// a poll never lists the repository's files
		const selectionBytes = userId
			? previewRepository.inspectableBytes
			: (await measureRepository(previewRepository)).inspectableBytes
		const isSmallSelection = selectionBytes <= SMALL_SELECTION_LIMIT_BYTES
		const readOptions = { ownerFull, includeFullInspection }
		if (!userId && isSmallSelection) {
			return await runOneSweepRead(() =>
				estimateInspectionRead(previewRepository, userId, readOptions, SWEEP_READER_LIMITS),
			)
		}

		// run or join the preview on the worker for as long as this caller can wait
		const previewInput = { topicId, userId, ...readOptions, isSmallSelection }
		return (
			(await runInspectionReadPreviewWorkflow(previewInput, toPreviewWaitMs(userId, pendingWait))) ??
			defaultReadQuote(previewRepository, ownerFull)
		)
	} catch (error) {
		// a preview that still runs is pending for a client that polls. any other failure has the kind's default quote
		return error instanceof ReadPreviewWaitEndedError && pendingWait === "poll"
			? "pending"
			: defaultReadQuote(previewRepository, ownerFull)
	}
}

// return how long a caller waits for a preview: the sweep for the whole preview, a client that polls for a few seconds,
// and an app that does not poll for as long as a request can last
function toPreviewWaitMs(userId: string | null, pendingWait: PendingWait | undefined): number {
	if (!userId) {
		return INSPECTION_READ_PREVIEW_TIMEOUT_MS
	}
	return pendingWait ? INSPECTION_READ_PREVIEW_POLL_WAIT_MS : INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS
}

// load a person's stored quotes for a read. the quotes of a next read hold the owner's full read too
async function loadStoredQuotes(
	previewRepository: PreviewRepository,
	userId: string,
	ownerFull: boolean,
): Promise<InspectionQuotes | null> {
	const nextReadQuotes = await loadReadQuotes(await toReadQuotesKey(previewRepository, userId, false))
	if (!ownerFull) {
		return nextReadQuotes
	}

	// the full read's own quotes, if no next read was quoted
	return nextReadQuotes?.fullInspection
		? { quote: nextReadQuotes.fullInspection }
		: loadReadQuotes(await toReadQuotesKey(previewRepository, userId, true))
}

/**
 * Estimates a Topic's next read in this process no matter how large the selection is, and stores a person's quotes for
 * their next request and the start that confirms them. The signal stops the source read.
 */
export async function previewInspectionReadHere(
	{ topicId, userId, ownerFull, includeFullInspection = false }: InspectionReadPreviewInput,
	signal?: AbortSignal,
): Promise<InspectionQuotes | null> {
	// a Topic that cannot be inspected has no quote
	const previewRepository = await loadPreviewRepository(topicId, userId, ownerFull)
	if (!previewRepository) {
		return null
	}

	// estimate the read, and store a person's quotes for the start
	try {
		const readOptions = { ownerFull, includeFullInspection }
		const inspectionQuotes = await estimateInspectionRead(previewRepository, userId, readOptions, { signal })
		if (userId && inspectionQuotes) {
			await saveReadQuotes(await toReadQuotesKey(previewRepository, userId, ownerFull), inspectionQuotes)
		}
		return inspectionQuotes
	} catch (error) {
		// Propagate cancellation and recover a failed estimate.
		if (signal?.aborted) {
			throw error
		}
		return defaultReadQuote(previewRepository, ownerFull)
	}
}

// the repository of a Topic that can be inspected, at the commit of its default branch, with the repository row's
// fields that an estimate reads
export type PreviewRepository = Pick<
	typeof inspectionRepositories.$inferSelect,
	"inspectableBytes" | "topicId" | "inspectionKind" | "inspectionModel" | "modulePaths" | "ownerId"
> & { reader: RepositoryReader; repository: RepositoryMetadata; commitSha: string; baseline: string | null }

// load the Topic's repository row, the reader, GitHub's metadata of the repository and its default branch's commit.
// return null if the Topic cannot be inspected or the user may not ask for a full read
async function loadPreviewRepository(
	topicId: string,
	userId: string | null,
	ownerFull: boolean,
): Promise<PreviewRepository | null> {
	// read the authorized repository
	const [row] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	// reject missing or paused repositories and unauthorized full reads
	if (!row || isInspectionBlocked(row) || (ownerFull && row.ownerId !== userId)) {
		return null
	}
	const { inspectionKind, inspectionModel, githubRepositoryId, modulePaths, ownerId, inspectedCommitSha } = row
	// read current repository metadata
	const reader = await inspectionRepositoryReader(topicId)
	const repository = await reader.readRepositoryById(githubRepositoryId)
	// check archive status and repository identity
	if (
		repository.isArchived ||
		repository.githubRepositoryId !== githubRepositoryId ||
		(repository.visibility !== "public" && reader.installedRepositoryId !== githubRepositoryId)
	) {
		return null
	}

	// resolve the commit of the default branch
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const repositoryRowFields = {
		inspectableBytes: row.inspectableBytes,
		inspectionKind,
		inspectionModel,
		modulePaths,
		ownerId,
		baseline: inspectedCommitSha,
	}
	return { topicId, reader, repository, commitSha, ...repositoryRowFields }
}

// Keep the authorized commit, provider and selection pinned when an estimate cannot load.
async function defaultReadQuote(repository: PreviewRepository, ownerFull: boolean): Promise<InspectionQuotes> {
	const { inspectionKind, inspectionModel, ownerId, topicId, modulePaths, commitSha, baseline } = repository
	const totalBytes = Math.max(1, repository.inspectableBytes)
	const { inspectionPayer, inspectionModelAlias } = await loadReadBillingIdentity(repository)
	// Use the kind's full-read constants when change evidence is unavailable.
	const estimateCents = toDefaultInspectionEstimateCents({
		inspectionKind,
		inspectionModel,
		inspectableBytes: totalBytes,
		defaultInspectionModel: defaultInspectionModel(),
	})
	const reserved = toInspectionReservationCents(inspectionKind, estimateCents, "full")
	const platformHoldCents = inspectionPayer === "customer" ? INSPECTION_RECORDING_RESERVATION_CENTS : reserved
	return {
		quote: {
			inspectionModel,
			topicId,
			ownerFull,
			ownerId,
			commitSha,
			baseline,
			alias: inspectionModelAlias,
			payer: inspectionPayer,
			mode: "full",
			policyKey: inspectionPolicyKey(inspectionKind),
			selection: toModulePathsHash(modulePaths, inspectionKind),
			estimateCents,
			platformHoldCents,
			customerHoldCents: reserved - platformHoldCents,
			changedBytes: totalBytes,
			totalBytes,
			reasons: ["coverage"],
		},
	}
}

// read the selection and estimate the next read. estimate a full read as well if asked
async function estimateInspectionRead(
	{ topicId, reader, repository, commitSha, ...repositoryRowFields }: PreviewRepository,
	userId: string | null,
	{ ownerFull, includeFullInspection }: Required<InspectionReadOptions>,
	readerOptions: Pick<InspectionSourceReaderOptions, "signal" | "timeLimitMs" | "memoryLimitBytes">,
): Promise<InspectionQuotes | null> {
	// read the snapshot files
	const { inspectionKind, inspectionModel, modulePaths, ownerId, baseline } = repositoryRowFields
	const readSource = { reader, topicId, repository, commitSha, modulePaths, inspectionKind }
	const { snapshotFiles, designerFiles } = splitDesignerFiles(await readInspectionSnapshot(readSource))

	// plan the read that the finding pass would make
	const plan = await planInspectionRead({
		pinnedInspectionModel: inspectionModel,
		reader,
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
		ownerFull: false,
		snapshotFiles,
		designerFiles,
		...readerOptions,
	})
	const { mode, changedBytes, totalBytes, reasons, paths } = plan.decision
	// Keep today's estimate for subject sessions and price only qualified note reuse.
	const offerFullInspection = includeFullInspection && !ownerFull && userId === ownerId
	const needsFullEstimate = ownerFull || offerFullInspection || mode === "full"
	const useNotes = shouldUseFileNotes(plan, mode)
	const estimateNotes = shouldUseFileNotes(plan, needsFullEstimate ? "full" : mode)
		? await estimateFileNotes({ topicId, ownerId, repository, inspectionKind, inspectionModel }, plan, snapshotFiles)
		: undefined
	// Project the same evidence used by the finder. Without scanner data, the estimate covers the full fallback.
	const estimateReadCostCents = async (
		readMode: "full" | "incremental",
		readBytes: number,
		selectionFiles: Map<string, string>,
	): Promise<number | null> => {
		const repositoryMap = readMode === "full" ? plan.map : limitInspectionMap(plan.map, selectionFiles)
		const candidatesBySubject = await estimateCandidates(inspectionKind, selectionFiles, plan)
		const bytesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile.bytes]))
		const scopeBytes: Record<string, number> = {}
		// Rebuild applicability on the mode's evidence, including the fallback from an empty scan.
		for (const inspectionSubject of INSPECTION_KINDS[inspectionKind].subjects) {
			const subjectPaths = inspectionSubjectPaths({
				subject: inspectionSubject,
				files: selectionFiles,
				map: repositoryMap,
				candidates: candidatesBySubject ? candidatesBySubject.get(inspectionSubject) : null,
			})
			scopeBytes[inspectionSubject] = [...subjectPaths].reduce(
				(byteCount, filePath) => byteCount + (bytesByPath.get(filePath) ?? 0),
				0,
			)
		}
		return loadInspectionEstimateCents(topicId, db, {
			inspectionModel,
			mode: readMode,
			bytes: readBytes,
			alias: plan.aiModelAlias,
			scopeBytes,
		})
	}
	// the default estimate of a byte count on the Topic's model, for a Topic with no comparable read
	const toTopicDefaultEstimateCents = (inspectableBytes: number): number =>
		toDefaultInspectionEstimateCents({
			inspectionKind,
			inspectableBytes,
			inspectionModel,
			defaultInspectionModel: defaultInspectionModel(),
		})
	// The estimate covers every included file. Rechecks keep their own reservation even when the changed set is empty.
	const fullEstimateCents =
		(!useNotes && inspectionKind === "upgrades") || (!estimateNotes && needsFullEstimate)
			? ((await estimateReadCostCents("full", totalBytes, snapshotFiles)) ?? toTopicDefaultEstimateCents(totalBytes))
			: null
	// Estimate the incremental selection with the same excerpts and rulebook as the finder.
	const includedFiles =
		!useNotes && !ownerFull && mode === "incremental" && inspectionKind !== "upgrades"
			? selectInspectionSnapshotFiles(snapshotFiles, paths, inspectionKind, plan.decision.excerpts)
			: undefined
	// Estimate only the source visible in this selection.
	const includedBytes = includedFiles
		? [...includedFiles.values()].reduce((byteCount, fileText) => byteCount + Buffer.byteLength(fileText), 0)
		: totalBytes
	const incrementalEstimateCents = includedFiles
		? await estimateReadCostCents("incremental", includedBytes, includedFiles)
		: null
	// Include the full reservation in each quote.
	function toQuote(forceFull: boolean): InspectionReadQuote {
		const readMode = forceFull ? "full" : mode
		// estimate the selected read mode
		const estimateCents =
			estimateNotes && shouldUseFileNotes(plan, readMode)
				? estimateNotes(readMode === "full")
				: (inspectionKind === "upgrades" || readMode === "full") && fullEstimateCents !== null
					? fullEstimateCents
					: (incrementalEstimateCents ?? toTopicDefaultEstimateCents(includedBytes))
		// Preserve the recording reserve for customer keys.
		const reservedCents = toInspectionReservationCents(inspectionKind, estimateCents, readMode)
		const platformHoldCents =
			plan.inspectionPayer === "customer" ? INSPECTION_RECORDING_RESERVATION_CENTS : reservedCents
		return {
			policyKey: inspectionPolicyKey(inspectionKind),
			inspectionModel,
			payer: plan.inspectionPayer,
			platformHoldCents,
			customerHoldCents: reservedCents - platformHoldCents,
			topicId,
			ownerId,
			ownerFull: forceFull,
			mode: readMode,
			commitSha,
			estimateCents,
			reasons: forceFull ? ["owner", ...reasons] : reasons,
			changedBytes,
			totalBytes,
			selection: plan.selection,
			alias: plan.aiModelAlias,
			baseline,
		}
	}
	return { quote: toQuote(ownerFull), fullInspection: offerFullInspection ? toQuote(true) : undefined }
}

// Only subjects with scanner-dependent coverage need candidates for an estimate.
async function estimateCandidates(
	inspectionKind: keyof typeof INSPECTION_KINDS,
	selectionFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
): Promise<Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined> {
	if (inspectionKind === "performance" || inspectionKind === "security") {
		return collectInspectionFindingCandidates({
			findingPass: toFindingPass(inspectionKind),
			snapshotFiles: selectionFiles,
			sourceRead,
		}).catch(() => undefined)
	}
}
