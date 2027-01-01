// the lead pass of the tests that inspect one repository twice: in full, and then as a small read that starts with the
// verdicts of the first one. the stub reader suspects each line that names a finding type, such as
// "// suspect nPlusOneQuery", and the stub judge rejects every lead, if asked to after the tool calls of a session
import { spyOn } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { FINDING_TYPE_SUBJECTS, type InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as proxy from "@carlnotes/models/litellmProxy"
import { toToolTurn } from "./findInspectionFindingsTestFixtures"
import { inspectFileLeads } from "./inspectFileLeads"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import type { LeadDecisions, RecordedToolCall } from "./inspectionLeads"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { LAST_COMMIT_SHA } from "./inspectionReadPlanTestFixtures"
import { type StoredInspectionMap, toMapFileHashes, toStoredInspectionMap } from "./inspectionRepositoryMap"
import { readSentFiles, readSentJudgment, toFileRequest, toRejection } from "./parallelFileTestFixtures"
import { toTestReadEvidence } from "./sourceReadTestFixtures"

// what one run leaves for the next one, the leads that it judged, such as "src/mail.ts unwatchedQueue", and what the
// judge was shown for the leads of each file
export type LeadRun = Required<Pick<InspectionFinderOptions, "fixturePair" | "prior">> & {
	map: StoredInspectionMap
	pass: InspectionFindingPassCheckpoint
} & StubbedJudge
type StubbedJudge = { judgedLeads: string[]; questions: Map<string, string[]> }
export type TestToolCall = Omit<RecordedToolCall, "digest">

type RunLeadPassOptions = Pick<InspectionFinderOptions, "inspectionKind" | "sourceRead" | "frozenRead"> & {
	files: Map<string, string>
	// a run after the first one is a small read of the selected files
	earlierRun?: LeadRun
	selectedPaths?: string[]
	// the verdicts that an earlier attempt of this run has given
	earlierAttemptDecisions?: LeadDecisions
	// what the judge looks up in a session of each lead before its verdict. without it the first question decides
	toolCalls?: TestToolCall[]
}

/**
 * Runs the lead pass over the files, and returns the leads that it judged with what the next run starts with.
 */
export async function runLeadPass({
	inspectionKind,
	sourceRead,
	frozenRead,
	files,
	earlierRun,
	selectedPaths,
	earlierAttemptDecisions,
	toolCalls,
}: RunLeadPassOptions): Promise<LeadRun> {
	// start with the notes and the verdicts of the earlier run
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const stubbedJudge = stubReaderAndJudge(inspectionKind, toolCalls)
	const fixturePair = { notes: new Map(earlierRun?.fixturePair.notes) }
	const runOptions: InspectionFinderOptions = {
		inspectionKind,
		sourceRead,
		frozenRead,
		modelFiles: files,
		snapshotFiles: files,
		pass: { ...toFreshInspectionFindingPass(100), leadDecisions: earlierAttemptDecisions },
		fixturePair,
		scopedReads: true,
		readMode: earlierRun ? "incremental" : "full",
		selectedPaths,
		prior: earlierRun?.prior,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		savePass: async () => {},
	}
	const pass = await withInspectionCalls(
		"fixture",
		"finder",
		() => inspectFileLeads(runOptions),
		async () => {},
		{ inspectionKind, inspectionModel: "anthropicStandard", fixtureAnalyzer: "anthropicStandard" },
	)

	// keep the verdicts with the hashes of the files that they read
	const { map, ...readEvidence } = toTestReadEvidence(toStoredInspectionMap(sourceRead.map), LAST_COMMIT_SHA)
	const prior = { ...readEvidence, hashes: toMapFileHashes(map), leadDecisions: pass.leadDecisions }
	return { ...stubbedJudge, fixturePair, prior, map, pass }
}

// answer each request, and return the judged leads and their questions in collections that grow with the run
function stubReaderAndJudge(inspectionKind: InspectionKind, toolCalls: TestToolCall[] = []): StubbedJudge {
	const judgedLeads: string[] = []
	const questions: StubbedJudge["questions"] = new Map()
	stubInspectModel(async (request) => {
		const fileRequest = toFileRequest(request)
		if (fileRequest.kind === "fileRead") {
			return toStubTextTurn(JSON.stringify(toSuspicions(inspectionKind, readSentFiles(fileRequest.body))))
		}

		// make one tool call in each turn of a session
		const judgment = readSentJudgment(fileRequest.body)
		const { leads, anchor } = judgment
		const isSession = fileRequest.kind === "session"
		const earlierTurnCount = ((request.messages as unknown[]).length - 1) / 2
		const nextToolCall = isSession ? toolCalls[earlierTurnCount] : undefined
		if (nextToolCall) {
			return toToolTurn(nextToolCall.name, nextToolCall.input)
		}

		// keep the question about the judged file
		if (!isSession) {
			judgedLeads.push(...leads.map((lead) => `${anchor.path} ${lead.findingType}`))
			questions.getOrInsertComputed(anchor.path, () => []).push(JSON.stringify(judgment))
		}

		// leave the leads open for a session, or reject each of them
		if (toolCalls.length && !isSession) {
			return toStubTextTurn("[]")
		}
		const rejections = leads.map((lead) => toRejection(lead.id, "The code is fine", anchor.path))
		return toStubTextTurn(JSON.stringify(rejections))
	})
	return { judgedLeads, questions }
}

// describe every declaration, and report each line that names a finding type
function toSuspicions(
	inspectionKind: InspectionKind,
	sentFiles: ReturnType<typeof readSentFiles>,
): Record<string, unknown>[] {
	return sentFiles.map(({ id, declarations, source }) => {
		const facts = declarations.map((line) => ({ line, purpose: "Shop", operations: [], flows: [], packages: [] }))
		const leads = source.split("\n").flatMap((sourceLine, i) => {
			const findingType = sourceLine.match(/suspect (\w+)/)?.[1] as InspectionFindingType | undefined
			return findingType
				? [
						{
							kind: inspectionKind,
							subject: FINDING_TYPE_SUBJECTS[findingType],
							findingType,
							line: i + 1,
							strength: "weak",
							reason: "The line names it",
						},
					]
				: []
		})
		return { id, facts, leads }
	})
}
