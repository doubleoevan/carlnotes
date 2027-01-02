import { createHash } from "node:crypto"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { evaluationVersion } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { hasSharedReadDeployments, readInspectionAliasIdentity } from "@carlnotes/models/inspectionModelAliases"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { canShareInspectionReads } from "@carlnotes/server/inspectionSettings"
import { eq, sql } from "drizzle-orm"
import { isAdditionalPolicyPath } from "./inspectionKindFiles"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDependencies"
import {
	type DecodedReadEvidence,
	decodeReadEvidence,
	INSPECTION_READ_RULES,
	type InspectionPriorRead,
	type InspectionReadEvidence,
	type InspectionReadPlan,
} from "./inspectionReadHistory"
import { type InspectionRepositoryMap, type StoredInspectionMap, toMapFileHashes } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { readInspectionSource } from "./inspectionSourceReader"
import { needsSyntaxBaseline } from "./inspectionSyntaxLanguages"
import { expandQualityReadPaths } from "./qualityReader"
import { readAvailableSource } from "./readAvailableSource"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"

// what planning a read takes
type InspectionReadPlanInput = {
	onUnread?: (paths: string[]) => void
	treeEntries?: ReadonlyArray<{ path: string }>
	metrics?: Record<string, number>
	// cancel the source read or change the source reader's limits
	signal?: AbortSignal
	timeLimitMs?: number
	memoryLimitBytes?: number
	pinnedInspectionModel?: typeof inspectionRepositories.$inferSelect.inspectionModel | null
	inspectionPayer?: "platform" | "customer"
	// the model on the customer's key that a running Inspection started with
	providerModelId?: string | null
	// the owner whose billing choice sets the payer: the Topic's owner, or the next owner in an estimate for a takeover
	billingOwnerId?: string
	topicId: string
	inspectionKind: InspectionKind
	commitSha: string
	modulePaths: string[] | null
	// the repository, its reader, the snapshot, and the designer files that only the source reader reads
	repository: RepositoryName
	reader: RepositoryReader
	snapshotFiles: Map<string, string>
	designerFiles?: Map<string, string>
	ownerFull: boolean
	// the mode and the reasons that the Inspection was confirmed with. an estimate has none
	readMode?: "full" | "incremental" | null
	readReasons?: string[] | null
}

/**
 * Derives a comparison key without exposing private provider details. A running Inspection passes the model that it
 * started with. Without this model, the key names the model that the owner of the key selected.
 */
export async function customerModelIdentity(
	billingOwnerId: string,
	inspectionKind: InspectionKind,
	pinnedModelId?: string | null,
): Promise<string> {
	const grant = await customerInspectionGrant(billingOwnerId, db, inspectionKind, { pinnedModelId })
	if (!grant) {
		throw new Error("Inspection model unavailable")
	}
	const identity = [
		grant.credential.provider,
		providerContext(grant.credential),
		grant.modelId,
		evaluationVersion,
		grant.efforts,
	]
	return `customer-${createHash("sha256").update(JSON.stringify(identity)).digest("hex")}`
}

type PolicyChangesOptions = {
	previousEvidence?: InspectionReadEvidence
	currentMap: InspectionRepositoryMap
	readPlanInput: InspectionReadPlanInput
}

async function loadNewlyEligiblePaths({
	previousEvidence,
	currentMap,
	readPlanInput,
}: PolicyChangesOptions): Promise<Set<string>> {
	// restrict the extra tree lookup to newly admitted evidence on a different revision
	const { inspectionKind, modulePaths, reader, repository, commitSha, ownerFull } = readPlanInput
	const addedPaths = new Set<string>()
	const selectionChanged = previousEvidence?.selection !== toModulePathsHash(modulePaths, inspectionKind)
	// Verify membership against the previous commit whenever either selection changed.
	if (
		!previousEvidence ||
		ownerFull ||
		(!selectionChanged && previousEvidence.policyKey === inspectionPolicyKey(inspectionKind))
	) {
		return addedPaths
	}

	// Include files that older selection rules left out.
	const previousPaths = new Set(previousEvidence.map.files.map((mapFile) => mapFile.path))
	// Match previously excluded paths before applying any exemption.
	for (const { path: filePath } of currentMap.files) {
		if (
			!previousPaths.has(filePath) &&
			(selectionChanged || isAdditionalPolicyPath(filePath, inspectionKind, modulePaths))
		) {
			addedPaths.add(filePath)
		}
	}
	// skip the historical tree request when the pinned commit already proves membership
	if (!addedPaths.size || previousEvidence.commitSha === commitSha) {
		return addedPaths
	}
	// exempt only files proven to exist before this change, counting uncertain additions as edits
	const previousEntries = await reader.listTree(repository, previousEvidence.commitSha).catch(() => [])
	const confirmedPolicyPaths = new Set<string>()
	// intersect the candidate set with the historical listing in one pass
	for (const { path: filePath } of previousEntries) {
		if (addedPaths.has(filePath)) {
			confirmedPolicyPaths.add(filePath)
		}
	}
	return confirmedPolicyPaths
}

