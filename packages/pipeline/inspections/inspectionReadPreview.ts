import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import { isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import { type InspectionSelection, inspectionSelectionPayload } from "@carlnotes/contracts/inspectionRepositories"
import { INSPECTION_RECORDING_RESERVATION_CENTS, toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import type { InspectionReadPreviewInput, NextInspectionOwner } from "@carlnotes/contracts/inspectionWork"
import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import { db } from "@carlnotes/db"
import { loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { authorizedRepositoryColumns, isInspectionBlocked } from "@carlnotes/db/inspectionMetadata"
import { memoizeInRequest } from "@carlnotes/db/requestMemo"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { eq } from "drizzle-orm"
import {
	INSPECTION_READ_PREVIEW_POLL_WAIT_MS,
	INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS,
	INSPECTION_READ_PREVIEW_TIMEOUT_MS,
} from "../stageTimeouts"
import { ReadPreviewWaitEndedError, runInspectionReadPreviewWorkflow } from "../temporalClient"
import { estimateInspectionRead } from "./estimateInspectionRead"
import { canUseInspectionFileNotes } from "./inspectionReadEvidence"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import { createNextOwnerReader, inspectionRepositoryReader } from "./installedRepositoryReader"
import { measureRepository, toStoredModulePaths } from "./measureRepository"
import type { RepositoryMetadata, RepositoryReader } from "./repositoryReader"
import { loadReadBillingIdentity, loadReadQuotes, saveReadQuotes, toReadQuotesKey } from "./storedReadQuotes"

export type InspectionReadQuote = {
	repositoryRevision?: number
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
	estimateLowCents?: number
	estimateHighCents?: number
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
export type InspectionReadOptions = { ownerFull: boolean; includeFullInspection?: boolean }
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
 * its own process. A next owner gets an estimate of what they would pay, or null if the estimate fails.
 */
export async function previewInspectionReadOptions(
	topicId: string,
	userId: string | null,
	{
		ownerFull,
		includeFullInspection = false,
		pendingWait,
		draft,
		nextOwner,
	}: InspectionReadOptions & {
		pendingWait?: PendingWait
		draft?: InspectionSelection
		nextOwner?: NextInspectionOwner
	},
): Promise<InspectionQuotes | "pending" | null> {
	// a Topic that cannot be inspected has no quote
	const previewRepository = await loadPreviewRepository({ topicId, userId, ownerFull, draft, nextOwner })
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
		const previewInput: InspectionReadPreviewInput = {
			topicId,
			userId,
			...readOptions,
			isSmallSelection,
			previewKey: previewWorkflowKey(previewRepository),
			draft: draft
				? {
						inspectionModel: draft.inspectionModel,
						encryptedModulePaths: encryptPrivateText(JSON.stringify(draft.modulePaths)),
					}
				: undefined,
			nextOwner,
		}
		return (
			(await runInspectionReadPreviewWorkflow(previewInput, toPreviewWaitMs(userId, pendingWait))) ??
			toFailedEstimateQuotes({ previewRepository, ownerFull })
		)
	} catch (error) {
		// report a preview that still runs as pending to a client that polls
		return error instanceof ReadPreviewWaitEndedError && pendingWait === "poll"
			? "pending"
			: toFailedEstimateQuotes({ previewRepository, ownerFull })
	}
}

// Separate in-flight estimates by commit, settings, model and selection without exposing private paths.
function previewWorkflowKey(repository: PreviewRepository): string {
	const { inspectionModel, commitSha, modulePaths, inspectionKind, repositoryRevision, isDraft, nextOwner } = repository
	const selection = toModulePathsHash(modulePaths, inspectionKind)
	const previewKeyParts = [commitSha, repositoryRevision, inspectionModel, selection, isDraft]
	return new Bun.CryptoHasher("sha256")
		.update(JSON.stringify(nextOwner ? [...previewKeyParts, nextOwner] : previewKeyParts))
		.digest("hex")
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
	{
		topicId,
		userId,
		ownerFull,
		includeFullInspection = false,
		draft: protectedDraft,
		previewKey,
		nextOwner,
	}: InspectionReadPreviewInput,
	signal?: AbortSignal,
): Promise<InspectionQuotes | null> {
	// Recover the private selection and recheck ownership before reading the snapshot.
	const draft = protectedDraft
		? inspectionSelectionPayload.parse({
				inspectionModel: protectedDraft.inspectionModel,
				modulePaths: JSON.parse(decryptPrivateText(protectedDraft.encryptedModulePaths) ?? "null"),
			})
		: undefined
	const previewRepository = await loadPreviewRepository({ topicId, userId, ownerFull, draft, nextOwner })
	if (!previewRepository || (previewKey && previewKey !== previewWorkflowKey(previewRepository))) {
		return null
	}

	// estimate the read, and store a person's quotes for the start
	try {
		const readOptions = { ownerFull, includeFullInspection }
		// Bind the quote before planning so a concurrent publication cannot label an old price as current.
		const key = userId ? await toReadQuotesKey(previewRepository, userId, ownerFull) : undefined
		const inspectionQuotes = await estimateInspectionRead(previewRepository, userId, readOptions, { signal })
		if (key && inspectionQuotes) {
			await saveReadQuotes(key, inspectionQuotes)
		}
		return inspectionQuotes
	} catch (error) {
		// Propagate cancellation and recover a failed estimate.
		if (signal?.aborted) {
			throw error
		}
		// report a failed estimate for a next owner, because the next owner then sees no estimate
		if (nextOwner) {
			reportErrorName(error, "inspection", { step: "nextOwnerEstimate" })
		}
		return toFailedEstimateQuotes({ previewRepository, ownerFull })
	}
}

// the repository of a Topic that can be inspected, at the commit of its default branch, with the repository row's
// fields that an estimate reads
export type PreviewRepository = Pick<
	typeof inspectionRepositories.$inferSelect,
	"inspectableBytes" | "topicId" | "inspectionKind" | "inspectionModel" | "modulePaths" | "ownerId"
> & {
	repositoryRevision?: number
	isDraft?: boolean
	// the user who pays for the read. this is the next owner of an offered Topic, and the Topic's owner otherwise
	billedUserId: string
	nextOwner?: NextInspectionOwner
	reader: RepositoryReader
	repository: RepositoryMetadata
	commitSha: string
	baseline: string | null
}

// load the Topic's repository row, the reader, GitHub's metadata of the repository and its default branch's commit.
// return null if the Topic cannot be inspected or the user may not ask for a full read
async function loadPreviewRepository({
	topicId,
	userId,
	ownerFull,
	draft,
	nextOwner,
}: Pick<InspectionReadPreviewInput, "topicId" | "userId" | "ownerFull" | "nextOwner"> & {
	draft?: InspectionSelection
}): Promise<PreviewRepository | null> {
	// read the authorized repository
	const [row] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	// reject missing or paused repositories and unauthorized full reads
	if (!row || isPreviewBlocked(row, nextOwner) || ((ownerFull || draft) && row.ownerId !== userId)) {
		return null
	}
	const { inspectionKind, inspectionModel, githubRepositoryId, modulePaths, ownerId, inspectedCommitSha } = row
	// Recheck the billing mode and allowed model before opening GitHub.
	if (
		draft &&
		(!isInspectionModelAllowed(inspectionKind, draft.inspectionModel) ||
			(await loadInspectionPayer(ownerId)) !== "platform")
	) {
		return null
	}
	// read the current repository metadata once for each request, because a next owner's request estimates every
	// Inspection of the repository
	const reader = nextOwner ? await createNextOwnerReader(row, nextOwner) : await inspectionRepositoryReader(topicId)
	const repositoryKey = JSON.stringify([nextOwner ?? topicId, githubRepositoryId, row.repositoryVisibility])
	const repository = await memoizeInRequest(`preview-repository:${repositoryKey}`, () =>
		reader.readRepositoryById(githubRepositoryId),
	)
	// check archive status and repository identity
	if (
		repository.isArchived ||
		repository.githubRepositoryId !== githubRepositoryId ||
		(repository.visibility !== "public" && reader.installedRepositoryId !== githubRepositoryId)
	) {
		return null
	}

	// resolve the commit of the default branch
	const commitSha = await memoizeInRequest(`preview-commit:${repositoryKey}`, () =>
		reader.readDefaultBranchCommit(repository),
	)
	const repositoryRowFields = {
		inspectableBytes: row.inspectableBytes,
		inspectionKind,
		inspectionModel: draft?.inspectionModel ?? inspectionModel,
		modulePaths: draft ? toStoredModulePaths(draft.modulePaths) : modulePaths,
		repositoryRevision: row.updatedAt?.getTime(),
		isDraft: !!draft,
		ownerId,
		billedUserId: nextOwner?.userId ?? ownerId,
		nextOwner,
		baseline: inspectedCommitSha,
	}
	return { topicId, reader, repository, commitSha, ...repositoryRowFields }
}

// check whether no read can start. the present owner's lost access doesn't stop a next owner's read
function isPreviewBlocked(
	repositoryRow: Pick<typeof inspectionRepositories.$inferSelect, "pausedAt" | "pauseReason" | "accessChange">,
	nextOwner: NextInspectionOwner | undefined,
): boolean {
	return nextOwner
		? repositoryRow.pausedAt !== null && repositoryRow.pauseReason !== "unavailable"
		: isInspectionBlocked(repositoryRow)
}

// return the quote after a failed estimate. an owner gets the kind's default estimate and can start with it. a next
// owner gets no quote
function toFailedEstimateQuotes({
	previewRepository,
	ownerFull,
}: {
	previewRepository: PreviewRepository
	ownerFull: boolean
}): Promise<InspectionQuotes> | null {
	return previewRepository.nextOwner ? null : defaultReadQuote(previewRepository, ownerFull)
}

// Keep the authorized commit, provider and selection pinned when an estimate cannot load.
async function defaultReadQuote(repository: PreviewRepository, ownerFull: boolean): Promise<InspectionQuotes> {
	const { inspectionKind, inspectionModel, ownerId, topicId, modulePaths, commitSha, baseline } = repository
	const { inspectionPayer, inspectionModelAlias } = await loadReadBillingIdentity(repository)
	// Recover the selected file count when a shared read or a different workspace needs it.
	const canUseSharedReads = await canUseInspectionFileNotes(inspectionKind, inspectionModel, inspectionPayer)
	const measure = repository.isDraft || canUseSharedReads ? await measureRepository(repository).catch(() => null) : null
	const totalBytes = Math.max(1, measure?.inspectableBytes ?? repository.inspectableBytes)
	const price = inspectionSelectionPrice({
		inspectionKind,
		inspectionModel,
		canUseSharedReads,
		inspectableBytes: totalBytes,
		inspectableFileCount: measure?.inspectableFileCount,
		defaultInspectionModel: defaultInspectionModel(),
	})
	const reserved = toInspectionReservationCents(inspectionKind, price.estimateCents, "full")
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
			...price,
			repositoryRevision: repository.repositoryRevision,
			platformHoldCents,
			customerHoldCents: reserved - platformHoldCents,
			changedBytes: totalBytes,
			totalBytes,
			reasons: ["coverage"],
		},
	}
}
