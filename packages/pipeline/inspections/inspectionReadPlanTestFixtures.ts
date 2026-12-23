// the read plan tests' shared baseline: the files of a last read and of the next commit, the last read's evidence and
// a Performance read of the next commit that is planned against a stored baseline
import { spyOn } from "bun:test"
import { stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import { planInspectionRead } from "./inspectionReadEvidence"
import type { InspectionReadEvidence, InspectionReadPlan } from "./inspectionReadHistory"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import type { RepositoryReader } from "./repositoryReader"
import { readTestMap, toTestReadEvidence } from "./sourceReadTestFixtures"

// the commit of the last read and the next commit of the default branch
export const LAST_COMMIT_SHA = "a".repeat(40)
export const NEXT_COMMIT_SHA = "b".repeat(40)

// the fields of the repository's row that the read plan selects, in their order
export const REPOSITORY_SELECTION = {
	ownerId: inspectionRepositories.ownerId,
	readBaseline: inspectionRepositories.readBaseline,
	inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
	inspectionModel: inspectionRepositories.inspectionModel,
}

// the last read's files: a helper behind a re-export file, its caller, the caller's route, an unrelated file, a large
// file that keeps the change small beside the snapshot, and a file that the next commit deletes
export const LAST_READ_FILES = new Map([
	[
		"src/db/orders.ts",
		"export function findOrders() {\n\treturn []\n}\nexport function countOrders() {\n\treturn 0\n}\n",
	],
	["src/db/index.ts", 'export * from "./orders"\n'],
	[
		"src/api/orders.ts",
		'import { findOrders } from "../db"\nexport function listOrders() {\n\treturn findOrders()\n}\n',
	],
	["src/api/routes.ts", 'import { listOrders } from "./orders"\nexport const routes = [listOrders]\n'],
	["src/users.ts", "export function listUsers() {\n\treturn []\n}\n"],
	["src/catalog.ts", `export const catalog = "${"x".repeat(20_000)}"\n`],
	["src/legacy.ts", "export const legacy = 1\n"],
])
// the next commit renames the helper's second function and deletes the legacy file
export const NEXT_COMMIT_FILES = new Map(LAST_READ_FILES).set(
	"src/db/orders.ts",
	"export function findOrders() {\n\treturn []\n}\nexport function totalOrders() {\n\treturn 0\n}\n",
)
NEXT_COMMIT_FILES.delete("src/legacy.ts")

/**
 * Returns the last read as the plan stores it, on the last read's files. The evidence has no syntax language list.
 */
export function toLastRead(lastReadFiles: Map<string, string> = LAST_READ_FILES): InspectionReadEvidence {
	return toTestReadEvidence(toStoredInspectionMap(readTestMap(lastReadFiles)), LAST_COMMIT_SHA)
}

/**
 * Plans a Performance read of the next commit against a read baseline. Read evidence is packed as the column stores it,
 * and a stored value is returned as the driver reads it.
 */
export async function planAgainstBaseline(readBaseline: {
	readEvidence?: unknown
	storedReadEvidence?: unknown
	snapshotFiles?: Map<string, string>
}): Promise<InspectionReadPlan> {
	// the connection pool returns the repository's row with the stored baseline
	stubConnectionPool(({ text }) => {
		if (!text.includes('from "topic_repositories"')) {
			return []
		}
		const repositoryRow = toSelectionRow(REPOSITORY_SELECTION, {
			ownerId: "owner-1",
			readBaseline: readBaseline.readEvidence,
			inspectedCommitSha: LAST_COMMIT_SHA,
		})
		return [
			readBaseline.readEvidence === undefined ? repositoryRow.with(1, readBaseline.storedReadEvidence) : repositoryRow,
		]
	})

	// the model's identity and a next commit that follows the last commit
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
	const repositoryReader = {
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...NEXT_COMMIT_FILES.keys()].map((filePath) => ({ path: filePath, size: 1 })),
	}
	return planInspectionRead({
		topicId: "topic-1",
		inspectionKind: "performance",
		commitSha: NEXT_COMMIT_SHA,
		modulePaths: null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: repositoryReader as unknown as RepositoryReader,
		snapshotFiles: readBaseline.snapshotFiles ?? NEXT_COMMIT_FILES,
		ownerFull: false,
		inspectionPayer: "platform",
	})
}
