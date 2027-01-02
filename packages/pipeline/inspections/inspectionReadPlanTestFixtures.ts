// the read plan tests' shared baseline: the files of a last read and of the next commit, the last read's evidence, a
// baseline from before the support of a later language, a read of the next commit that is planned against a stored
// baseline, the repository of a preview, and the read evidence that a finished pass stores
import { spyOn } from "bun:test"
import { DEFAULT_INSPECTION_MODEL, type InspectionKind, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { type SentQuery, stubConnectionPool, toSelectionRow, toTableUpdates } from "@carlnotes/db/connectionPoolStub"
import * as savedNotes from "@carlnotes/db/inspectionFileNotes"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as prices from "@carlnotes/models/litellmProxy"
import { planInspectionRead } from "./inspectionReadEvidence"
import { decodeReadEvidence, type InspectionReadEvidence, type InspectionReadPlan } from "./inspectionReadHistory"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import { inspectionPolicyKey } from "./inspectionScopes"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as installedRepositoryReader from "./installedRepositoryReader"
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

// the Performance policy key of a release that had earlier file rules and an earlier source reader
const [scopeVersion, ...otherPolicyVersions] = inspectionPolicyKey("performance").split(".")
export const EARLIER_POLICY_KEY = [
	scopeVersion,
	...otherPolicyVersions.map((policyVersion) => Number(policyVersion) - 1),
].join(".")

/**
 * Returns a complete read at the last commit whose reader took the given languages as lines and parsed every other
 * language.
 */
export function toBaselineWithoutSyntax(
	lastReadFiles: Map<string, string>,
	lineBasedLanguages: string[],
): InspectionReadEvidence {
	const syntaxLanguages = SYNTAX_LANGUAGES.filter((syntaxLanguage) => !lineBasedLanguages.includes(syntaxLanguage))
	return { ...toLastRead(lastReadFiles), policyKey: EARLIER_POLICY_KEY, syntaxLanguages }
}

// a read baseline of the last commit. read evidence is packed as the column stores it, and a stored value is returned
// as the driver reads it
type TestReadBaseline = { readEvidence?: unknown; storedReadEvidence?: unknown; inspectedCommitSha?: string }

/**
 * Returns the repository's row with its read baseline, as the read plan selects the row.
 */
export function toRepositoryRowWithBaseline({
	readEvidence,
	storedReadEvidence,
	inspectedCommitSha = LAST_COMMIT_SHA,
}: TestReadBaseline): unknown[] {
	const repositoryRow = toSelectionRow(REPOSITORY_SELECTION, {
		ownerId: "owner-1",
		readBaseline: readEvidence,
		inspectedCommitSha,
		inspectionModel: DEFAULT_INSPECTION_MODEL,
	})
	return readEvidence === undefined ? repositoryRow.with(1, storedReadEvidence) : repositoryRow
}

// the next commit's files, the model and the kind of a planned read, and what the read was confirmed with. a read is a
// Performance read by default
type NextCommitRead = {
	snapshotFiles?: Map<string, string>
	aiModelIdentity?: string
	inspectionKind?: InspectionKind
	readMode?: "full" | "incremental"
	readReasons?: string[]
}

/**
 * Plans a read of the next commit against a read baseline.
 */
export function planAgainstBaseline(readBaseline: TestReadBaseline & NextCommitRead): Promise<InspectionReadPlan> {
	// the connection pool returns the repository's row with the stored baseline
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"') ? [toRepositoryRowWithBaseline(readBaseline)] : [],
	)
	return planNextCommitRead(readBaseline)
}

/**
 * Plans a read of the next commit with the repository row that the test stubbed.
 */
export function planNextCommitRead({
	snapshotFiles = NEXT_COMMIT_FILES,
	aiModelIdentity = "fixture",
	inspectionKind = "performance",
	readMode,
	readReasons,
}: NextCommitRead): Promise<InspectionReadPlan> {
	// the model's identity and a next commit that follows the last commit
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue(aiModelIdentity)
	const repositoryReader = {
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 1 })),
	}
	return planInspectionRead({
		topicId: "topic-1",
		inspectionKind,
		commitSha: NEXT_COMMIT_SHA,
		modulePaths: null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: repositoryReader as unknown as RepositoryReader,
		snapshotFiles,
		ownerFull: false,
		readMode,
		readReasons,
		inspectionPayer: "platform",
	})
}

