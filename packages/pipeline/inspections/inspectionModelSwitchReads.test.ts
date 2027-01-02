// what a read sends to its model after a switch. an incremental read sends the changed file and the files beside it.
// the read leaves alone every file that another model read last, and uses the file notes of its own model again
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { fileReadEstimate } from "@carlnotes/contracts/inspectionEstimates"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as proxy from "@carlnotes/models/litellmProxy"
import { inspectionScriptModel } from "@carlnotes/server/inspectionSettings"
import { estimateFileNotes } from "./estimateFileNotes"
import { findInspectionFindings } from "./findInspectionFindings"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import type { InspectionLeadDecision } from "./inspectionLeads"
import { INSPECTION_MODEL_PAIRS, planCommitRead, stageReadEvidence } from "./inspectionModelSwitchTestFixtures"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import type { InspectionReadEvidence, InspectionReadPlan } from "./inspectionReadHistory"
import { stubPreviewedRepository } from "./inspectionReadPlanTestFixtures"
import type { PreviewRepository } from "./inspectionReadPreview"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { toFileReply, toFileRequest } from "./parallelFileTestFixtures"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { toTestFileHash, toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// five files, each with one query in a loop. the second file imports the first file. the last file is large enough to
// keep every change small
function toOrderFileText(orderName: string, otherFileLines = ""): string {
	return `export const ${orderName} = list.map((order) => db.query(order))\n${otherFileLines}`
}
const FIRST_COMMIT_FILES = new Map([
	["src/orders2.ts", toOrderFileText("orders2")],
	["src/orders4.ts", toOrderFileText("orders4", 'import { orders2 } from "./orders2"\nexport const all = [orders2]\n')],
	["src/orders8.ts", toOrderFileText("orders8")],
	["src/orders10.ts", toOrderFileText("orders10")],
	["src/orders20.ts", toOrderFileText("orders20", `// ${"x".repeat(5_000)}\n`)],
])

type ReadCommitOptions = {
	savedInspectionModel: ReleasedInspectionModel
	readBaseline?: InspectionReadEvidence
	snapshotFiles: Map<string, string>
	commitSha: string
	// the notes that each earlier read stored
	fixturePair: InspectionFinderOptions["fixturePair"]
}

type CommitRead = Awaited<ReturnType<typeof findInspectionFindings>> & {
	readEvidence: InspectionReadEvidence
	// each request's kind with the files that the request shows
	sentFileRequests: string[]
}

// plan, read and store a commit as a whole Inspection does
async function readCommit({
	savedInspectionModel,
	readBaseline,
	snapshotFiles,
	commitSha,
	fixturePair,
}: ReadCommitOptions): Promise<CommitRead> {
	const readPlan = await planCommitRead({ savedInspectionModel, readBaseline, snapshotFiles, commitSha })
	spyOn(proxy, "configuredModelId").mockReturnValue(
		savedInspectionModel === "anthropicStandard" ? "claude-opus-5-6" : savedInspectionModel,
	)

	// record each request about a file, and leave out the read of the architecture
	const sentFileRequests: string[] = []
	stubInspectModel(async (requestBody) => {
		const fileRequest = toFileRequest(structuredClone(requestBody))
		// name every file that the request shows
		if (fileRequest.kind !== "other") {
			const orderNames = new Set(JSON.stringify(requestBody.messages).match(/orders\d+/g))
			sentFileRequests.push(`${fileRequest.kind} ${[...orderNames].sort().join(" ")}`)
		}
		return toStubTextTurn(String(toFileReply(fileRequest)))
	}, savedInspectionModel.startsWith("anthropic"))

	// read the files that the plan selects
	const inspectionFindingsResult = await withInspectionCalls(
		"fixture",
		"finder",
		() =>
			findInspectionFindings({
				useFileNotes: true,
				fixturePair,
				prior: readPlan.prior,
				aiModelAlias: readPlan.aiModelAlias,
				readMode: readPlan.decision.mode,
				selectedPaths: readPlan.decision.paths,
				inspectionKind: "performance",
				snapshotFiles,
				repository: PRIVATE_REPOSITORY,
				sourceRead: readPlan,
				treeEntries: [...snapshotFiles].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length })),
				context: { releases: [], pages: [], costDollars: 0 },
				modulePaths: null,
				reservedCents: 53_000,
			}),
		async () => {},
		{ inspectionKind: "performance", inspectionModel: savedInspectionModel, fixtureAnalyzer: savedInspectionModel },
	)
	const readEvidence = await stageReadEvidence({ readPlan, commitSha, inspectionFindingsResult })
	return { ...inspectionFindingsResult, readEvidence, sentFileRequests: sentFileRequests.sort() }
}

