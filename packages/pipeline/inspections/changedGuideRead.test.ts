// the leads that a small Code Quality Inspection asks again after one guide changed. each test runs the whole lead pass
// twice, and the second run starts with the decisions of the first
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as proxy from "@carlnotes/models/litellmProxy"
import { inspectFileLeads } from "./inspectFileLeads"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { LAST_COMMIT_SHA } from "./inspectionReadPlanTestFixtures"
import { toMapFileHashes, toStoredInspectionMap } from "./inspectionRepositoryMap"
import { readInspectionSource } from "./inspectionSourceReader"
import { readSentJudgment, toFileReply, toFileRequest, toRejection } from "./parallelFileTestFixtures"
import { restoreReaderTestSettings, toTestReadEvidence, useFixtureBinary } from "./sourceReadTestFixtures"

// two packages that import a third one, and a guide that forbids it for the first package. the judge sees the first 33
// lines of the guide
const ORDER_PATH = "packages/orders/index.ts"
const USER_PATH = "packages/users/index.ts"
const BILLING_PATH = "packages/billing/index.ts"
const GUIDE_LINES = [
	"- `packages/orders` must not import `packages/billing`.",
	...Array.from({ length: 99 }, (_, line) => `Rule ${line}: name the noun.`),
]
const PACKAGE_FILES = new Map([
	[ORDER_PATH, 'import { charge } from "../billing"\nexport const order = () => charge()\n'],
	[USER_PATH, 'import { charge } from "../billing"\nexport const user = () => charge()\n'],
	[BILLING_PATH, "export const charge = () => 1\n"],
])

// the files that one run judged, and the notes and decisions that it leaves for the next one
type LeadRun = Pick<InspectionFinderOptions, "fixturePair" | "prior"> & { judgedPaths: string[] }

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

// run the lead pass over the packages with one version of the guide
async function runLeadPass(guideLines: string[], earlierRun?: LeadRun): Promise<LeadRun> {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const files = new Map([...PACKAGE_FILES, ["AGENTS.md", guideLines.join("\n")]])
	const sourceRead = await readInspectionSource({ files, inspectionKind: "quality", metrics: {} })

	// link both packages to the third one. the tests' source reader links no files
	for (const mapFile of sourceRead.map.files) {
		if ([ORDER_PATH, USER_PATH].includes(mapFile.path)) {
			mapFile.references = [BILLING_PATH]
		}
	}

	// a run after the first one is a small read of the guide
	const judgedPaths = stubRejectingJudge()
	const fixturePair = { notes: new Map(earlierRun?.fixturePair?.notes) }
	const runOptions: InspectionFinderOptions = {
		inspectionKind: "quality",
		sourceRead,
		modelFiles: files,
		snapshotFiles: files,
		pass: toFreshInspectionFindingPass(100),
		fixturePair,
		scopedReads: true,
		readMode: earlierRun ? "incremental" : "full",
		selectedPaths: earlierRun ? ["AGENTS.md"] : undefined,
		prior: earlierRun?.prior,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		savePass: async () => {},
	}
	const { leadDecisions } = await withInspectionCalls(
		"fixture",
		"finder",
		() => inspectFileLeads(runOptions),
		async () => {},
		{ inspectionKind: "quality", inspectionModel: "anthropicStandard", fixtureAnalyzer: "anthropicStandard" },
	)

	// keep the decisions with the hashes of the files that they read
	const { map: repositoryMap, ...readEvidence } = toTestReadEvidence(
		toStoredInspectionMap(sourceRead.map),
		LAST_COMMIT_SHA,
	)
	const prior = { ...readEvidence, hashes: toMapFileHashes(repositoryMap), leadDecisions }
	return { judgedPaths, fixturePair, prior }
}

// reject every lead, and return the path of each judged file in an array that grows with the run
function stubRejectingJudge(): string[] {
	const judgedPaths: string[] = []
	stubInspectModel(async (request) => {
		const fileRequest = toFileRequest(request as unknown as Record<string, unknown>)
		if (fileRequest.kind === "fileRead") {
			return toStubTextTurn(toFileReply(fileRequest) as string)
		}

		// reject each lead of the judged file
		const { leads, anchor } = readSentJudgment(fileRequest.body)
		judgedPaths.push(anchor.path)
		const rejections = leads.map((lead) => toRejection(lead.id, "The import is allowed", anchor.path))
		return toStubTextTurn(JSON.stringify(rejections))
	})
	return judgedPaths
}

test("a changed guide asks again only the leads whose judge was shown the changed lines", async () => {
	const firstRun = await runLeadPass(GUIDE_LINES)
	expect(firstRun.judgedPaths).toEqual([ORDER_PATH])

	// change the last line, then the second one
	const lastLineRun = await runLeadPass(GUIDE_LINES.with(-1, "Name the verb."), firstRun)
	expect(lastLineRun.judgedPaths).toEqual([])
	expect(lastLineRun.prior?.leadDecisions).toEqual(firstRun.prior?.leadDecisions)
	expect((await runLeadPass(GUIDE_LINES.with(1, "Name the verb."), firstRun)).judgedPaths).toEqual([ORDER_PATH])
})

test("a new rule after the shown lines of a guide still finds its lead in an unchanged file", async () => {
	const firstRun = await runLeadPass(GUIDE_LINES)
	const newRule = "- `packages/users` must not import `packages/billing`."
	expect((await runLeadPass(GUIDE_LINES.with(50, newRule), firstRun)).judgedPaths).toEqual([USER_PATH])
})
