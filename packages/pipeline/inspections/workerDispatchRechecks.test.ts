import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import type { RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import * as verification from "./verifyInspectionFinding"

afterEach(() => mock.restore())

const dispatch = [
	'import {Worker} from "bullmq"',
	"export function handleOrder(tasks) {",
	'  return new Worker("orders", job => job.name === "summary" ? tasks.summarize(job, {hours:4}) : tasks.pay(job), {concurrency:2})',
	"}",
].join("\n")

async function workerRead(
	confirmed: boolean,
	sharedLimitDollars = 10,
): Promise<{ requests: string[]; options: RecheckInspectionFindingsOptions }> {
	// Simulate a selected neighbor in a changed module with no earlier issue to carry over.
	const pass = toFreshInspectionFindingPass(10)
	pass.ending = { status: "finished", riskPlaces: [] }
	pass.scopePathsBySubject = { capacityAndDeploys: ["orders.js", "separate.js"] }
	const checkpointStore = await toTestCheckpointStore({ pass, sharedLimitDollars })
	const requests: string[] = []
	// Allow the analyst to reject a plausible dispatch despite a positive syntax match.
	stubInspectModel(async (request) => {
		requests.push(JSON.stringify(request))
		return toStubTextTurn(
			JSON.stringify({
				confirmed,
				guidance: confirmed
					? "Route summaries to their own queue. Verify payment latency with both slots occupied."
					: "",
				assessment: { severity: "medium", impact: "high", isOnHotPath: true, fixEffort: "small" },
			}),
		)
	})
	const snapshotFiles = new Map([
		["orders.js", dispatch],
		[
			"separate.js",
			'import {Worker} from "bullmq"\nexport function schedule(tasks){return new Worker("other", tasks.send)}',
		],
		["excluded.js", dispatch],
		["Procfile", "worker: bun commands/process-orders.js"],
	])
	return {
		requests,
		options: {
			inspectionKind: "performance" as const,
			snapshotFiles,
			repository: PRIVATE_REPOSITORY,
			treeEntries: [],
			checkpointStore,
			storedFindings: [],
			reservedCents: 53000,
			unchangedFiles: new Set<string>(),
		},
	}
}

test("confirm an uncovered dispatch once using the complete handlers and process command", async () => {
	const { options, requests } = await workerRead(true)
	await prepareInspectionGuidance(options)
	const saved = await options.checkpointStore.read()
	// Keep the normal verifier's identity and the severity supplied by the independent check.
	expect(requests).toHaveLength(1)
	for (const evidence of ["summarize", "hours:4", "pay(job)", "concurrency:2", "process-orders.js"]) {
		expect(requests[0]).toContain(evidence)
	}
	expect(saved?.pass.findings).toMatchObject([
		{
			filePath: "orders.js",
			symbolName: "handleOrder",
			startLine: 3,
			findingType: "sharedWorkerPool",
			severity: "medium",
			impact: "high",
			isOnHotPath: true,
		},
	])
	expect(saved?.pass.findings[0]?.fixGuidance).toContain("Route summaries")
	expect(saved?.isGuidanceIncomplete).toBeFalsy()
	// Resume after saving the judgment. Never charge twice.
	await prepareInspectionGuidance(options)
	expect(requests).toHaveLength(1)
})

test("complete a locally refused dispatch without recording missing guidance or paying again", async () => {
	// let the judgment confirm the candidate before the local verifier refuses the proposed finding
	const { options, requests } = await workerRead(true)
	const reason = "The pinned registration does not contain the cited call."
	const refusal = { status: "refused" as const, reason, failedRule: "symbolOutsideRange" as const }
	spyOn(verification, "verifyInspectionFinding").mockReturnValue(refusal)
	await prepareInspectionGuidance(options)
	await prepareInspectionGuidance(options)
	const saved = await options.checkpointStore.read()
	// keep one charged refusal without an open finding or a coverage gap
	expect(requests).toHaveLength(1)
	expect(saved?.guidanceDollars).toBeGreaterThan(0)
	expect(saved?.pass.findings).toHaveLength(0)
	expect(saved?.excludedFindingFingerprints).toHaveLength(1)
	expect(saved?.isGuidanceIncomplete).toBeFalsy()
	expect(saved?.unverifiedFingerprints ?? []).toHaveLength(0)
	expect(saved?.pass.decisions).toMatchObject([
		{ stage: "verification", outcome: "rejected", filePath: "orders.js", line: 3, reason },
	])
})

test("respect a rejected dispatch on resume and keep a bare worker out of the queue", async () => {
	const { options, requests } = await workerRead(false)
	await prepareInspectionGuidance(options)
	await prepareInspectionGuidance(options)
	const saved = await options.checkpointStore.read()
	expect(requests).toHaveLength(1)
	// Keep the rejection in the checkpoint instead of offering the same site on recovery.
	expect(saved?.excludedFindingFingerprints).toHaveLength(1)
	expect(saved?.pass.findings).toHaveLength(0)
	expect(saved?.isGuidanceIncomplete).toBeFalsy()
})

test("leave an open pool with a qualified name to the ordinary recheck", async () => {
	const { options, requests } = await workerRead(true)
	options.storedFindings.push(
		toStoredInspectionFinding("prior", {
			filePath: "orders.js",
			startLine: 2,
			endLine: 4,
			symbolName: "Orders.handleOrder",
			findingType: "sharedWorkerPool",
		}),
	)
	// Defer to the earlier finding even if its judgment was inconclusive.
	await prepareInspectionGuidance(options)
	expect(requests).toHaveLength(0)
	expect((await options.checkpointStore.read())?.pass.findings).toHaveLength(0)
})

test("leave full reads alone and record a gap before an incremental recheck without allowance", async () => {
	const { options, requests } = await workerRead(true, 0)
	await prepareInspectionGuidance({ ...options, unchangedFiles: undefined })
	expect((await options.checkpointStore.read())?.isGuidanceIncomplete).toBeFalsy()
	// Preserve the missing decision instead of treating an unchecked hint as a finding.
	await prepareInspectionGuidance(options)
	const saved = await options.checkpointStore.read()
	expect(saved?.isGuidanceIncomplete).toBe(true)
	expect(saved?.pass.findings).toHaveLength(0)
	expect(requests).toHaveLength(0)
})