// return the files with one changed order file
function changeOrderFile(snapshotFiles: Map<string, string>, orderName: string): Map<string, string> {
	return new Map(snapshotFiles).set(`src/${orderName}.ts`, toOrderFileText(orderName, "// changed\n"))
}

test.each(INSPECTION_MODEL_PAIRS)(
	"from %s to %s only the changed file and its caller are sent, and a switch back uses the notes again",
	async (earlierInspectionModel, nextInspectionModel) => {
		// read every file on the first model
		const fixturePair = { notes: new Map() }
		const firstCommit = { snapshotFiles: FIRST_COMMIT_FILES, commitSha: "1".repeat(40) }
		const firstCommitRead = await readCommit({
			...firstCommit,
			savedInspectionModel: earlierInspectionModel,
			fixturePair,
		})
		expect(firstCommitRead.inspectionFindings).toHaveLength(5)

		// send the changed file and its caller to the other model
		const { readEvidence: firstReadBaseline } = firstCommitRead
		const secondCommit = { snapshotFiles: changeOrderFile(FIRST_COMMIT_FILES, "orders2"), commitSha: "2".repeat(40) }
		const secondCommitRead = await readCommit({
			...secondCommit,
			savedInspectionModel: nextInspectionModel,
			readBaseline: firstReadBaseline,
			fixturePair,
		})
		expect(secondCommitRead.sentFileRequests).toEqual([
			"fileRead orders2 orders4",
			"judgment orders2 orders4",
			"judgment orders2 orders4",
		])
		expect(secondCommitRead.passEnding).toBe("finished")

		// send the next changed file to the first model again. reuse two of its file notes with their verdicts, and leave
		// alone the two files that the other model read
		const thirdCommitRead = await readCommit({
			snapshotFiles: changeOrderFile(secondCommit.snapshotFiles, "orders10"),
			commitSha: "3".repeat(40),
			savedInspectionModel: earlierInspectionModel,
			readBaseline: secondCommitRead.readEvidence,
			fixturePair,
		})
		expect(thirdCommitRead.sentFileRequests).toEqual(["fileRead orders10", "judgment orders10"])
		expect(thirdCommitRead.usage).toMatchObject({ writtenNotes: 1, reusedNotes: 2, dueLeads: 1, resolvedLeads: 1 })
		expect(thirdCommitRead.passEnding).toBe("finished")

		// expect one verdict for each file, whichever model made the verdict
		const storedLeadDecisions = Object.values(thirdCommitRead.readEvidence.leadDecisions ?? {})
		expect(storedLeadDecisions).toHaveLength(5)
		const judgedFilePaths = new Set(storedLeadDecisions.flatMap(({ evidence }) => Object.keys(evidence.hashes)))
		expect([...judgedFilePaths].sort()).toEqual([...FIRST_COMMIT_FILES.keys()].sort())
	},
)

