import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { eq } from "drizzle-orm"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { planInspectionRead } from "./inspectionReadEvidence"
import { buildInspectionMap, type InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { inspectionPolicyKey, inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"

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

/** Preview real evidence without buying model work. Do not trust browser-provided costs, paths or a webhook diff. */
export async function previewInspectionRead(
	topicId: string,
	userId: string | null,
	ownerFull: boolean,
): Promise<InspectionReadQuote | null> {
	return (await previewInspectionReadOptions(topicId, userId, { ownerFull }))?.quote ?? null
}

/** Price both choices against one repository snapshot. Only the owner can request a full scan on demand. */
type InspectionReadOptions = { ownerFull: boolean; includeFullInspection?: boolean }
type InspectionQuotes = { quote: InspectionReadQuote; fullInspection?: InspectionReadQuote }
const pendingPreviews = new Map<string, Promise<InspectionQuotes | null>>()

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
	const preview = calculateInspectionReadOptions(topicId, userId, options).finally(() => pendingPreviews.delete(key))
	pendingPreviews.set(key, preview)
	return preview
}

async function calculateInspectionReadOptions(
	topicId: string,
	userId: string | null,
	{ ownerFull, includeFullInspection = false }: InspectionReadOptions,
): Promise<InspectionQuotes | null> {
	// read the authorized repository
	const [row] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	// reject missing or paused repositories and unauthorized full reads
	if (!row || row.pausedAt || (ownerFull && row.ownerId !== userId)) {
		return null
	}
	const {
		inspectionKind,
		inspectionModel,
		githubRepositoryId,
		modulePaths,
		ownerId,
		inspectedCommitSha: baseline,
	} = row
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
	// resolve the commit and snapshot files
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const snapshotFiles = await readInspectionSnapshot({
		reader,
		inspectionKind,
		topicId,
		repository,
		commitSha,
		modulePaths,
	})
	const plan = await planInspectionRead({
		reader,
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
		ownerFull: false,
		snapshotFiles,
	})
	const { mode, changedBytes, totalBytes, reasons, paths } = plan.decision
	// Project the same evidence used by the finder. Missing scanner data prices the full fallback.
	const estimateReadCostCents = async (
		readMode: "full" | "incremental",
		readBytes: number,
		selectionFiles: Map<string, string>,
	): Promise<number | null> => {
		const repositoryMap = readMode === "full" ? plan.map : buildInspectionMap(selectionFiles)
		const candidatesBySubject = await estimateCandidates(inspectionKind, selectionFiles, repositoryMap)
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
	// The estimate covers every included file. Rechecks keep their own reservation even when the changed set is empty.
	const offerFullInspection = includeFullInspection && !ownerFull && userId === ownerId
	const fullEstimate =
		inspectionKind === "upgrades" || mode === "full" || ownerFull || offerFullInspection
			? ((await estimateReadCostCents("full", totalBytes, snapshotFiles)) ??
				toDefaultInspectionEstimateCents(inspectionKind, totalBytes, inspectionModel))
			: null
	// Price the incremental selection with the same excerpts and rulebook as the finder.
	const includedFiles =
		!ownerFull && mode === "incremental" && inspectionKind !== "upgrades"
			? selectInspectionSnapshotFiles(snapshotFiles, paths, inspectionKind, plan.decision.excerpts)
			: undefined
	// Price only the source visible in this selection.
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
				: (incrementalEstimateCents ?? toDefaultInspectionEstimateCents(inspectionKind, includedBytes, inspectionModel))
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
	repositoryMap: InspectionRepositoryMap,
): ReturnType<typeof collectInspectionFindingCandidates> {
	if (inspectionKind === "performance" || inspectionKind === "security") {
		return collectInspectionFindingCandidates(toFindingPass(inspectionKind), selectionFiles, repositoryMap).catch(
			() => undefined,
		)
	}
}
