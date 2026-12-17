import { createHash } from "node:crypto"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { evaluationVersion } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionExecution"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { readInspectionAliasIdentity } from "@carlnotes/models/inspectionModelAliases"
import { providerContext } from "@carlnotes/server/inspectionInventory"
import { and, eq } from "drizzle-orm"
import { INSPECTABLE_FILE_RULES_VERSION } from "./inspectableFiles"
import type { InspectionCheckpointStore } from "./inspectionCheckpoint"
import { decideInspectionRead, expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDecision"
import { type InspectionRepositoryMap, unchangedInspectionFiles } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { toModulePathsHash } from "./inspectionSnapshot"
import { readAvailableSource, readInspectionSource } from "./inspectionSourceReader"
import type { PinnedInspectionRow } from "./inspectionStages"
import { expandQualityReadPaths } from "./qualityReader"
import type { InspectionArchitecture } from "./readInspectionArchitecture"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"

type ReadEvidence = {
	// the commit, map, module selection, rules, and alias the read ran on
	commitSha: string
	map: InspectionRepositoryMap
	selection: string
	rules: string
	alias: string
	// what the read found, and how many commits it covered
	lastFullAt: string
	architecture: InspectionArchitecture
	notes: ModuleNote[]
	commitCount: number | null
}

// one module's note from a read
type ModuleNote = {
	path: string
	role: string
	digest: string
	callers: string[]
	outputs: string[]
	// the queries it runs, what the read could not confirm, and the lines it cites
	queries: number[]
	uncertain: string[]
	citations: number[]
}

// what planning a read takes
type PlanInput = {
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

// the planned read, and the inputs its evidence records
type EvidencePlan = {
	rules?: string
	rejectedPaths?: ReadonlySet<string>
	inspectionPayer: "platform" | "customer"
	decision: ReturnType<typeof decideInspectionRead>
	prior?: ReadEvidence
	// the model identity, the map, the modules, and the commits since the last read
	aiModelAlias: string
	map: InspectionRepositoryMap
	selection: string
	commitCount: number | null
}
const RULES = "snapshot-v1/notes-v1"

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

/** Reconstruct changed edges from complete manifests, independently of the provider's paged compare result. */
export async function planInspectionRead(readPlanInput: PlanInput): Promise<EvidencePlan> {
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

	// the repository's owner, its last read, and its chosen model
	const [repositoryRow] = await db
		.select({
			ownerId: inspectionRepositories.ownerId,
			baseline: inspectionRepositories.readBaseline,
			last: inspectionRepositories.inspectedCommitSha,
			inspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))

	// the last read counts only if it read the last inspected commit on this map version
	const storedReadEvidence = repositoryRow?.baseline as ReadEvidence | undefined
	const previousReadEvidence =
		storedReadEvidence?.commitSha === repositoryRow?.last && storedReadEvidence?.map?.version === 1
			? storedReadEvidence
			: undefined
	const modulePathsHash = toModulePathsHash(modulePaths, inspectionKind)
	// Map the readable files and keep track of the pinned tree for incomplete reads.
	const repositoryMap = await (readPlanInput.onUnread ? readAvailableSource : readInspectionSource)({
		onFailed: readPlanInput.onUnread,
		files: snapshotFiles,
		prior: previousReadEvidence?.map,
		metrics: readPlanInput.metrics ?? {},
		signal: readPlanInput.signal,
	})
	if (!repositoryRow) {
		throw new Error("Missing repository")
	}

	// the payer and the rules identity, which for Quality covers the repository's rulebook
	const inspectionPayer = readPlanInput.inspectionPayer ?? (await loadInspectionPayer(repositoryRow.ownerId))
	const rules =
		inspectionKind === "quality"
			? createHash("sha256")
					.update(
						JSON.stringify([
							"quality-v3",
							readInspectionRulebook(snapshotFiles).map(({ path, digest }) => [path, digest]),
						]),
					)
					.digest("hex")
			: inspectionKind === "performance"
				? `${RULES}:performance-v${INSPECTABLE_FILE_RULES_VERSION.performance}`
				: RULES

	// the model identity and the commits since the last read
	const aiModelAlias =
		inspectionPayer === "customer"
			? await customerModelIdentity(repositoryRow.ownerId, inspectionKind)
			: await readInspectionAliasIdentity(inspectionKind, repositoryRow.inspectionModel)
	const comparison =
		previousReadEvidence && repositoryReader.compareCommits
			? await repositoryReader.compareCommits(repository, previousReadEvidence.commitSha, commitSha).catch(() => null)
			: null

	// Keep omissions from the snapshot or parser distinct from confirmed repository deletions.
	const unreadPaths = readPlanInput.onUnread ? toUnreadPaths(readPlanInput) : undefined
	// a full or incremental read, with the incremental read's paths widened
	const readDecision = decideInspectionRead({
		previous: previousReadEvidence,
		current: repositoryMap,
		unreadPaths,
		first: !repositoryRow?.last,
		ownerFull,
		selection: modulePathsHash,
		alias: aiModelAlias,
		rules,
		isAncestor: comparison?.isAncestor === true,
		now: new Date(),
	})
	await expandIncrementalReadPaths({
		decision: readDecision,
		inspectionKind,
		snapshotFiles,
		map: repositoryMap,
		previous: previousReadEvidence?.map,
	})
	return {
		rules,
		decision: readDecision,
		prior: previousReadEvidence,
		aiModelAlias,
		inspectionPayer,
		map: repositoryMap,
		selection: modulePathsHash,
		commitCount: comparison?.commitCount ?? null,
	}
}

function toUnreadPaths({ treeEntries, snapshotFiles }: PlanInput): Set<string> {
	// Exclude files the pinned tree still lists from the removal count.
	const unread = new Set<string>()
	for (const { path } of treeEntries ?? []) {
		// Remember only files that are absent from the usable snapshot.
		if (!snapshotFiles.has(path)) {
			unread.add(path)
		}
	}
	return unread
}

// Include affected Performance controls, Quality duplicates or Security imports within the priced allowance.
async function expandIncrementalReadPaths({
	previous,
	decision,
	inspectionKind,
	snapshotFiles,
	map,
}: {
	previous?: InspectionRepositoryMap
	decision: EvidencePlan["decision"]
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	map: InspectionRepositoryMap
}): Promise<void> {
	// a full read already reads every file
	if (decision.mode !== "incremental") {
		return
	}

	// the kind's expanded selection, or undefined for a kind that keeps the planner's
	const expandedPaths =
		inspectionKind === "performance"
			? expandPerformanceReadPaths(snapshotFiles, map, previous, decision)
			: inspectionKind === "quality"
				? await expandQualityReadPaths(snapshotFiles, decision.paths, decision.remainingBytes)
				: inspectionKind === "security"
					? expandSecurityReadPaths(map, decision.paths, decision.remainingBytes)
					: undefined

	// an expansion that does not fit turns the read full
	if (expandedPaths) {
		decision.paths = expandedPaths
	} else if (expandedPaths === null) {
		decision.mode = "full"
		decision.reasons.push("coverage")
		decision.paths = [...snapshotFiles.keys()]
	}
}

/** Compute changed areas from both pinned trees. Never narrate the wider follow-up search as a change. */
export function inspectionUpdate(plan: EvidencePlan): { commitCount: number | null; areas: string[] } | undefined {
	if (plan.decision.mode !== "incremental" || !plan.prior) {
		return
	}

	// the changed and removed paths, by their first two folders
	const old = new Map(plan.prior.map.files.map((file) => [file.path, file.hash]))
	const changed = plan.map.files.filter((file) => file.hash !== old.get(file.path)).map((file) => file.path)
	const areas = new Set([...changed, ...plan.decision.removed].map((path) => path.split("/").slice(0, 2).join("/")))
	return { commitCount: plan.commitCount, areas: [...areas].sort().slice(0, 20) }
}

/** Keep paths inside the encrypted checkpoint and outside workflow history. */
export async function saveInspectionUpdate(
	checkpointStore: InspectionCheckpointStore,
	update: ReturnType<typeof inspectionUpdate>,
): Promise<void> {
	if (!update) {
		return
	}

	// the update joins the completed checkpoint
	const completed = await checkpointStore.read()
	if (!completed) {
		throw new Error("Missing inspection checkpoint")
	}
	await checkpointStore.write({ ...completed, inspectionUpdate: update }, 0)
}

// Keep unchanged citations and retire paths missing from the new pinned tree.
function moduleNotes(plan: EvidencePlan, architecture: InspectionArchitecture): ModuleNote[] {
	const prior = new Map(plan.prior?.notes.map((note) => [note.path, note]))
	const affected = new Set(plan.decision.paths)
	return plan.map.files.map((file) => {
		const saved = prior.get(file.path)
		// Feedback invalidates the linked summary independently of the source digest. Rebuild from current references only.
		const repair = plan.rejectedPaths?.has(file.path)
		if (!repair && saved?.digest === file.hash && !affected.has(file.path)) {
			return saved
		}
		const component = architecture.components.find((item) => item.filePaths.includes(file.path))
		const outputs = file.symbols.filter((symbol) => symbol.exported)
		return {
			path: file.path,
			digest: file.hash,
			role: repair ? "Review the current source" : (component?.role ?? "Unclassified"),
			callers: file.callers,
			queries: repair ? [] : file.queries,
			outputs: outputs.map((item) => item.name),
			uncertain: file.unresolved,
			citations: [...new Set([1, ...file.routes, ...file.jobs, ...file.queries, ...outputs.map((item) => item.line)])],
		}
	})
}

/** Keep the last complete baseline when accuracy or recheck evidence ran out. */
export async function markPartialRead(pinned: PinnedInspectionRow): Promise<void> {
	const readReasons = [...new Set([...(pinned.readReasons ?? []), "incomplete"])]
	await db
		.update(inspections)
		.set({ readEvidence: null, readReasons })
		.where(
			and(
				eq(inspections.id, pinned.inspectionId),
				eq(inspections.topicId, pinned.topicId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinned.commitSha),
			),
		)
}

/** Retain only notes still backed by identical files. Revalidate the Journal separately on every use. */
export function priorInspectionNotes(plan: EvidencePlan): string[] {
	if (plan.decision.mode !== "incremental" || !plan.prior) {
		return []
	}
	const current = new Map(plan.map.files.map((file) => [file.path, file]))
	const paths = new Set(plan.decision.paths)
	const adjacent = new Set(
		plan.map.files.filter((f) => paths.has(f.path)).flatMap((f) => [...f.references, ...f.callers]),
	)
	return plan.prior.notes
		.filter(
			(note) =>
				!plan.rejectedPaths?.has(note.path) &&
				current.get(note.path)?.hash === note.digest &&
				(paths.has(note.path) || adjacent.has(note.path)),
		)
		.slice(0, 30)
		.map(({ path, role, outputs, queries, citations }) =>
			JSON.stringify({
				path,
				role: role.slice(0, 400),
				outputs: outputs.slice(0, 10),
				queries: queries.slice(0, 8),
				citations: citations.slice(0, 8),
			}),
		)
}

// Both maps come from this Topic. A missing or superseded baseline always takes the model recheck.
export async function unchangedInspectionEvidence(pinned: PinnedInspectionRow): Promise<Set<string> | undefined> {
	if (pinned.readMode !== "incremental") {
		return
	}

	// this Inspection's evidence and the repository's last read
	const [row] = await db
		.select({
			current: inspections.readEvidence,
			previous: inspectionRepositories.readBaseline,
			last: inspectionRepositories.inspectedCommitSha,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.id, pinned.inspectionId), eq(inspections.topicId, pinned.topicId)))

	// the reads compare only on the same last commit, modules, rules, and alias
	const previous = row?.previous as ReadEvidence | null
	const current = row?.current as ReadEvidence | null
	if (
		!previous ||
		!current ||
		previous.commitSha !== row?.last ||
		current.commitSha !== pinned.commitSha ||
		// or reads on other modules, rules, or a model
		previous.selection !== current.selection ||
		previous.rules !== current.rules ||
		previous.alias !== current.alias
	) {
		return
	}
	return unchangedInspectionFiles(previous.map, current.map)
}

/** Stage complete evidence only. Publication takes place in the transaction that marks this inspection successful. */
export async function stageInspectionEvidence(
	pinned: PinnedInspectionRow,
	plan: EvidencePlan,
	architecture: InspectionArchitecture,
): Promise<void> {
	const { map, selection, aiModelAlias, prior, decision, commitCount, rules = RULES } = plan
	const lastFullAt = decision.mode === "incremental" && prior ? prior.lastFullAt : pinned.startedAt.toISOString()
	const evidence: ReadEvidence = {
		commitSha: pinned.commitSha,
		selection,
		map,
		alias: aiModelAlias,
		rules,
		lastFullAt,
		architecture,
		notes: moduleNotes(plan, architecture),
		commitCount,
	}
	await db
		.update(inspections)
		.set({
			readMode: decision.mode,
			baseCommitSha: decision.mode === "incremental" ? prior?.commitSha : null,
			readAlias: aiModelAlias,
			readReasons: decision.reasons,
			readEvidence: evidence,
		})
		.where(
			and(
				eq(inspections.id, pinned.inspectionId),
				eq(inspections.topicId, pinned.topicId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinned.commitSha),
			),
		)
}
