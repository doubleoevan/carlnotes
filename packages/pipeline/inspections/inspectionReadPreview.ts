import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { eq } from "drizzle-orm"
import { planInspectionRead } from "./inspectionReadEvidence"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"

export type InspectionReadQuote = {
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
	// The estimate covers every included file. Rechecks keep their own reservation even when the changed set is empty.
	const offerFullInspection = includeFullInspection && !ownerFull && userId === ownerId
	const fullEstimate =
		inspectionKind === "upgrades" || mode === "full" || ownerFull || offerFullInspection
			? ((await loadInspectionEstimateCents(topicId)) ??
				toDefaultInspectionEstimateCents(inspectionKind, totalBytes, inspectionModel))
			: null
	const included = new Set(paths)
	const bytes = plan.map.files.reduce((sum, file) => sum + (included.has(file.path) ? file.bytes : 0), 0)

	// Each confirmation binds the selected mode, its estimate and both minimum balances.
	function toQuote(forceFull: boolean): InspectionReadQuote {
		const readMode = forceFull ? "full" : mode
		// estimate the selected read mode
		const estimateCents =
			(inspectionKind === "upgrades" || readMode === "full") && fullEstimate !== null
				? fullEstimate
				: toDefaultInspectionEstimateCents(inspectionKind, bytes, inspectionModel)
		// calculate the minimum and platform hold
		const minimum = toInspectionStartCents(inspectionKind, estimateCents)
		const platformHoldCents = plan.inspectionPayer === "customer" ? INSPECTION_RECORDING_RESERVATION_CENTS : minimum
		return {
			payer: plan.inspectionPayer,
			platformHoldCents,
			customerHoldCents: minimum - platformHoldCents,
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