function readRules(inspectionKind: InspectionKind, snapshotFiles: Map<string, string>): string {
	if (inspectionKind === "performance") {
		return `${INSPECTION_READ_RULES}:performance-v2`
	}
	if (inspectionKind !== "quality") {
		return INSPECTION_READ_RULES
	}

	// Name every guide with its folder in the Quality read identity. No verdict depends on a guide that is added later, so
	// an added guide needs a full read. A changed one doesn't.
	const guideScopes = readInspectionRulebook(snapshotFiles).map(({ path, scope }) => JSON.stringify([path, scope]))
	return createHash("sha256")
		.update(JSON.stringify(["quality-v4", ...guideScopes.toSorted()]))
		.digest("hex")
}

// Keep every unsupported model and payer on the existing read path.
export async function canUseInspectionFileNotes(
	kind: InspectionKind,
	model: InspectionRepositoryWithBaseline["inspectionModel"],
	payer: "platform" | "customer",
): Promise<boolean> {
	return canShareInspectionReads(model, payer) && (await hasSharedReadDeployments(kind, model))
}

// Start writing notes on the next full read. Keep ordinary incremental reads within their original selection.
export function shouldUseFileNotes(
	plan: Pick<InspectionReadPlan, "canUseFileNotes"> & { prior?: Pick<InspectionPriorRead, "fileNoteVersion"> },
	mode: "full" | "incremental",
): boolean {
	return !!plan.canUseFileNotes && (mode === "full" || plan.prior?.fileNoteVersion === 1)
}

// Keep the notes of a confirmed small read even if the model proxy can't name its deployments. If a deployment changed,
// the read leaves alone the unselected files that the earlier deployment read.
async function canPlanFileNotes(
	{ readMode, inspectionKind }: InspectionReadPlanInput,
	inspectionModel: InspectionRepositoryWithBaseline["inspectionModel"],
	inspectionPayer: "platform" | "customer",
): Promise<boolean> {
	return readMode === "incremental"
		? canShareInspectionReads(inspectionModel, inspectionPayer)
		: canUseInspectionFileNotes(inspectionKind, inspectionModel, inspectionPayer)
}

// Keep a read full that was confirmed as one because its neighbors did not fit. Its price covers every file.
function isConfirmedForCoverage({ readMode, readReasons }: InspectionReadPlanInput): boolean {
	return readMode === "full" && !!readReasons?.includes("coverage")
}

function hasPreviousInspection(commit: string | null | undefined, state: string): boolean {
	return !!commit || state === "outdated" || state === "unreadable"
}

/**
 * Returns the plan for the pinned selection and its compatible baseline from a source read and the Topic's last read.
 */
