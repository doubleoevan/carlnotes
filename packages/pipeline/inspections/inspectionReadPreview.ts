import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import type { InspectionReadPreviewInput } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { eq } from "drizzle-orm"
import { INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS, INSPECTION_READ_PREVIEW_TIMEOUT_MS } from "../stageTimeouts"
import { runInspectionReadPreviewWorkflow } from "../temporalClient"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { planInspectionRead } from "./inspectionReadEvidence"
import { limitInspectionMap } from "./inspectionRepositoryMap"
import { inspectionPolicyKey, inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { measureRepository } from "./measureRepository"
import type { RepositoryMetadata, RepositoryReader } from "./repositoryReader"

export type InspectionReadQuote = {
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
 */
export async function previewInspectionRead(
	topicId: string,
	userId: string | null,
	ownerFull: boolean,
): Promise<InspectionReadQuote | null> {
	return (await previewInspectionReadOptions(topicId, userId, { ownerFull }))?.quote ?? null
}

/**
 * Describes a preview of the next read and a full read on one snapshot. Only the owner can request a full read.
 */
type InspectionReadOptions = { ownerFull: boolean; includeFullInspection?: boolean }
export type InspectionQuotes = { quote: InspectionReadQuote; fullInspection?: InspectionReadQuote }
const pendingPreviews = new Map<string, Promise<InspectionQuotes | null>>()

// the largest selection that the api and the sweep read themselves to estimate a read.
// the inspections worker has the memory and the cores to read a larger selection and estimates that read
const LOCAL_READ_PREVIEW_LIMIT_BYTES = 50_000_000

/**
 * Estimates a Topic's next read in this process no matter how large the selection is. The signal stops the source read.
 */
export function previewInspectionReadHere(
	{ topicId, userId, ...readOptions }: InspectionReadPreviewInput,
	signal?: AbortSignal,
): Promise<InspectionQuotes | null> {
	return calculateInspectionReadOptions(topicId, userId, readOptions, true, signal)
}

// Share only concurrent estimates for the same caller and options. Confirmations always recheck the commit.
export async function previewInspectionReadOptions(
	topicId: string,
	userId: string | null,
	options: InspectionReadOptions,
): Promise<InspectionQuotes | null> {
	// reuse a preview already in progress
	const key = JSON.stringify([topicId, userId, options.ownerFull, !!options.includeFullInspection])
	const pending = pendingPreviews.get(key)
	if (pending) {
		return pending
	}
	// limit concurrent previews
	if (pendingPreviews.size >= 4) {
		throw new Error("Inspection estimates are busy")
	}

	// Release the slot on success, failure or loss of repository access.
	const preview = calculateInspectionReadOptions(topicId, userId, options, false).finally(() =>
		pendingPreviews.delete(key),
	)
	pendingPreviews.set(key, preview)
	return preview
}

// estimate the read here, or on the inspections worker if the selection is too large for this process to read
async function calculateInspectionReadOptions(
	topicId: string,
	userId: string | null,
	{ ownerFull, includeFullInspection = false }: InspectionReadOptions,
	isLargeSelectionReadHere: boolean,
	signal?: AbortSignal,
): Promise<InspectionQuotes | null> {
	// a Topic that cannot be inspected has no quote
	const previewRepository = await loadPreviewRepository(topicId, userId, ownerFull)
	if (!previewRepository) {
		return null
	}

	// measure the selection from the tree listing and the workspace manifests. the measure reads no file of the selection
	const isEstimatedOnWorker =
		!isLargeSelectionReadHere &&
		(await measureRepository(previewRepository)).inspectableBytes > LOCAL_READ_PREVIEW_LIMIT_BYTES
	if (!isEstimatedOnWorker) {
		return estimateInspectionRead(previewRepository, userId, { ownerFull, includeFullInspection }, signal)
	}

	// a person's request waits a short time for the worker. a scheduled preview waits for the whole preview
	const waitMs = userId ? INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS : INSPECTION_READ_PREVIEW_TIMEOUT_MS
	return runInspectionReadPreviewWorkflow({ topicId, userId, ownerFull, includeFullInspection }, waitMs)
}

// the repository of a Topic that can be inspected, at the commit of its default branch, with the repository row's
// fields that an estimate reads
type PreviewRepository = Pick<
	typeof inspectionRepositories.$inferSelect,
	"topicId" | "inspectionKind" | "inspectionModel" | "modulePaths" | "ownerId"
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
	if (!row || row.pausedAt || (ownerFull && row.ownerId !== userId)) {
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
	const repositoryRowFields = { inspectionKind, inspectionModel, modulePaths, ownerId, baseline: inspectedCommitSha }
	return { topicId, reader, repository, commitSha, ...repositoryRowFields }
}

// read the selection and estimate the next read. estimate a full read as well if asked
async function estimateInspectionRead(
	{ topicId, reader, repository, commitSha, ...repositoryRowFields }: PreviewRepository,
	userId: string | null,
	{ ownerFull, includeFullInspection }: Required<InspectionReadOptions>,
	signal?: AbortSignal,
): Promise<InspectionQuotes | null> {
	// read the snapshot files
	const { inspectionKind, inspectionModel, modulePaths, ownerId, baseline } = repositoryRowFields
	const readSource = { reader, topicId, repository, commitSha, modulePaths, inspectionKind }
	const snapshotFiles = await readInspectionSnapshot(readSource)

	// plan the read that the finding pass would make
	const plan = await planInspectionRead({
		reader,
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
		ownerFull: false,
		snapshotFiles,
		signal,
	})
	const { mode, changedBytes, totalBytes, reasons, paths } = plan.decision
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
	const offerFullInspection = includeFullInspection && !ownerFull && userId === ownerId
	const fullEstimate =
		inspectionKind === "upgrades" || mode === "full" || ownerFull || offerFullInspection
			? ((await estimateReadCostCents("full", totalBytes, snapshotFiles)) ?? toTopicDefaultEstimateCents(totalBytes))
			: null
	// Estimate the incremental selection with the same excerpts and rulebook as the finder.
	const includedFiles =
		!ownerFull && mode === "incremental" && inspectionKind !== "upgrades"
			? selectInspectionSnapshotFiles(snapshotFiles, paths, inspectionKind, plan.decision.excerpts)
			: undefined
	// Estimate only the source visible in this selection.
	const includedBytes = includedFiles
		? [...includedFiles.values()].reduce((byteCount, fileText) => byteCount + Buffer.byteLength(fileText), 0)
		: totalBytes
	const incrementalEstimateCents = includedFiles
		? await estimateReadCostCents("incremental", includedBytes, includedFiles)
		: null
	// Sign the maximum hold even when the current balance can fund only part of it.
	function toQuote(forceFull: boolean): InspectionReadQuote {
		const readMode = forceFull ? "full" : mode
		// estimate the selected read mode
		const estimateCents =
			(inspectionKind === "upgrades" || readMode === "full") && fullEstimate !== null
				? fullEstimate
				: (incrementalEstimateCents ?? toTopicDefaultEstimateCents(includedBytes))
		const reservedCents = toInspectionReservationCents(inspectionKind, estimateCents, readMode)
		const platformHoldCents =
			plan.inspectionPayer === "customer" ? INSPECTION_RECORDING_RESERVATION_CENTS : reservedCents
		return {
			policyKey: inspectionPolicyKey(inspectionKind),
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
