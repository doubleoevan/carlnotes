import { expect, mock, spyOn, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { toInspectionCoverageSummary } from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_KINDS, type InspectionGap } from "@carlnotes/contracts/inspections"
import { inspectionFetch, withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as modelPrices from "@carlnotes/models/litellmProxy"
import { FABLE_PRICES, inspectionFallbackResponse } from "@carlnotes/models/modelPriceTestFixtures"
import { gradeInspection } from "@carlnotes/pipeline/inspections/compareInspectionFindings"
import { toInspectionEmailProps } from "@carlnotes/pipeline/inspections/inspectionEmailContent"
import { toInspectionFindingChanges } from "@carlnotes/pipeline/inspections/inspectionFindingChanges"
import { toInspectionCheckpointFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { toWrittenInspectionFindings } from "@carlnotes/pipeline/inspections/inspectionReportCard"
import { toInspectionPodcastEpisodePlan } from "@carlnotes/pipeline/inspections/planInspectionPodcastEpisode"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { assembleFixPrompt } from "../apps/api/inspection/assembleFixPrompt"
import { OPTIONS } from "../apps/api/inspection/assembleFixPromptTestFixtures"
import {
	setUpInspectionWorkflowTests,
	toInspectionStubs,
} from "../apps/worker/workflows/inspectionActivityTestFixtures"

const { runInspection } = setUpInspectionWorkflowTests()
const gapReasons = [
	"subject",
	"recheck",
	"budget",
	"stopped",
	"outage",
	"error",
	"static",
	"size",
	"package",
	"guidance",
	"provider",
	"reader",
] as const satisfies InspectionGap["reason"][]
// each gap alone, and the gaps of a source reader that cannot run: every selected file unread and no static checks
const publicationCases: { caseName: string; gapReason: InspectionGap["reason"]; gaps: InspectionGap[] }[] = [
	...gapReasons.map((gapReason) => ({ caseName: gapReason, gapReason, gaps: [{ reason: gapReason }] })),
	{
		caseName: "a source reader that cannot run",
		gapReason: "reader",
		gaps: [{ reason: "reader", items: ["src/orders.ts", "src/users.ts"] }, { reason: "static" }],
	},
]
// Drive the real workflow with fixture evidence and local delivery adapters.
for (const inspectionKind of inspectionKinds) {
	for (const { caseName, gapReason, gaps } of publicationCases) {
		test(`${inspectionKind} retains all deliverables through ${caseName}`, async () => {
			const { activities, steps } = toInspectionStubs()
			const policy = INSPECTION_KINDS[inspectionKind]
			// Use an accepted issue for the selected kind.
			const reports = toInspectionCheckpointFixture(inspectionKind, 1).pass.findings
			const issue = reports[0]
			if (!issue) {
				throw new Error("Missing fixture finding")
			}
			// Exercise the comparison and count duplicate reports once.
			const findingChanges = toInspectionFindingChanges({
				reports,
				inspection: { id: "inspection-1", commitSha: "1f9e8d7", startedAt: new Date() },
				storedFindings: [],
				marksByFindingId: new Map(),
				treePaths: new Set(),
				snapshotFiles: new Map(),
				recheckResults: {},
				preserveUnjudged: true,
			})
			const findings = toWrittenInspectionFindings({ storedFindings: [], changes: findingChanges })
			const finding = {
				...OPTIONS.finding,
				...issue,
				title: null,
				inspectionFindingId: issue.fingerprint,
				status: "open" as const,
				severityRank: null,
			}
			activities.compareInspectionFindingsActivity = async () => {
				const reportCard = gradeInspection({
					inspectionKind: inspectionKind,
					isPartial: true,
					gaps,
					findings,
					inspectedLineCount: 10000,
					fixedCount: 0,
					unfinishedSubjects: gapReason === "subject" ? [...policy.subjects] : [],
				})
				expect(reportCard.isPartial).toBeTrue()
				expect(reportCard.issueCount).toBe(1)
				expect(reportCard.score).toEqual(gapReason === "subject" ? null : expect.any(Number))
				// Build the prompt from the finding that survived comparison.
				const fixPrompts = assembleFixPrompt({ finding, fixSketch: null, shape: policy.fixPromptCases.default.shape })
				expect(fixPrompts[0]?.text).toContain(issue.fix)
				steps.push("report")
				return findingChanges.counts
			}
			// Keep recording, rendering and report mail independent from the grade.
			activities.recordInspectionPodcastEpisodeTestActivity = async () => {
				const episodePlan = toInspectionPodcastEpisodePlan({
					inspectionKind: inspectionKind,
					inspectionFindings: [finding],
					counts: findingChanges.counts,
					dismissedMentionFindingIds: [],
					leftOutModulePaths: [],
					riskPlaces: [],
				})
				expect(episodePlan.chapters[0]).toMatchObject({ inspectionFindingId: issue.fingerprint })
				steps.push("episode")
				return { podcastEpisodeId: "episode-1", isTopicVideoStarted: true }
			}
			activities.sendInspectionEmailActivity = async () => {
				const { sharedProps } = toInspectionEmailProps({
					topic: { id: "topic", name: "Fixture", imageHash: null },
					githubName: "shop",
					githubOwner: "acme",
					commitSha: "1f9e8d7",
					commitSubject: null,
					inspectionKind: inspectionKind,
					counts: findingChanges.counts,
					inspectionFindings: [finding],
					coverage: toInspectionCoverageSummary(gaps),
				})
				expect(sharedProps.inspectionFindings).toHaveLength(1)
				steps.push("email")
			}
			// Assert delivery after the workflow so the retry path cannot hide a failed check.
			await runInspection(activities, true)
			for (const deliveryStage of ["report", "episode", "video", "email"]) {
				expect(steps.filter((workflowStep) => workflowStep === deliveryStage)).toHaveLength(1)
			}
		}, 60000)
	}
}

test("a rejected platform key switches to a permitted model and the run delivers once", async () => {
	const { activities, steps } = toInspectionStubs()
	const attemptedAliases: string[] = []
	const settledReceipts = new Set<string>()
	// Stub only the provider transport, retry timers and price lookup.
	spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	const send = inspectionFetch(
		"health-inspection-performance-full",
		"high",
		async (_, init) => inspectionFallbackResponse(attemptedAliases, init),
		"fullRead",
	)
	activities.findInspectionFindingsActivity = async () => {
		const sleep = spyOn(Bun, "sleep").mockResolvedValue(undefined)
		try {
			// Run the routing policy inside the same activity the workflow retries.
			const providerResponse = await inspectionAttempt.run(
				{ durable: true, deadline: Infinity, rates: {}, metrics: {} },
				() =>
					withInspectionCalls(
						"fixture",
						"finder",
						() =>
							send("http://litellm.test", {
								body: JSON.stringify({ model: "health-inspection-performance-full", max_tokens: 100 }),
							}),
						async (modelAttempt) => {
							if (modelAttempt.status === "succeeded") {
								settledReceipts.add(modelAttempt.id)
							}
						},
						{ inspectionKind: "performance", inspectionModel: "anthropicPremium" },
					),
			)
			// Require a billable success on the allowed route.
			if (!providerResponse.ok) {
				throw new Error("No route completed")
			}
			return "finished"
		} finally {
			sleep.mockRestore()
		}
	}
	// Let Temporal complete its normal publication path.
	try {
		await runInspection(activities)
		// Check the receipt and publication order after the workflow completes.
		expect(attemptedAliases[0]).toBe("health-inspection-performance-full")
		expect(attemptedAliases.at(-1)).toBe("health-inspection-standard-full")
		expect(settledReceipts.size).toBe(1)
		// Check each delivery independently for duplicate work.
		for (const workflowStep of ["compare", "succeed", "email", "record", "video"]) {
			expect(steps.filter((recordedStep) => recordedStep === workflowStep)).toHaveLength(1)
		}
	} finally {
		mock.restore()
	}
}, 60000)
