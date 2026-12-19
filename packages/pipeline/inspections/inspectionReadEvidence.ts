import { createHash } from "node:crypto"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { evaluationVersion } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionExecution"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { readInspectionAliasIdentity } from "@carlnotes/models/inspectionModelAliases"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { eq } from "drizzle-orm"
import { isAdditionalPolicyPath } from "./inspectableFiles"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDependencies"
import {
	INSPECTION_READ_RULES,
	type InspectionPriorRead,
	type InspectionReadEvidence,
	type InspectionReadPlan,
} from "./inspectionReadHistory"
import { INSPECTION_MAP_VERSION, type InspectionRepositoryMap, toMapFileHashes } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { readInspectionSource } from "./inspectionSourceReader"
import { expandQualityReadPaths } from "./qualityReader"
import { readAvailableSource } from "./readAvailableSource"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"

// what planning a read takes
type InspectionReadPlanInput = {
	onUnread?: (paths: string[]) => void
	treeEntries?: ReadonlyArray<{ path: string }>
	metrics?: Record<string, number>
	signal?: AbortSignal
	inspectionPayer?: "platform" | "customer"
	topicId: string
	inspectionKind: InspectionKind
	commitSha: string
	modulePaths: string[] | null
	// the repository, its reader, and the snapshot
	repository: RepositoryName
	reader: RepositoryReader
	snapshotFiles: Map<string, string>
	ownerFull: boolean
}

// Avoid putting a private project, account or provider model identifier into the public alias column.
async function customerModelIdentity(ownerId: string, inspectionKind: InspectionKind): Promise<string> {
	const grant = await customerInspectionGrant(ownerId, db, inspectionKind)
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
	if (!previousEvidence || ownerFull || previousEvidence.policyKey === inspectionPolicyKey(inspectionKind)) {
		return addedPaths
	}

	// Include files that older selection rules left out.
	const previousPaths = new Set(previousEvidence.map.files.map((mapFile) => mapFile.path))
	for (const { path: filePath } of currentMap.files) {
		if (!previousPaths.has(filePath) && isAdditionalPolicyPath(filePath, inspectionKind, modulePaths)) {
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

	// Include inherited repository instructions in the Quality read identity.
	const rulebookDigests = readInspectionRulebook(snapshotFiles).map(({ path, digest }) => [path, digest])
	return createHash("sha256")
		.update(JSON.stringify(["quality-v3", rulebookDigests]))
		.digest("hex")
}

/**
 * Returns the plan for the pinned selection and its compatible baseline from a source read and the Topic's last read.
 */
export async function planInspectionRead(readPlanInput: InspectionReadPlanInput): Promise<InspectionReadPlan> {
	const {
		topicId,
		snapshotFiles,
		modulePaths,
		commitSha,
		reader: repositoryReader,
		repository,
		inspectionKind,
		ownerFull,
	} = readPlanInput

	// hash the module paths and read the source. a read with onUnread skips the files that cannot be read
	const modulePathsHash = toModulePathsHash(modulePaths, inspectionKind)
	const sourceRead = await (readPlanInput.onUnread ? readAvailableSource : readInspectionSource)({
		onFailed: readPlanInput.onUnread,
		files: snapshotFiles,
		inspectionKind,
		metrics: readPlanInput.metrics ?? {},
		signal: readPlanInput.signal,
	})

	// load the repository's owner, last read and chosen model after the source read.
	// the last read's map then stays out of memory while the source reader runs
	const [repositoryRow] = await db
		.select({
			ownerId: inspectionRepositories.ownerId,
			baseline: inspectionRepositories.readBaseline,
			last: inspectionRepositories.inspectedCommitSha,
			inspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!repositoryRow) {
		throw new Error("Missing repository")
	}

	// the last read counts only if it read the last inspected commit on this map version
	const storedReadEvidence = repositoryRow.baseline as InspectionReadEvidence | undefined
	const previousReadEvidence =
		storedReadEvidence?.commitSha === repositoryRow.last && storedReadEvidence?.map?.version === INSPECTION_MAP_VERSION
			? storedReadEvidence
			: undefined
	const isBaselineOutdated = (storedReadEvidence?.map?.version ?? INSPECTION_MAP_VERSION) < INSPECTION_MAP_VERSION

	// the payer and the rules identity, which for Quality covers the repository's rulebook
	const inspectionPayer = readPlanInput.inspectionPayer ?? (await loadInspectionPayer(repositoryRow.ownerId))
	const readRulesIdentity = readRules(inspectionKind, snapshotFiles)

	// the model identity and the commits since the last read
	const aiModelAlias =
		inspectionPayer === "customer"
			? await customerModelIdentity(repositoryRow.ownerId, inspectionKind)
			: await readInspectionAliasIdentity(inspectionKind, repositoryRow.inspectionModel)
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
	const readDecision = decideInspectionRead({
		previous: previousReadEvidence,
		policyAdditions,
		current: sourceRead.map,
		unreadPaths,
		first: !repositoryRow.last,
		ownerFull,
		selection: modulePathsHash,
		alias: aiModelAlias,
		rules: readRulesIdentity,
		isAncestor: previousReadEvidence?.commitSha === commitSha || comparison?.isAncestor === true,
		now: new Date(),
	})
	// Expand only real edits, then add uncovered policy paths once.
	readDecision.paths = readDecision.paths.filter((filePath) => !policyAdditions.has(filePath))
	await expandIncrementalReadPaths({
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
		rules: readRulesIdentity,
		decision: readDecision,
		prior: previousReadEvidence && toPriorRead(previousReadEvidence),
		isBaselineOutdated,
		aiModelAlias,
		inspectionPayer,
		selection: modulePathsHash,
		commitCount: comparison?.commitCount ?? null,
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
 * Expands incremental evidence in the priced allowance or selects Full when it cannot fit.
 */
export async function expandIncrementalReadPaths({
	previous,
	decision,
	inspectionKind,
	snapshotFiles,
	sourceRead,
	policyAdditions,
}: {
	policyAdditions?: ReadonlySet<string>
	previous?: InspectionRepositoryMap
	decision: InspectionReadPlan["decision"]
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	sourceRead: Pick<InspectionSourceRead, "map" | "candidates">
}): Promise<void> {
	// A deleted control can affect an unchanged operation without any surviving import edge.
	const hasRemovedControlCandidate = inspectionKind === "performance" && decision.removed.length > 0
	if (decision.mode !== "incremental" || (!decision.paths.length && !hasRemovedControlCandidate)) {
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
		// retain the original source for resolving cross-language producers
		const { map: repositoryMap } = sourceRead
		const securityMap = policyAdditions?.size
			? { ...repositoryMap, files: repositoryMap.files.filter((mapFile) => !policyAdditions.has(mapFile.path)) }
			: repositoryMap
		expandedPaths = expandSecurityReadPaths(securityMap, decision.paths, decision.remainingBytes, snapshotFiles)
	}

	// require a Full read when the remaining allowance cannot cover the evidence
	if (expandedPaths) {
		decision.paths = expandedPaths
	} else if (expandedPaths === null) {
		decision.mode = "full"
		decision.reasons.push("coverage")
		decision.paths = [...snapshotFiles.keys()]
	}
}