export async function planInspectionRead(readPlanInput: InspectionReadPlanInput): Promise<InspectionReadPlan> {
	const {
		snapshotFiles,
		modulePaths,
		commitSha,
		reader: repositoryReader,
		repository,
		inspectionKind,
		ownerFull,
	} = readPlanInput

	// hash the module paths and read the source. a read with onUnread skips the files that cannot be read and degrades if
	// the source reader cannot run. an estimate and an older Inspection make one read
	const modulePathsHash = toModulePathsHash(modulePaths, inspectionKind)
	const sourceRead = await (readPlanInput.onUnread ? readAvailableSource : readInspectionSource)({
		onFailed: readPlanInput.onUnread,
		files: snapshotFiles,
		designerFiles: readPlanInput.designerFiles,
		inspectionKind,
		metrics: readPlanInput.metrics ?? {},
		signal: readPlanInput.signal,
		timeLimitMs: readPlanInput.timeLimitMs,
		memoryLimitBytes: readPlanInput.memoryLimitBytes,
	})

	// load the repository's owner, last read and chosen model after the source read.
	// the last read's map then stays out of memory while the source reader runs
	const inspectionRepository = await loadInspectionRepositoryWithBaseline(readPlanInput)

	// use the last read only if it is usable on this map version and read the last inspected commit
	const { decodedBaseline, billingOwnerId } = inspectionRepository
	const matchingEvidence =
		decodedBaseline.evidence?.commitSha === inspectionRepository.inspectedCommitSha
			? decodedBaseline.evidence
			: undefined
	// Check model eligibility independently of map compatibility.
	const inspectionPayer = readPlanInput.inspectionPayer ?? (await loadInspectionPayer(billingOwnerId))
	const canUseFileNotes = await canPlanFileNotes(readPlanInput, inspectionRepository.inspectionModel, inspectionPayer)
	// Keep the Topic's prior map when a qualified deployment becomes available.
	const previousReadEvidence =
		matchingEvidence && !needsSyntaxBaseline(matchingEvidence, snapshotFiles.keys()) ? matchingEvidence : undefined
	// Keep the prior identity for independent full-read reasons, never for reusing missing edges.
	const isBaselineUnusable =
		!previousReadEvidence && hasPreviousInspection(inspectionRepository.inspectedCommitSha, decodedBaseline.state)

	// the payer and the rules identity, which for Quality covers the repository's rulebook
	const readRulesIdentity = readRules(inspectionKind, snapshotFiles)

	// the model identity and the commits since the last read
	const aiModelAlias =
		inspectionPayer === "customer"
			? await customerModelIdentity(billingOwnerId, inspectionKind, readPlanInput.providerModelId)
			: await readInspectionAliasIdentity(inspectionKind, inspectionRepository.inspectionModel)
	const comparison =
		previousReadEvidence && previousReadEvidence.commitSha !== commitSha && repositoryReader.compareCommits
			? await repositoryReader.compareCommits(repository, previousReadEvidence.commitSha, commitSha).catch(() => null)
			: null

	// Keep omissions from the snapshot or parser distinct from confirmed repository deletions.
	const hasOmissions = previousReadEvidence?.map.files.some((mapFile) => !snapshotFiles.has(mapFile.path))
	const treeEntries =
		readPlanInput.treeEntries ?? (hasOmissions ? await repositoryReader.listTree(repository, commitSha) : [])
	const unreadPaths = toUnreadInspectionPaths(treeEntries, snapshotFiles)
	const policyAdditions = await loadNewlyEligiblePaths({
		previousEvidence: previousReadEvidence,
		currentMap: sourceRead.map,
		readPlanInput,
	})
	// a full or incremental read, with the incremental read's paths widened
	const usesFileNotes = shouldUseFileNotes({ canUseFileNotes, prior: previousReadEvidence }, "incremental")
	const readDecision = decideInspectionRead({
		usesFileNotes,
		isFullForCoverage: isConfirmedForCoverage(readPlanInput),
		previous: previousReadEvidence,
		policyAdditions,
		current: sourceRead.map,
		unreadPaths,
		first: !inspectionRepository.inspectedCommitSha,
		ownerFull,
		selection: modulePathsHash,
		rules: readRulesIdentity,
		isAncestor: previousReadEvidence?.commitSha === commitSha || comparison?.isAncestor === true,
		now: new Date(),
	})
	// Expand only real edits, then add uncovered policy paths once.
	readDecision.paths = readDecision.paths.filter((filePath) => !policyAdditions.has(filePath))
	await expandIncrementalReadPaths({
		usesFileNotes,
		hasFileNotes: !!previousReadEvidence?.fileNoteVersion,
		decision: readDecision,
		inspectionKind,
		snapshotFiles,
		sourceRead,
		policyAdditions,
		previous: previousReadEvidence?.map,
	})
	readDecision.paths = [...new Set([...readDecision.paths, ...policyAdditions])]
	return {
		...sourceRead,
		canUseFileNotes,
		rules: readRulesIdentity,
		decision: readDecision,
		prior: previousReadEvidence && toPriorRead(previousReadEvidence),
		isBaselineUnusable,
		aiModelAlias,
		inspectionPayer,
		selection: modulePathsHash,
		commitCount: comparison?.commitCount ?? null,
	}
}

// the repository's owner, last inspected commit and chosen model, with the owner whose billing choice sets the payer
// and the decoded baseline
type InspectionRepositoryWithBaseline = Pick<
	typeof inspectionRepositories.$inferSelect,
	"ownerId" | "inspectedCommitSha" | "inspectionModel"
> & {
	billingOwnerId: string
	decodedBaseline: DecodedReadEvidence
}