test("a verdict of the earlier model stays with its file until a file that the verdict consulted changes", async () => {
	// the earlier model's verdicts on a file that is left alone, on the changed file, and on both files
	const [usersPath, ordersPath] = ["src/users.ts", "src/orders.ts"]
	const usersFileHash = toTestFileHash(usersPath)
	const toLeadDecision = (fileHashes: Record<string, string>): InspectionLeadDecision => ({
		outcome: "rejected",
		evidence: { hashes: fileHashes, queries: [], seen: [] },
	})
	const leadDecisions = {
		users: toLeadDecision({ [usersPath]: usersFileHash }),
		orders: toLeadDecision({ [ordersPath]: toTestFileHash(ordersPath) }),
		usersAndOrders: toLeadDecision({ [usersPath]: usersFileHash, [ordersPath]: toTestFileHash(ordersPath) }),
	}

	// store the new model's read of the changed file
	const changedOrdersFileHash = toTestFileHash(ordersPath, 2)
	const sourceReaderFiles = [
		toTestSourceReaderFile(usersPath),
		{ ...toTestSourceReaderFile(ordersPath), hash: changedOrdersFileHash },
	]
	const readPlan = {
		map: toTestSourceRead({ files: sourceReaderFiles }).map,
		aiModelAlias: "new-model",
		decision: { mode: "incremental", reasons: [], paths: [ordersPath] },
		prior: { alias: "earlier-model", notes: [], leadDecisions },
	} as unknown as InspectionReadPlan
	const newLeadDecision = toLeadDecision({ [ordersPath]: changedOrdersFileHash })
	const readEvidence = await stageReadEvidence({
		readPlan,
		commitSha: "2".repeat(40),
		inspectionFindingsResult: {
			architecture: EMPTY_ARCHITECTURE,
			leadDecisions: { newOrders: newLeadDecision },
		},
	})

	// expect the earlier model's one verdict that consulted no changed file
	expect(readEvidence.leadDecisions).toEqual({ users: leadDecisions.users, newOrders: newLeadDecision })
	expect(readEvidence.pathsByEarlierModel).toEqual({ "earlier-model": [usersPath] })
})

test("the estimate of an incremental read after a switch counts only the files that the new model reads", async () => {
	// a full read on Fable, a switch to Opus, and one changed file. Opus has no file note yet
	const firstReadPlan = await planCommitRead({
		savedInspectionModel: "anthropicPremium",
		snapshotFiles: FIRST_COMMIT_FILES,
		commitSha: "1".repeat(40),
	})
	const readBaseline = await stageReadEvidence({ readPlan: firstReadPlan, commitSha: "1".repeat(40) })
	const snapshotFiles = changeOrderFile(FIRST_COMMIT_FILES, "orders2")
	stubPreviewedRepository(readBaseline, snapshotFiles, { inspectionModel: "anthropicStandard" })
	const readPlan = await planCommitRead({
		savedInspectionModel: "anthropicStandard",
		readBaseline,
		snapshotFiles,
		commitSha: "2".repeat(40),
	})
	const previewedRepository = {
		githubOwner: "acme",
		githubName: "shop",
		githubRepositoryId: 42,
	} as PreviewRepository["repository"]
	const fileNoteEstimateInput = {
		topicId: "topic-1",
		ownerId: "owner-1",
		repository: previewedRepository,
		inspectionKind: "performance" as const,
	}
	const estimateCents = await estimateFileNotes(
		{ ...fileNoteEstimateInput, inspectionModel: "anthropicStandard" },
		readPlan,
		snapshotFiles,
	)

	// the incremental estimate covers the changed file and its caller, and the full estimate covers every file
	const toExpectedEstimateCents = (filePaths: Iterable<string>): number => {
		const fileByteCounts = [...filePaths].map((filePath) => Buffer.byteLength(snapshotFiles.get(filePath) ?? ""))
		return fileReadEstimate({
			inspectionKind: "performance",
			inspectionModel: "anthropicStandard",
			analyzer: "anthropicStandard",
			defaultInspectionModel: inspectionScriptModel("performance"),
			missingBytes: fileByteCounts.reduce((totalBytes, byteCount) => totalBytes + byteCount, 0),
			missingFiles: fileByteCounts.length,
		}).estimateCents
	}
	expect(estimateCents(false)).toBe(toExpectedEstimateCents(["src/orders2.ts", "src/orders4.ts"]))
	expect(estimateCents(true)).toBe(toExpectedEstimateCents(snapshotFiles.keys()))
	expect(estimateCents(false)).toBeLessThan(estimateCents(true))
})
