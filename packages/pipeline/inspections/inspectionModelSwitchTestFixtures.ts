// the fixtures of the model switch tests. they plan the read of a commit as the worker does, on the saved or the pinned
// model, and return the evidence that the read stores for the next read
import { spyOn } from "bun:test"
import { type InspectionKind, inspectionModels, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { DAY_MS } from "@carlnotes/contracts/time"
import { stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import { planInspectionRead } from "./inspectionReadEvidence"
import { type InspectionReadEvidence, type InspectionReadPlan, stageInspectionEvidence } from "./inspectionReadHistory"
import { REPOSITORY_SELECTION, toStagedEvidence } from "./inspectionReadPlanTestFixtures"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import type { RepositoryReader } from "./repositoryReader"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// every ordered pair of two models
export const INSPECTION_MODEL_PAIRS = inspectionModels.flatMap((earlierInspectionModel) =>
	inspectionModels
		.filter((nextInspectionModel) => nextInspectionModel !== earlierInspectionModel)
		.map((nextModel) => [earlierInspectionModel, nextModel]),
) as [ReleasedInspectionModel, ReleasedInspectionModel][]

// when every read of these tests started: a day ago, because a full read counts for 90 days on the real clock
export const READ_STARTED_AT = new Date(Date.now() - DAY_MS)

export type PlanCommitReadOptions = {
	inspectionKind?: InspectionKind
	// the model that is saved in Edit inspection, and the model that a running Inspection pinned
	savedInspectionModel: ReleasedInspectionModel
	pinnedInspectionModel?: ReleasedInspectionModel
	readBaseline?: InspectionReadEvidence
	snapshotFiles: Map<string, string>
	commitSha: string
	modulePaths?: string[]
	ownerFull?: boolean
	isAncestor?: boolean
}

/**
 * Plans the read of a commit as the worker does, with the repository's row in the database.
 */
export async function planCommitRead({
	inspectionKind = "performance",
	savedInspectionModel,
	pinnedInspectionModel,
	readBaseline,
	snapshotFiles,
	commitSha,
	modulePaths,
	ownerFull = false,
	isAncestor = true,
}: PlanCommitReadOptions): Promise<InspectionReadPlan> {
	// stub the repository's row with the saved model and the last read
	const repositoryRow = toSelectionRow(REPOSITORY_SELECTION, {
		ownerId: "owner-1",
		readBaseline,
		inspectedCommitSha: readBaseline?.commitSha ?? null,
		inspectionModel: savedInspectionModel,
	})
	stubConnectionPool(({ text }) => (text.includes('from "topic_repositories"') ? [repositoryRow] : []))
	stubModelIdentities()

	// stub the commit's history and files
	const repositoryReader = {
		compareCommits: async () => ({ isAncestor, commitCount: 1 }),
		listTree: async () => [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 1 })),
	}
	return planInspectionRead({
		topicId: "topic-1",
		inspectionKind,
		commitSha,
		modulePaths: modulePaths ?? null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: repositoryReader as unknown as RepositoryReader,
		snapshotFiles,
		ownerFull,
		pinnedInspectionModel,
		inspectionPayer: "platform",
	})
}

/**
 * Stubs the deployment name of each model.
 */
export function stubModelIdentities(): void {
	spyOn(aliases, "readInspectionAliasIdentity").mockImplementation(async (_inspectionKind, inspectionModel) =>
		toModelIdentity(inspectionModel),
	)
}

/**
 * Returns the name of a model's deployment.
 */
export function toModelIdentity(inspectionModel?: string): string {
	return `deployment of ${inspectionModel}`
}

/**
 * Returns the evidence that a planned read stores for the next read, with the result of its finding pass.
 */
export async function stageReadEvidence({
	readPlan,
	commitSha,
	inspectionFindingsResult = { architecture: EMPTY_ARCHITECTURE },
}: {
	readPlan: InspectionReadPlan
	commitSha: string
	inspectionFindingsResult?: Parameters<typeof stageInspectionEvidence>[2]
}): Promise<InspectionReadEvidence> {
	const sentQueries = stubConnectionPool()
	const pinnedInspection = { ...TEST_PINNED_READ, commitSha, startedAt: READ_STARTED_AT }
	await stageInspectionEvidence(pinnedInspection as PinnedInspectionRow, readPlan, inspectionFindingsResult)
	return toStagedEvidence(sentQueries)
}
