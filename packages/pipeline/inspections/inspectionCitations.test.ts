import { expect, test } from "bun:test"
import type { Anthropic } from "@carlnotes/models/models"
import { type InspectionReadRange, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { createInspectionCitations } from "./inspectionCitations"
import type { InspectionDecision } from "./inspectionDecisions"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { toAnsweredPass, toReportTool } from "./inspectionFindingAnswers"
import { toStubTextTurn } from "./inspectionModelTestStub"
import { toTestSourceRead } from "./sourceReadTestFixtures"

const filePath = "source.ts"
const files = new Map([
	[filePath, "// Return the price.\nexport function getData(){ return price }\nexport function handle(){ return tax }"],
])
const examples = [
	{ path: filePath, line: 2 },
	{ path: filePath, line: 3 },
]
const findingType = "moduleNamingAndComments"

test("retain an accurate comment and too few ordinary examples with long reasons after a complete read", () => {
	const visibleRanges = [{ path: filePath, start: 1, end: 2 }]
	const citations = createInspectionCitations(files, () => visibleRanges, ["namingAndComments"])
	const reason = "The comment accurately describes the return value. ".repeat(12).trim()
	const accurateCommentRejection = {
		findingType,
		reason,
		sites: [
			{ path: filePath, line: 1 },
			{ path: filePath, line: 2 },
		],
	}
	const tooFewExamplesRejection = {
		findingType,
		reason: "Only two ordinary examples appear in this module.",
		sites: examples,
		requiresWholeFile: true,
	}
	expect(citations.toRejectionDecision(accurateCommentRejection)).toBeUndefined()
	expect(citations.toRejectionDecision(tooFewExamplesRejection)).toBeUndefined()
	// supply the last line before processing the final scripted reply
	visibleRanges.push({ path: filePath, start: 3, end: 3 })
	const decisions: InspectionDecision[] = []
	const answer = toStubTextTurn(
		JSON.stringify({ riskPlaces: [], rejections: [accurateCommentRejection, tooFewExamplesRejection] }),
	)
	const pass = toAnsweredPass({
		pass: toFreshInspectionFindingPass(1),
		message: answer as Anthropic.Beta.BetaMessage,
		isLastStep: false,
		answerToolUses() {
			throw new Error("Unexpected tool call")
		},
		onRejection(namingReportInput) {
			const decision = citations.toRejectionDecision(namingReportInput)
			if (decision) {
				decisions.push(decision)
			}
		},
	})
	expect(pass.ending?.status).toBe("finished")
	// require both coordinates, and keep the whole explanation
	expect(decisions).toHaveLength(2)
	expect(decisions[0]?.reason).toBe(reason)
	expect(decisions[1]?.citedSites).toEqual([
		{ filePath, line: 2 },
		{ filePath, line: 3 },
	])
	expect(
		citations.toRejectionDecision({ ...tooFewExamplesRejection, sites: [{ path: "other.ts", line: 2 }] }),
	).toBeUndefined()
	expect(citations.toRejectionDecision({ ...tooFewExamplesRejection, findingType: "duplicateLogic" })).toBeUndefined()
})

test("refuse unseen examples, blank lines and an ordinary group of two", () => {
	const visibleRanges = [{ path: filePath, start: 1, end: 2 }]
	const citations = createInspectionCitations(files, () => visibleRanges)
	const decisions: InspectionDecision[] = []
	const reportTool = toReportTool({
		inspectionKind: "quality",
		snapshotFiles: files,
		citations,
		addInspectionFinding() {
			throw new Error("Accepted a short group")
		},
		onDecision: (decision) => decisions.push(decision),
	})
	const namingReport = {
		filePath,
		findingType,
		subject: "namingAndComments",
		symbolName: "<module>",
		startLine: 1,
		endLine: 3,
		focusLine: 2,
		relatedSites: examples,
		namingEvidence: "ordinary",
		mechanism: "These names hide the cost.",
		fix: "Name what the helpers calculate.",
		severity: "low",
		impact: "low",
		isOnHotPath: false,
		fixEffort: "small",
	}
	expect(reportTool.run(namingReport).text).toContain("complete cited lines")
	// count each site once after both have appeared
	visibleRanges.push({ path: filePath, start: 3, end: 3 })
	expect(reportTool.run(namingReport).text).toContain("3 distinct cited lines")
	expect(decisions.at(-1)?.outcome).toBe("rejected")
	const blankLineCitations = createInspectionCitations(new Map([[filePath, "  "]]), () => visibleRanges)
	expect(blankLineCitations.isSiteVisible({ path: filePath, line: 1 })).toBe(false)
})

test("keep clipped lines out of citations even in a batch", () => {
	const sourceRead = toTestSourceRead({ files: [] })
	const visibleRanges: InspectionReadRange[] = []
	const snapshot = new Map([[filePath, `first\n${"x".repeat(500)}`]])
	const tools = createEvidenceTools(
		snapshot,
		sourceRead.map,
		() => 1,
		{ lines: 10, bytes: 240, hits: 2, searchBytes: 50 },
		(_readRange, visibleRange) => {
			if (visibleRange) {
				visibleRanges.push(visibleRange)
			}
		},
	)
	// keep the complete first line even when the page clips the second
	tools[0]?.run({ paths: [filePath] })
	expect(visibleRanges).toEqual([{ path: filePath, start: 1, end: 1 }])
	expect(createInspectionCitations(snapshot, () => visibleRanges).isSiteVisible({ path: filePath, line: 2 })).toBe(
		false,
	)
})

test("bound and deduplicate coordinates, and reject claims of complete coverage from an excerpt", () => {
	// distinguish an authorized full read from a padded worker excerpt
	const visibleRanges = (): InspectionReadRange[] => [{ path: filePath, start: 1, end: 3 }]
	const fullFileCitations = createInspectionCitations(files, visibleRanges)
	const excerptCitations = createInspectionCitations(
		files,
		visibleRanges,
		undefined,
		new Map([[filePath, "\nworker()\n"]]),
	)
	const site = { path: filePath, line: 2 }
	const queueRejection = {
		findingType: "unwatchedQueue",
		sites: [site, site],
		reason: "One queue measurement",
		requiresWholeFile: true,
	}
	expect(fullFileCitations.toRejectionDecision(queueRejection)?.citedSites).toEqual([{ filePath, line: 2 }])
	expect(excerptCitations.toRejectionDecision(queueRejection)).toBeUndefined()
	// keep the same evidence bound for rejected and reported issues
	const repeatedSites = Array.from({ length: 501 }, () => site)
	expect(fullFileCitations.toRejectionDecision({ ...queueRejection, sites: repeatedSites })).toBeUndefined()
	const namingReportInput = { findingType, filePath, focusLine: 2 }
	expect(fullFileCitations.namingSites({ ...namingReportInput, relatedSites: repeatedSites })).toBeUndefined()
	expect(fullFileCitations.namingSites({ ...namingReportInput, relatedSites: [site, site] })).toEqual([site])
})