// the kind and the saved model of a previewed repository, and what stops its reads
type PreviewedRepositoryFields = {
	inspectionKind?: InspectionKind
	inspectionModel?: ReleasedInspectionModel
} & Partial<Pick<typeof inspectionRepositories.$inferSelect, "accessChange" | "pausedAt" | "pauseReason">>

/**
 * Stubs a Topic's repository for its owner's preview and for a next owner's preview. It stubs the model's identity, the
 * repository's row with the read baseline, and GitHub's repository with the snapshot of the next commit.
 */
export function stubPreviewedRepository(
	readBaseline: InspectionReadEvidence,
	snapshotFiles: Map<string, string>,
	{
		inspectionKind = "performance",
		inspectionModel = DEFAULT_INSPECTION_MODEL,
		...accessAndPauseFields
	}: PreviewedRepositoryFields = {},
): void {
	// Pin the deployment and an empty cache without using the live proxy.
	spyOn(prices, "readLiteLLMModelPrices").mockResolvedValue(
		{} as Awaited<ReturnType<typeof prices.readLiteLLMModelPrices>>,
	)
	spyOn(prices, "configuredModelId").mockReturnValue("claude-opus-5-6")
	spyOn(savedNotes, "previewFileNotes").mockResolvedValue(new Map())
	spyOn(savedNotes, "fileReadSamples").mockResolvedValue([])
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")

	// the repository's row as the preview authorizes it, and its row with the read baseline for the plan
	const authorizedRepository = {
		topicId: "topic-1",
		ownerId: "owner-1",
		inspectionKind,
		inspectionModel,
		githubRepositoryId: 42,
		githubOwner: "acme",
		githubName: "shop",
		defaultBranch: "main",
		repositoryVisibility: "public",
		inspectedCommitSha: readBaseline.commitSha,
		hasReadBaseline: true,
		inspectableBytes: 20_000,
		...accessAndPauseFields,
	}
	stubConnectionPool((poolQuery) => {
		if (!poolQuery.text.includes('from "topic_repositories"')) {
			return []
		}
		// the authorization asks only whether a baseline is stored. the estimate of past reads selects no baseline
		if (poolQuery.text.includes('"read_baseline" is not null')) {
			return [toSelectionRow(authorizedRepositoryColumns, authorizedRepository)]
		}
		return poolQuery.text.includes('"read_baseline"')
			? [toRepositoryRowWithBaseline({ readEvidence: readBaseline, inspectedCommitSha: readBaseline.commitSha })]
			: []
	})

	// GitHub's repository with its default branch at the next commit, and the stored snapshot
	const repositoryMetadata = { githubOwner: "acme", githubName: "shop", githubRepositoryId: 42, defaultBranch: "main" }
	const repositoryReader = {
		readRepositoryById: async () => ({ ...repositoryMetadata, visibility: "public", isArchived: false }),
		readDefaultBranchCommit: async () => NEXT_COMMIT_SHA,
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 1 })),
		readFiles: async () => new Map(),
	} as unknown as RepositoryReader
	spyOn(installedRepositoryReader, "inspectionRepositoryReader").mockResolvedValue(repositoryReader)
	spyOn(installedRepositoryReader, "createNextOwnerReader").mockResolvedValue(repositoryReader)
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(snapshotFiles)
}

/**
 * Returns the read evidence that the last update of the inspections table stores.
 */
export function toStagedEvidence(sentQueries: SentQuery[]): InspectionReadEvidence {
	// decode the one sent value that the read evidence column wrote, which is a ciphertext's json text
	const sentValues = toTableUpdates(sentQueries, "inspections").at(-1)?.values ?? []
	const stagedEvidence = sentValues
		.filter((sentValue) => typeof sentValue === "string" && sentValue.startsWith('"'))
		.map((sentValue) => decodeReadEvidence(sentValue, "topic-1"))
		.find((decodedValue) => decodedValue.state === "usable")?.evidence
	// fail the test if the update stores none
	if (!stagedEvidence) {
		throw new Error("the last update stores no read evidence")
	}
	return stagedEvidence
}
