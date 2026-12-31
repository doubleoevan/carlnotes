// the limit that the architecture read and the checks of the findings share: it grows with the findings to check, stays
// inside the reservation and never falls on a resume. a limit that runs out leaves the least severe findings unchecked
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionFindingSeverity } from "@carlnotes/contracts/inspectionFindings"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as proxy from "@carlnotes/models/litellmProxy"
import { FABLE_PRICES } from "@carlnotes/models/modelPriceTestFixtures"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import * as monitoring from "@carlnotes/server/monitoring"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	type InspectionCheckpoint,
	type InspectionCheckpointStore,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndCheckLimitCents } from "./inspectionCost"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { guidanceEvidence } from "./inspectionGuidanceEvidence"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import { SNAPSHOT_FILES, TREE_ENTRIES, toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { toInspectionGaps } from "./inspectionReportCoverage"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import {
	hasCompleteRechecks,
	type RecheckableInspectionFinding,
	type RecheckInspectionFindingsOptions,
	recheckInspectionFindings,
} from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

// each check's request, in the order the model got them
const checkRequests: string[] = []

beforeEach(() => {
	checkRequests.length = 0
	stubChecks()
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
})

// put the spies and the proxy settings back
const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
afterEach(() => {
	mock.restore()
	restoreEnvSettings()
})

// answer every recheck and second check, each at 12 cents, and fail the request given
function stubChecks(failedRequestNumber?: number): void {
	stubInspectModel(async (request) => {
		const requestText = JSON.stringify(request)
		checkRequests.push(requestText)
		if (checkRequests.length === failedRequestNumber) {
			throw new Error("The worker stopped")
		}

		// a recheck finds the problem still there at the severity its text names, and a second check confirms it
		const recheckedSeverity = /Loads the (critical|high|low) list/.exec(requestText)?.[1] ?? "medium"
		const answer = requestText.includes("mechanismStatus")
			? { mechanismStatus: "present", severity: recheckedSeverity, isOnHotPath: false }
			: { confirmed: true, guidance: "Load one page at a time." }
		return { ...toStubTextTurn(JSON.stringify(answer)), usage: toStubUsage(3000) }
	})
}

// a finished pass with one report for each severity, in their order
function toReportedPass(severities: InspectionFindingSeverity[]): InspectionCheckpoint["pass"] {
	return {
		...toFreshInspectionFindingPass(500),
		ending: { status: "finished", riskPlaces: [] },
		findings: severities.map((severity, reportIndex) => ({
			...toStoredInspectionFinding(`report-${reportIndex}`, { severity, mechanism: `Loads list ${reportIndex}.` }),
			focusLine: 2,
			impact: "medium",
			subject: "concurrencyAndJobs",
			fix: "Limit the loads.",
			fixEffort: "small",
			fixSketch: null,
		})),
	}
}

// the options of both check steps over a checkpoint saved with the minimum of $15
async function toCheckOptions(
	options: Partial<RecheckInspectionFindingsOptions> & {
		reservedCents: number
		severities: InspectionFindingSeverity[]
	},
): Promise<RecheckInspectionFindingsOptions & { checkpointStore: InspectionCheckpointStore }> {
	const { severities, ...recheckOptions } = options
	return {
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		storedFindings: [],
		checkpointStore: await toTestCheckpointStore({ pass: toReportedPass(severities), sharedLimitDollars: 15 }),
		...recheckOptions,
	}
}

// run both check steps as the recheck activity does, and return the checkpoint they leave
async function checkFindings(options: RecheckInspectionFindingsOptions): Promise<InspectionCheckpoint> {
	await recheckInspectionFindings(options)
	await prepareInspectionGuidance(options)
	return (await options.checkpointStore.read()) as InspectionCheckpoint
}

// count the checked reports of each severity
function countCheckedSeverities({ pass }: InspectionCheckpoint): Record<string, number> {
	const checkedReports = pass.findings.filter((report) => report.fixGuidance)
	return Object.fromEntries(
		Object.entries(Object.groupBy(checkedReports, ({ severity }) => severity)).map(([severity, reports]) => [
			severity,
			reports.length,
		]),
	)
}

test("a large read gets every one of its 300 findings checked, from a checkpoint saved with the minimum", async () => {
	const options = await toCheckOptions({ reservedCents: 100_000, severities: new Array(300).fill("high") })
	const savedCheckpoint = await checkFindings(options)

	// the checks cost more than twice the minimum
	expect(savedCheckpoint.architecture?.sharedLimitDollars).toBe(60)
	expect(savedCheckpoint.guidanceDollars).toBeGreaterThan(36)
	expect(countCheckedSeverities(savedCheckpoint)).toEqual({ high: 300 })
	expect(await hasCompleteRechecks(options)).toBe(true)
	expect(toInspectionGaps({}, savedCheckpoint, [], false)).toEqual([])
})

test("a small reservation stops at its limit, leaves out only the least severe findings and reports a gap", async () => {
	// $10 above the recording's cents, and the critical findings last
	const severities: InspectionFindingSeverity[] = [
		...new Array(200).fill("low"),
		...new Array(40).fill("medium"),
		...new Array(30).fill("high"),
		...new Array(30).fill("critical"),
	]
	const options = await toCheckOptions({ reservedCents: 2500, severities })
	const savedCheckpoint = await checkFindings(options)

	// the limit is what the reservation has left, and it pays for the most severe findings
	expect(savedCheckpoint.architecture?.sharedLimitDollars).toBe(10)
	const checkedSeverities = countCheckedSeverities(savedCheckpoint)
	expect(checkedSeverities).toMatchObject({ critical: 30, high: 30 })
	expect(checkedSeverities.medium).toBeGreaterThan(20)
	expect(checkedSeverities.low).toBeUndefined()

	// the report keeps every finding and says that its checks are incomplete
	expect(savedCheckpoint.pass.findings).toHaveLength(300)
	expect(await hasCompleteRechecks(options)).toBe(false)
	expect(toInspectionGaps({}, savedCheckpoint, [], false)).toEqual([{ reason: "guidance" }])
})

test("a resumed run keeps the limit of the first one and pays for no check twice", async () => {
	const options = await toCheckOptions({ reservedCents: 100_000, severities: new Array(120).fill("medium") })
	stubChecks(50)
	await expect(checkFindings(options)).rejects.toThrow("The worker stopped")
	const stoppedCheckpoint = await options.checkpointStore.read()
	const paidCheckDollars = stoppedCheckpoint?.guidanceDollars ?? 0
	expect(stoppedCheckpoint?.architecture?.sharedLimitDollars).toBe(33)
	expect(paidCheckDollars).toBeGreaterThan(5)

	// the row's cost holds the checks already paid for, which never count as other spend
	const savedCheckpoint = await checkFindings({ ...options, chargedDollars: paidCheckDollars })
	expect(savedCheckpoint.architecture?.sharedLimitDollars).toBe(33)
	expect(countCheckedSeverities(savedCheckpoint)).toEqual({ medium: 120 })
	expect(checkRequests).toHaveLength(121)
})

test("the limit is never lower than the minimum was, and never more than the reservation has left", () => {
	for (const reservedCents of [0, 2000, 3100, 12_000, 60_000]) {
		for (const spentDollars of [0, 15, 90, 400]) {
			for (const reportCount of [0, 1, 40, 300]) {
				// the amount before the limit grew with the findings, and what the reservation leaves
				const remainingReservationCents = reservedCents - spentDollars * 100 - 1500
				const earlierLimitCents = Math.max(0, Math.min(1500, remainingReservationCents))
				const pass = { ...toReportedPass(new Array(reportCount).fill("high")), spentDollars }
				const checkpoint = { pass, architecture: null, rechecks: null }

				// the limit lies between the two and never grows past its share for each finding
				const limitCents = toArchitectureAndCheckLimitCents({ inspectionKind: "quality", reservedCents, checkpoint })
				expect(limitCents).toBeGreaterThanOrEqual(earlierLimitCents)
				expect(limitCents).toBeLessThanOrEqual(Math.max(0, remainingReservationCents))
				expect(limitCents).toBeLessThanOrEqual(1500 + reportCount * 15)
			}
		}
	}
})

test("a saved limit stays after its findings leave the read, and Tech Stack keeps the minimum", () => {
	// a limit that an earlier step saved for 300 findings
	const architecture = { read: { components: [], edges: [], groups: [], riskPlaces: [] }, dollars: 5 }
	const checkpoint = {
		pass: toReportedPass(["high"]),
		architecture: { ...architecture, sharedLimitDollars: 60 },
		rechecks: { limitDollars: 20, spentDollars: 4, results: {} },
		guidanceDollars: 6,
	}
	const options = { inspectionKind: "performance", reservedCents: 100_000, checkpoint } as const
	expect(toArchitectureAndCheckLimitCents(options)).toBe(6000)

	// the row's cost of the architecture read and the checks is not taken from their own limit
	expect(toArchitectureAndCheckLimitCents({ ...options, reservedCents: 7500, chargedDollars: 15 })).toBe(6000)
	expect(toArchitectureAndCheckLimitCents({ ...options, reservedCents: 7500, chargedDollars: 16 })).toBe(5900)

	// a package upgrade needs no check
	const upgradesPass = toReportedPass(new Array(50).fill("high"))
	const upgradesCheckpoint = { pass: upgradesPass, architecture: null, rechecks: null }
	expect(
		toArchitectureAndCheckLimitCents({ ...options, inspectionKind: "upgrades", checkpoint: upgradesCheckpoint }),
	).toBe(1500)
})

test("findings that an earlier Inspection left unchecked go before all but the critical ones, in unchanged files too", async () => {
	// a confirmed finding with its guidance, an unchecked one, and a critical and a high one with outdated guidance
	const checkedFinding = toStoredInspectionFinding("checked", { fixGuidance: "Add a page limit" })
	const evidenceDigest = guidanceEvidence(toTestSnapshotEvidence(SNAPSHOT_FILES), checkedFinding).digest
	const toStoredFinding = (id: string, fields: Partial<RecheckableInspectionFinding>): RecheckableInspectionFinding =>
		toStoredInspectionFinding(id, { mechanism: `Loads the ${id} list.`, ...fields })
	const outdatedGuidance = { fixGuidance: "Add a page limit", evidenceDigest: "outdated" }
	const options = await toCheckOptions({
		reservedCents: 50_000,
		severities: [],
		unchangedFiles: new Set(SNAPSHOT_FILES.keys()),
		storedFindings: [
			{ ...checkedFinding, evidenceDigest },
			toStoredFinding("high", { severity: "high", ...outdatedGuidance }),
			toStoredFinding("unchecked", { severity: "low" }),
			toStoredFinding("critical", { severity: "critical", ...outdatedGuidance }),
		],
	})
	const savedCheckpoint = await checkFindings(options)

	// each is rechecked and then checked in that order, and the confirmed one needs no call
	const requestedLists = checkRequests.map((request) => /Loads the (\w+) list/.exec(request)?.[1])
	expect(requestedLists).toEqual(["critical", "unchecked", "high", "critical", "unchecked", "high"])
	expect(savedCheckpoint.rechecks?.results.unchecked?.fixGuidance).toBe("Load one page at a time.")
	expect(await hasCompleteRechecks(options)).toBe(true)
})

test("rechecks leave half of a small allowance for a new critical finding", async () => {
	// $1.20 for 40 stored findings and one critical report
	const storedFindings = Array.from({ length: 40 }, (_, findingIndex) =>
		toStoredInspectionFinding(`stored-${findingIndex}`, { mechanism: `Reads page ${findingIndex}.` }),
	)
	const options = await toCheckOptions({ reservedCents: 1620, severities: ["critical"], storedFindings })
	const savedCheckpoint = await checkFindings(options)
	expect(savedCheckpoint.rechecks?.limitDollars).toBeCloseTo(0.6)
	expect(countCheckedSeverities(savedCheckpoint)).toEqual({ critical: 1 })
})

test("a stored critical finding and earlier unchecked ones get their second check before a new high one", async () => {
	// $3 for 60 new high findings, a stored critical one with outdated guidance and five that never got their check
	const outdatedGuidance = { fixGuidance: "Add a page limit", evidenceDigest: "outdated" }
	const storedFindings = [
		...Array.from({ length: 5 }, (_, findingIndex) =>
			toStoredInspectionFinding(`unchecked-${findingIndex}`, { severity: "low", mechanism: `Reads ${findingIndex}.` }),
		),
		toStoredInspectionFinding("critical", {
			severity: "critical",
			mechanism: "Loads the critical list.",
			...outdatedGuidance,
		}),
	]
	const options = await toCheckOptions({ reservedCents: 1800, severities: new Array(60).fill("high"), storedFindings })
	const savedCheckpoint = await checkFindings(options)

	// all six have their guidance, and the limit ends among the new findings
	const recheckResults = Object.values(savedCheckpoint.rechecks?.results ?? {})
	expect(recheckResults.map((result) => result.fixGuidance)).toEqual(new Array(6).fill("Load one page at a time."))
	expect(savedCheckpoint.architecture?.sharedLimitDollars).toBe(3)
	expect(countCheckedSeverities(savedCheckpoint).high).toBeLessThan(20)
	expect(await hasCompleteRechecks(options)).toBe(false)
})

test("a stored finding goes by the severity that its recheck found", async () => {
	// $3 for ten stored critical findings that are low by now, and 60 new high ones
	const storedFindings = Array.from({ length: 10 }, (_, findingIndex) =>
		toStoredInspectionFinding(`stored-${findingIndex}`, {
			severity: "critical",
			mechanism: `Loads the low list ${findingIndex}.`,
			fixGuidance: "Add a page limit",
			evidenceDigest: "outdated",
		}),
	)
	const options = await toCheckOptions({ reservedCents: 1800, severities: new Array(60).fill("high"), storedFindings })
	const savedCheckpoint = await checkFindings(options)

	// the new ones take what the rechecks left
	const recheckResults = Object.values(savedCheckpoint.rechecks?.results ?? {})
	expect(recheckResults.map((result) => result.severity)).toEqual(new Array(10).fill("low"))
	expect(recheckResults.some((result) => result.fixGuidance)).toBe(false)
	expect(countCheckedSeverities(savedCheckpoint).high).toBeGreaterThan(12)
})

test("a check whose highest price no longer fits is left to the next Inspection without an error", async () => {
	// call the real client, which holds the highest price of a call before it sends one
	mock.restore()
	Bun.env.LITELLM_BASE_URL = "http://127.0.0.1:1"
	Bun.env.LITELLM_MASTER_KEY = "test"
	const reportError = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	spyOn(proxy, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	spyOn(proxy, "configuredModelId").mockReturnValue("anthropic/claude-fable-5-2")
	const options = await toCheckOptions({
		reservedCents: 1600,
		severities: ["high"],
		storedFindings: [
			toStoredInspectionFinding("stored", { mechanism: "Reads every page.", findingType: "nPlusOneQuery" }),
		],
	})
	options.checkpointStore.flush = async () => {}

	// $1 is left, less than one call may cost
	const activityAttempt = { rates: {}, metrics: {}, deadline: Date.now() + 60_000 }
	const savedCheckpoint = await inspectionAttempt.run(activityAttempt, () =>
		withInspectionCalls(
			"inspection-1",
			"recheck",
			() => checkFindings(options),
			async () => {},
			{
				inspectionKind: "performance",
				inspectionModel: "openaiStandard",
			},
		),
	)
	expect(savedCheckpoint.architecture?.sharedLimitDollars).toBe(1)
	expect(savedCheckpoint.isGuidanceIncomplete).toBe(true)
	expect(savedCheckpoint.pass.findings).toHaveLength(1)
	expect(savedCheckpoint.rechecks?.results ?? {}).toEqual({})
	expect(reportError).not.toHaveBeenCalled()
})
