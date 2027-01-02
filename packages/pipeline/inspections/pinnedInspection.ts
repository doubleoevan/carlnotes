import type { InspectionKind } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns, hasReadEvidence, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { eq } from "drizzle-orm"
import { type SplitSnapshot, splitDesignerFiles } from "./dotnetTreeRules"
import { createStoredCheckpointStore, type InspectionCheckpointStore } from "./inspectionCheckpoint"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { readInspectionTree } from "./readInspectionTree"
import type { RepositoryName, RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"

// a pinned Inspection as its activities read it
export type PinnedInspectionRow = {
	readEstimateCents?: number | null
	progressRevision?: number | null
	findingBudgetCents?: number | null
	stopRequestedAt?: Date | null
	pinnedInspectionModel?: typeof inspections.$inferSelect.pinnedInspectionModel
	inspectionPayer?: "platform" | "customer"
	providerModelId?: string | null
	cost: string
	hasReadEvidence?: boolean
	readMode?: "full" | "incremental"
	readReasons?: string[] | null
	readAlias?: string | null
	// pin the work to the original Inspection and Topic. the Topic's owner owns the file notes and the Journal, and the
	// billed user pays
	inspectionId: string
	topicId: string
	topicOwnerId: string
	billedUserId: string
	inspectionKind: InspectionKind
	// the pinned commit, the module paths it reads, and when it started
	commitSha: string
	modulePaths: string[] | null
	startedAt: Date
	// the repository, with the visibility that the pin read
	repository: RepositoryName & { githubRepositoryId: number; visibility: string }
}

// the commit's snapshot of inspectable files by path, the designer files that link their code, and its whole tree
export type InspectionCommit = Pick<SplitSnapshot, "snapshotFiles"> &
	Partial<Pick<SplitSnapshot, "designerFiles">> & {
		treeEntries: RepositoryTreeEntry[]
		skillFiles?: Map<string, string>
	}

/**
 * Returns a pinned Inspection with its Inspection Repository. Throws an error for a deleted Topic or a row with no pin.
 */
export async function loadPinnedInspection(inspectionId: string): Promise<PinnedInspectionRow> {
	// the row and its Inspection Repository
	const [pinnedInspectionRow] = await db
		.select({
			topicId: inspections.topicId,
			topicOwnerId: inspectionRepositories.ownerId,
			billedUserId: inspections.billedUserId,
			inspectionKind: inspections.inspectionKind,
			commitSha: inspections.commitSha,
			modulePaths: pinnedModulePaths,
			startedAt: inspections.startedAt,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			visibility: inspections.repositoryVisibility,
			cost: inspections.cost,
			hasReadEvidence,
			readMode: inspections.readMode,
			readReasons: inspections.readReasons,
			readAlias: inspections.readAlias,
			inspectionPayer: inspections.inspectionPayer,
			pinnedInspectionModel: inspections.pinnedInspectionModel,
			readEstimateCents: inspections.readEstimateCents,
			progressRevision: inspections.progressRevision,
			findingBudgetCents: inspections.findingBudgetCents,
			stopRequestedAt: inspections.stopRequestedAt,
			providerModelId: inspections.providerModelId,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(eq(inspections.id, inspectionId))

	// a deleted Topic has no Inspection Repository, and a row the pin never reached has no commit
	if (!pinnedInspectionRow?.topicId || !pinnedInspectionRow.commitSha) {
		throw new Error(`inspection ${inspectionId} has no Inspection Repository or no pinned commit`)
	}
	const {
		githubRepositoryId,
		githubOwner,
		githubName,
		visibility: repositoryVisibility,
		topicId,
		commitSha,
		...pinnedInspectionFields
	} = pinnedInspectionRow
	return {
		inspectionId,
		topicId,
		commitSha,
		...pinnedInspectionFields,
		repository: { githubRepositoryId, githubOwner, githubName, visibility: repositoryVisibility },
	}
}

/**
 * Returns the pinned commit's stored snapshot and its tree listing, which the finding work, the rechecks, and the
 * comparison read.
 */
export async function readInspectionCommit(
	{
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
	}: Pick<PinnedInspectionRow, "inspectionKind" | "topicId" | "repository" | "commitSha" | "modulePaths">,
	repositoryReader?: RepositoryReader,
	onMissing?: (paths: string[]) => void,
): Promise<InspectionCommit> {
	repositoryReader ??= await inspectionRepositoryReader(topicId)
	const skillFiles = new Map<string, string>()
	const [storedFiles, treeEntries] = await Promise.all([
		readInspectionSnapshot({
			skillFiles,
			onMissing,
			reader: repositoryReader,
			inspectionKind,
			topicId,
			repository,
			commitSha,
			modulePaths,
		}),
		// Preserve the existence of excluded paths when checking whether an issue was fixed.
		readInspectionTree(repositoryReader, repository, commitSha),
	])
	return { ...splitDesignerFiles(storedFiles), treeEntries, skillFiles }
}

/**
 * Returns the pinned Inspection's checkpoint store, whose writes charge it against the cents its start reserved.
 */
export function toPinnedCheckpointStore(
	{
		inspectionId,
		billedUserId,
		topicId,
		commitSha,
		modulePaths,
		inspectionKind,
		progressRevision,
	}: PinnedInspectionRow,
	reservedCents: number,
	reportCheckpointStep?: (checkpointStep: number) => void,
): InspectionCheckpointStore {
	const inspectionCharge = { inspectionId, billedUserId, reservedCents }
	return createStoredCheckpointStore({
		progressRevision,
		inspectionKind,
		topicId,
		commitSha,
		modulePaths,
		charge: inspectionCharge,
		heartbeat: reportCheckpointStep,
	})
}
