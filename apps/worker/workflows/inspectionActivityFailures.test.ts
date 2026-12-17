import { expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { type InspectionGap, type InspectionStage, inspectionStages } from "@carlnotes/contracts/inspections"
import { INSPECTION_TASK_QUEUE, INSPECTION_WRITE_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { ApplicationFailure } from "@temporalio/activity"
import {
	ALL_STAGES,
	type InspectionTestActivities,
	setUpInspectionWorkflowTests,
	toInspectionStubs,
	WORKFLOWS_PATH,
} from "./inspectionActivityTestFixtures"
import { runWithTestWorkers } from "./workflowTestFixtures"

const { environment, runInspection } = setUpInspectionWorkflowTests()

// Map each scheduled activity to its observable failure boundary.
const ACTIVITY_CASES = {
	writeInspectionStageActivity: "stage",
	pinInspectionCommitActivity: "pin",
	storeInspectionSnapshotActivity: "snapshot",
	readInspectionContextActivity: "context",
	findInspectionFindingsActivity: "find",
	recheckInspectionFindingsActivity: "recheck",
	compareInspectionFindingsActivity: "compare",
	publishInspectionFallbackActivity: "fallback",
	updateInspectionFieldNotesActivity: "fieldNotes",
	writeInspectionFindingTitlesActivity: "findingTitles",
	rankInspectionFindingsActivity: "rank",
	succeedInspectionActivity: "succeed",
	askInspectionRecordingPauseActivity: "ask",
	recordInspectionPodcastEpisodeTestActivity: "record",
	sendInspectionEmailActivity: "email",
	readInspectionTopicVideoStatusActivity: "video",
	failInspectionActivity: "failure",
} as const satisfies Record<keyof InspectionTestActivities, string>

function assertFaultCoverage(observed: Iterable<string>, covered: Set<string>): void {
	const uncovered = [...observed].filter((name) => !covered.has(name))
	if (uncovered.length) {
		throw new Error(`Missing failure case for ${uncovered.join(", ")}`)
	}
}

type InspectionFaultCase = {
	fault: string
	failureCount: number
	isPublished: boolean
	receiptCount: number
	gaps: InspectionGap[]
}

function toFaultActivities(runs: Map<string, InspectionFaultCase>, observed: Set<string>): InspectionTestActivities {
	const { activities } = toInspectionStubs()
	// wrap the actual registered names so a new scheduled activity cannot silently evade coverage.
	return Object.fromEntries(
		Object.entries(activities).map(([key, activity]) => {
			const name = ACTIVITY_CASES[key as keyof typeof ACTIVITY_CASES]
			return [
				key,
				async (input: string | { inspectionId: string; stage?: InspectionStage; gaps?: InspectionGap[] }) => {
					recordFault(runs, observed, name, input)
					return activity(input as never)
				},
			]
		}),
	)
}

test("every declared stage and scheduled activity has a fault case for every Inspection kind", async () => {
	const runs = new Map<string, InspectionFaultCase>()
	const observed = new Set<string>()
	const activities = toFaultActivities(runs, observed)
	const cases = [
		...Object.values(ACTIVITY_CASES).filter((name) => name !== "stage"),
		...ALL_STAGES.map((stage) => `stage:${stage}`),
	]
	expect(ALL_STAGES).toEqual([...inspectionStages])
	await runWithTestWorkers(
		environment(),
		[
			{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH, activities },
			{ taskQueue: INSPECTION_WRITE_TASK_QUEUE, activities },
		],
		async () => {
			for (const kind of inspectionKinds) {
				const covered = new Set<string>()
				for (const fault of cases) {
					await runFaultCase(runs, kind, fault)
					covered.add(fault)
				}
				// reject additions without failure coverage.
				assertFaultCoverage(observed, covered)
				expect(() => assertFaultCoverage([...observed, "newStage"], covered)).toThrow("newStage")
			}
		},
	)
}, 120000)

for (const kind of inspectionKinds) {
	test(`${kind} completes through simultaneous five percent dependency failures`, async () => {
		// track accepted steps independently of attempts.
		const { activities, failureReasons, steps } = toInspectionStubs()
		const fingerprints = new Set<string>()
		const receipts = new Set<number>()
		const publishedFingerprints: string[] = []
		const metrics: Record<string, number> = {}
		const rates = { storage: 0.05, postgres: 0.05, model: 0.05 }
		// keep all three fault streams reproducible.
		let seed = 11
		const random = (): number => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
			return seed / 4294967296
		}
		// use the same retry envelope during the real workflow's finding activity.
		activities.findInspectionFindingsActivity = async () =>
			inspectionAttempt.run({ metrics, rates, random, deadline: Date.now() + 40000, durable: true }, async () => {
				for (let step = 0; step < 96; step++) {
					const fingerprint = await retryOperation({
						boundary: "model",
						operation: "turn",
						run: async () => `${kind}-${step}`,
					})
					await retryOperation({
						boundary: "postgres",
						operation: "commit",
						run: async () => {
							if (receipts.has(step)) {
								throw ApplicationFailure.nonRetryable("duplicate")
							}
							receipts.add(step)
							fingerprints.add(fingerprint)
						},
					})
					await retryOperation({ boundary: "storage", operation: "write", run: async () => step })
				}
				return "finished" as const
			})
		// publish from committed receipts only.
		activities.compareInspectionFindingsActivity = async () => {
			publishedFingerprints.push(...fingerprints)
			return { newCount: publishedFingerprints.length, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 }
		}
		// require all three faults to fire in every seeded workflow.
		expect(await runInspection(activities)).toBeUndefined()
		expect(failureReasons).toEqual([])
		expect(receipts.size).toBe(96)
		expect(publishedFingerprints).toEqual([...fingerprints])
		expect(steps.filter((step) => step === "email")).toHaveLength(1)
		// require an actual retry on each boundary.
		for (const key of Object.keys(rates)) {
			expect(metrics[`${key}Retries`]).toBeGreaterThan(0)
		}
	}, 60000)
}

function recordFault(
	runs: Map<string, InspectionFaultCase>,
	observed: Set<string>,
	name: string,
	input: string | { inspectionId: string; stage?: InspectionStage; gaps?: InspectionGap[] },
): void {
	const inspectionId = typeof input === "string" ? input : input.inspectionId
	const faultCase = runs.get(inspectionId)
	if (!faultCase) {
		throw ApplicationFailure.nonRetryable("Unknown test Inspection")
	}
	const step = name === "stage" && typeof input !== "string" ? `stage:${input.stage}` : name
	observed.add(step)
	// Enter the fallback or failure branch before injecting its own error.
	if ((name === "compare" && faultCase.fault === "fallback") || (name === "pin" && faultCase.fault === "failure")) {
		throw ApplicationFailure.nonRetryable("Upstream failure")
	}
	if (faultCase.fault === step) {
		faultCase.failureCount++
		throw ApplicationFailure.nonRetryable("Injected failure")
	}
	// Capture only successful publication attempts.
	if ((name === "compare" || name === "fallback") && typeof input !== "string") {
		faultCase.isPublished = true
		faultCase.gaps = input.gaps ?? []
	}
	// The recovery activity publishes committed evidence after a failed workflow command.
	if (name === "failure" && faultCase.receiptCount > 0) {
		faultCase.isPublished = true
	}
}

async function runFaultCase(runs: Map<string, InspectionFaultCase>, kind: string, fault: string): Promise<void> {
	// give each execution its own child id and previously accepted evidence.
	const inspectionId = `${kind}-${fault}-${crypto.randomUUID()}`
	const hasNoReceipts = [
		"failure",
		"stage:pinning",
		"pin",
		"stage:snapshotting",
		"snapshot",
		"stage:reading",
		"stage:finding",
	].includes(fault)
	const faultCase: InspectionFaultCase = {
		fault,
		failureCount: 0,
		receiptCount: hasNoReceipts ? 0 : 1,
		isPublished: false,
		gaps: [],
	}
	runs.set(inspectionId, faultCase)
	await environment()
		.client.workflow.execute("runInspectionWorkflow", {
			taskQueue: INSPECTION_TASK_QUEUE,
			workflowId: inspectionId,
			args: [{ inspectionId, reservedCents: 2000 }],
		})
		.catch(() => undefined)
	expect(faultCase.failureCount).toBeGreaterThan(0)
	if (!hasNoReceipts) {
		expect(faultCase.isPublished).toBe(true)
	}
	// Assert the actual omissions passed to publication.
	const reason = fault === "find" ? "error" : fault === "context" || fault === "recheck" ? fault : undefined
	if (reason) {
		expect(faultCase.gaps).toContainEqual({ reason })
	}
}