/**
 * Loads the repository with its stored baseline decoded. A value that fails to decode never fails the read, and the
 * value as stored stays inside this function, so planning keeps only the decoded baseline in memory.
 */
async function loadInspectionRepositoryWithBaseline({
	topicId,
	pinnedInspectionModel,
	billingOwnerId,
}: Pick<
	InspectionReadPlanInput,
	"topicId" | "pinnedInspectionModel" | "billingOwnerId"
>): Promise<InspectionRepositoryWithBaseline> {
	// load the repository's row with its baseline as stored
	const [inspectionRepository] = await db
		.select({
			ownerId: inspectionRepositories.ownerId,
			readBaseline: sql<unknown>`${inspectionRepositories.readBaseline}`,
			inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
			inspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!inspectionRepository) {
		throw new Error("Missing repository")
	}
	// keep the decoded baseline in place of the value as stored
	const { readBaseline, ...repositoryFields } = inspectionRepository
	return {
		...repositoryFields,
		inspectionModel: pinnedInspectionModel ?? repositoryFields.inspectionModel,
		billingOwnerId: billingOwnerId ?? repositoryFields.ownerId,
		decodedBaseline: decodeReadEvidence(readBaseline, topicId),
	}
}

// keep every field of the last read but the map. keep each file's hash in place of the map
function toPriorRead({ map: priorMap, ...priorFields }: InspectionReadEvidence): InspectionPriorRead {
	return { ...priorFields, hashes: toMapFileHashes(priorMap) }
}

/**
 * Returns paths present in the pinned tree but outside the current snapshot.
 */
export function toUnreadInspectionPaths(
	treeEntries: ReadonlyArray<{ path: string }>,
	snapshotFiles: Map<string, string>,
): Set<string> {
	// Exclude files the pinned tree still lists from the removal count.
	const unread = new Set<string>()
	for (const { path: filePath } of treeEntries) {
		// Remember only files that are absent from the usable snapshot.
		if (!snapshotFiles.has(filePath)) {
			unread.add(filePath)
		}
	}
	return unread
}

/**
 * Expands incremental evidence in the priced allowance or selects Full when it cannot fit. A read with the notes of
 * every file expands nothing, because its judges find the linked files themselves. After such a read, a read on a model
 * without notes never becomes a full one here.
 */
export async function expandIncrementalReadPaths({
	usesFileNotes,
	hasFileNotes,
	previous,
	decision,
	inspectionKind,
	snapshotFiles,
	sourceRead,
	policyAdditions,
}: {
	usesFileNotes?: boolean
	hasFileNotes?: boolean
	policyAdditions?: ReadonlySet<string>
	previous?: StoredInspectionMap
	decision: InspectionReadPlan["decision"]
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	sourceRead: Pick<InspectionSourceRead, "map" | "candidates">
}): Promise<void> {
	// A deleted control can affect an unchanged operation without any surviving import edge.
	const hasRemovedControlCandidate = inspectionKind === "performance" && decision.removed.length > 0
	const hasEvidence = decision.paths.length > 0 || hasRemovedControlCandidate
	if (usesFileNotes || decision.mode !== "incremental" || !hasEvidence) {
		return
	}

	// expand actual edits without charging already selected policy paths as new evidence
	let expandedPaths: string[] | null | undefined
	if (inspectionKind === "performance") {
		expandedPaths = expandPerformanceReadPaths(snapshotFiles, sourceRead, previous, decision)
	} else if (inspectionKind === "quality") {
		// search for clone counterparts only outside the policy selection
		const qualityFiles = policyAdditions?.size
			? new Map(snapshotFiles.entries().filter(([filePath]) => !policyAdditions.has(filePath)))
			: snapshotFiles
		expandedPaths = await expandQualityReadPaths(qualityFiles, decision.paths, decision.remainingBytes)
	} else if (inspectionKind === "security") {
		// Follow dispatch evidence from the current selection.
		const { map: repositoryMap } = sourceRead
		const securityMap = policyAdditions?.size
			? { ...repositoryMap, files: repositoryMap.files.filter((mapFile) => !policyAdditions.has(mapFile.path)) }
			: repositoryMap
		expandedPaths = expandSecurityReadPaths(securityMap, decision.paths, decision.remainingBytes, previous)
	}

	// require a Full read when the remaining allowance cannot cover the evidence
	if (expandedPaths) {
		decision.paths = expandedPaths
	} else if (expandedPaths === null && !hasFileNotes) {
		decision.mode = "full"
		decision.reasons.push("coverage")
		decision.paths = [...snapshotFiles.keys()]
	}
}
