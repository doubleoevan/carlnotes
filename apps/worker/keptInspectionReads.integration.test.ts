// an Inspection that read every area to its end keeps its read if only checks after it are missing. the next Inspection
// reads what changed and makes the missed checks. an issue closes on a model's answer only after such a read of its
// area. each test runs whole Inspections on a real database
import { expect, spyOn, test } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { stubPackageRegistry } from "@carlnotes/pipeline/inspections/packageRegistryTestFixtures"
import { type FileRequest, toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { eq } from "drizzle-orm"
import { FIX_GUIDANCE, toRequestName } from "./findingCheckTestFixtures"
import { loadInspectionRepositoryBaseline } from "./inspectionFindingActivityTestFixtures"
import { testOnDatabase, toMessageResponse, toOutOfCreditResponse } from "./parallelFileReadTestFixtures"
import {
	type InspectFirstCommitOptions,
	inspectFirstCommit,
	inspectNextCommit,
	storeEarlierFinding,
} from "./wholeInspectionTestFixtures"

setUpInspectionRecoveryTests()

// two files with a finding and two whose suspicion is rejected. the one that changes has a folder of its own
const CHANGED_PATH = "scripts/orders1.ts"
const ORDER_FILES = new Map(
	[...toOrderFiles(5)]
		.filter(([filePath]) => filePath !== "src/orders3.ts")
		.map(([filePath, fileText]) => [filePath.replace("src/orders1.ts", CHANGED_PATH), fileText]),
)
const NEXT_ORDER_FILES = new Map(ORDER_FILES).set(CHANGED_PATH, `${ORDER_FILES.get(CHANGED_PATH)}\n// a later rule`)
// the requests of a read that judges the changed file alone
const CHANGED_FILE_REQUESTS = ["fileRead orders1", "judgment orders1", "architecture orders1"]
type StoredFinding = Pick<typeof inspectionFindings.$inferSelect, "filePath" | "status" | "fixGuidance">

testOnDatabase("a second check without an answer keeps the read, and the next Inspection makes it", async (options) => {
	// get no usable answer to the second check of one finding
	const lastInspection = await inspectFirstCommit(options, ORDER_FILES, { toReply: withoutSecondCheckAnswer })
	expect(lastInspection.reportGaps).toEqual([{ reason: "recheck" }, { reason: "guidance" }])
	expect(lastInspection.reportCard?.isPartial).toBe(true)
	expect(lastInspection.readReasons).toContain("incomplete")

	// expect the next one to judge the changed file alone and to check only the finding that was left open
	const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_ORDER_FILES)
	expect(requestNames).toEqual([...CHANGED_FILE_REQUESTS, "recheck orders4", "second check orders4"])
	expect(nextInspection.reportGaps).toBeNull()
	expect(nextInspection.reportCard?.isPartial).toBeFalsy()
	expect(await loadFindings(options.topicId)).toEqual([
		{ filePath: "src/orders2.ts", status: "open", fixGuidance: FIX_GUIDANCE },
		{ filePath: "src/orders4.ts", status: "open", fixGuidance: FIX_GUIDANCE },
	])
})

testOnDatabase(
	"a second Inspection of the same commit judges nothing again and makes the missed check",
	async (options) => {
		await inspectFirstCommit(options, ORDER_FILES, { toReply: withoutSecondCheckAnswer })
		const { nextInspection, requestNames } = await inspectNextCommit(options, ORDER_FILES, {
			commitSha: options.commitSha,
		})
		expect(requestNames).toEqual(["architecture orders1", "recheck orders4", "second check orders4"])
		expect(nextInspection.reportGaps).toBeNull()
	},
)

testOnDatabase("an earlier issue that may have moved keeps the read and stays open", async (options) => {
	// store an issue whose file is gone and whose symbol another file still names
	const earlierFinding = toStoredFinding(await storeEarlierFinding(options, { filePath: "src/removed.ts" }))
	const lastInspection = await inspectFirstCommit(options, ORDER_FILES)
	expect(lastInspection.reportGaps).toEqual([{ reason: "earlierRecheck" }])

	// expect no paid check in the next one, and the same gap and status for the issue
	const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_ORDER_FILES)
	expect(requestNames).toEqual(CHANGED_FILE_REQUESTS)
	expect(nextInspection.reportGaps).toEqual([{ reason: "earlierRecheck" }])
	expect(await loadFindings(options.topicId)).toContainEqual(earlierFinding)
})

testOnDatabase("checks that never ran keep the read, and the next Inspection makes each of them", async (options) => {
	// store an issue whose code changed since its last check, and publish as the workflow does if the check step failed
	await storeEarlierFinding(options, { filePath: "src/orders2.ts" })
	const gapsWithoutChecks: InspectionGap[] = [{ reason: "recheck" }]
	const lastInspection = await inspectFirstCommit(options, ORDER_FILES, { gapsWithoutChecks })
	expect(lastInspection.reportGaps).toEqual(gapsWithoutChecks)

	// expect both checks of all three issues in the next one, although their files did not change since the kept read
	const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_ORDER_FILES)
	const checkNames = ["recheck", "second check"].flatMap((name) =>
		["orders2", "orders2", "orders4"].map((file) => `${name} ${file}`),
	)
	expect(requestNames.toSorted()).toEqual([...CHANGED_FILE_REQUESTS, ...checkNames].toSorted())
	expect(nextInspection.reportGaps).toBeNull()
	const guidanceTexts = (await loadFindings(options.topicId)).map(({ fixGuidance }) => fixGuidance)
	expect(guidanceTexts).toEqual(new Array(3).fill(FIX_GUIDANCE))
})

testOnDatabase(
	"a provider that fails during the checks keeps the read, and the next Inspection makes the rest of them",
	async (options) => {
		// skip the waits between the tries of one request
		spyOn(Bun, "sleep").mockImplementation(async () => {})

		// use up the credit with the first second check. both are sent at once, in either order
		const checkedFiles: string[] = []
		const lastInspection = await inspectFirstCommit(options, ORDER_FILES, {
			checksEnding: "outage",
			toReply: (request) => {
				if (checkedFiles.length) {
					return toOutOfCreditResponse()
				}
				if (toRequestName(request) === "second check") {
					checkedFiles.push(request.file)
				}
				return undefined
			},
		})
		expect(lastInspection.reportGaps).toEqual([{ reason: "outage" }, { reason: "recheck" }])

		// expect the next one to judge the changed file alone and to check only the other finding
		const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_ORDER_FILES)
		const otherFile = checkedFiles[0] === "orders2" ? "orders4" : "orders2"
		expect(requestNames).toEqual([...CHANGED_FILE_REQUESTS, `recheck ${otherFile}`, `second check ${otherFile}`])
		expect(nextInspection.reportGaps).toBeNull()
	},
)

testOnDatabase("an issue whose changed caller was never checked is checked by the next Inspection", async (options) => {
	// store an issue in a file that another folder calls, and let the first Inspection check it
	const importPath = "../src/orders7"
	const snapshotFiles = new Map(ORDER_FILES)
		.set("src/orders7.ts", "export const orders7 = (orders) => orders.map((order) => order.total)")
		.set("api/routes.ts", `import { orders7 } from "${importPath}"\nexport const listTotals = () => orders7([])`)
	await storeEarlierFinding(options, { filePath: "src/orders7.ts", symbolName: "orders7" })
	expect((await inspectFirstCommit(options, snapshotFiles)).reportGaps).toBeNull()

	// change the caller alone and get no usable answer to the recheck that it needs
	snapshotFiles.set("api/routes.ts", `${snapshotFiles.get("api/routes.ts")}\nexport const isPaged = true`)
	const { nextInspection } = await inspectNextCommit(options, snapshotFiles, {
		toReply: (request) => (toRequestName(request) === "recheck" ? toMessageResponse("The list is long.") : undefined),
	})
	expect(nextInspection.reportGaps).toEqual([{ reason: "earlierRecheck" }])

	// expect that recheck in the one after it, although neither the issue's file nor its caller changed again
	snapshotFiles.set(CHANGED_PATH, NEXT_ORDER_FILES.get(CHANGED_PATH) ?? "")
	const { nextInspection: lastInspection, requestNames } = await inspectNextCommit(options, snapshotFiles)
	expect(requestNames).toEqual([...CHANGED_FILE_REQUESTS, "recheck orders7"])
	expect(lastInspection.reportGaps).toBeNull()
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"a package without its release notes keeps the read, and the next Inspection looks up every package again",
	async () => {
		// a package at an exact version, so that its project needs no lockfile
		const packageManifest = { engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }
		const packageFiles = new Map([
			["package.json", JSON.stringify(packageManifest)],
			["src/export.ts", 'import { page } from "pages"\npage()'],
		])
		// refuse its release notes until the next Inspection
		let areReleaseNotesAvailable = false
		const publishedAt = "2026-12-01T00:00:00Z"
		const registry = stubPackageRegistry({
			registryHost: "registry.npmjs.org",
			toRegistryResponse: () =>
				Response.json({
					"dist-tags": { latest: "1.2.0" },
					time: { "1.0.0": publishedAt, "1.2.0": publishedAt },
					versions: { "1.0.0": {}, "1.2.0": {} },
					repository: { url: "git+https://github.com/example/pages.git" },
				}),
			repositories: {
				"example/pages": { releases: [{ tagName: "pages@1.2.0", publishedAt, body: "Correct the readme" }] },
			},
			toFailureResponse: (url) =>
				url.includes("/releases") && !areReleaseNotesAvailable ? new Response("", { status: 503 }) : undefined,
		})
		await withInspectionFixture("upgrades", async (options) => {
			const lastInspection = await inspectFirstCommit(options, packageFiles)
			expect(lastInspection.reportGaps).toEqual([{ reason: "package" }])

			// expect the package's versions and notes again after a commit that leaves the manifest as it is
			areReleaseNotesAvailable = true
			const lastRequestCount = registry.requestedUrls.length
			const nextFiles = new Map(packageFiles).set("src/later.ts", "export const later = 1")
			const { nextInspection } = await inspectNextCommit(options, nextFiles)
			const requestedPaths = registry.requestedUrls.slice(lastRequestCount).map((url) => new URL(url).pathname)
			expect(requestedPaths).toEqual(["/pages", "/repos/example/pages", "/repos/example/pages/releases"])

			// expect no gap in its report
			expect(nextInspection.reportGaps).toBeNull()
			expect(nextInspection.inspectionPackageChanges?.incomplete).toBe(false)
		}).finally(registry.restoreFetch)
	},
	30000,
)

// what leaves a read unfinished, beside a second check without an answer
const UNFINISHED_READS: Record<string, InspectFirstCommitOptions & { gap: InspectionGap["reason"] }> = {
	// one suspicion of an area gets no verdict
	"an area that was not read to its end": {
		gap: "subject",
		passEnding: "partial",
		toReply: ({ file, kind }) => (file === "orders5" && kind !== "fileRead" ? toMessageResponse("[]") : undefined),
	},
	"an architecture read without an answer": {
		gap: "architecture",
		toReply: (request) => (toRequestName(request) === "architecture" ? toMessageResponse("No map") : undefined),
	},
	// the provider refuses every judgment, and the workflow publishes without the checks
	"an outage during the read": {
		gap: "outage",
		passEnding: "outage",
		gapsWithoutChecks: [{ reason: "outage" }],
		toReply: ({ kind }) =>
			kind === "judgment" ? Response.json({ error: { message: "overloaded" } }, { status: 503 }) : undefined,
	},
	"a used-up Budget": { gap: "budget", passEnding: "stoppedAtBudget", findingBudgetCents: 70 },
	"the owner's Stop": {
		gap: "stopped",
		passEnding: "partial",
		toReply: async ({ kind }, inspectionId) => {
			if (kind === "judgment") {
				await db.update(inspections).set({ stopRequestedAt: new Date() }).where(eq(inspections.id, inspectionId))
			}
			return undefined
		},
	},
}
for (const [readEnding, { gap, toReply, ...finishOptions }] of Object.entries(UNFINISHED_READS)) {
	testOnDatabase(`${readEnding} beside a missed check stores no read`, async (options) => {
		// skip the waits between the tries of one request
		spyOn(Bun, "sleep").mockImplementation(async () => {})
		const { reportGaps, reportCard, readEvidence } = await inspectFirstCommit(options, ORDER_FILES, {
			...finishOptions,
			toReply: (request, inspectionId) => toReply?.(request, inspectionId) ?? withoutSecondCheckAnswer(request),
		})
		expect(reportGaps?.map(({ reason }) => reason)).toContain(gap)
		expect(reportCard?.isPartial).toBe(true)
		expect(readEvidence).toBeNull()

		// expect a Topic without a baseline, so that its next read is a full one
		const baseline = await loadInspectionRepositoryBaseline(options.topicId)
		expect(baseline).toEqual({ inspectedCommitSha: null, readBaseline: null })
	})
}

testOnDatabase(
	"an issue that its recheck no longer finds closes after its area was read to the end",
	async (options) => {
		// answer that an earlier issue is gone, and leave one suspicion of its area without a verdict
		const earlierFinding = toStoredFinding(await storeEarlierFinding(options, { filePath: "src/orders2.ts" }))
		const absentReply = {
			mechanismStatus: "absent",
			severity: "high",
			isOnHotPath: true,
			reason: "The query reads one order for each entry of the list.",
			contradiction: {
				filePath: "src/orders2.ts",
				line: 1,
				exactSourceLine: ORDER_FILES.get("src/orders2.ts")?.split("\n")[0],
			},
		}
		const toAbsentReply = (request: FileRequest): Response | undefined =>
			toRequestName(request) === "recheck" ? toMessageResponse(JSON.stringify(absentReply)) : undefined
		const unfinishedRead = UNFINISHED_READS["an area that was not read to its end"]
		const lastInspection = await inspectFirstCommit(options, ORDER_FILES, {
			passEnding: unfinishedRead?.passEnding,
			toReply: (request, inspectionId) => unfinishedRead?.toReply?.(request, inspectionId) ?? toAbsentReply(request),
		})

		// expect the issue to stay open in the partial report
		expect(lastInspection.findingCounts).toMatchObject({ fixedCount: 0, stillOpenCount: 1 })
		expect(await loadFindings(options.topicId)).toContainEqual(earlierFinding)

		// expect the next full read to close it
		const { nextInspection } = await inspectNextCommit(options, ORDER_FILES, {
			readMode: "full",
			toReply: toAbsentReply,
		})
		expect(nextInspection.findingCounts).toMatchObject({ fixedCount: 1 })
		expect(await loadFindings(options.topicId)).toContainEqual({ ...earlierFinding, status: "fixed" })
	},
)

// each issue of the Topic, by file
async function loadFindings(topicId: string): Promise<StoredFinding[]> {
	const findingRows = await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))
	return findingRows
		.map(toStoredFinding)
		.toSorted((firstFinding, secondFinding) => firstFinding.filePath.localeCompare(secondFinding.filePath))
}

// what the tests compare of an issue
function toStoredFinding({ filePath, status, fixGuidance }: StoredFinding): StoredFinding {
	return { filePath, status, fixGuidance }
}

// give no usable answer to the second check of one file
function withoutSecondCheckAnswer(request: FileRequest): Response | undefined {
	return toRequestName(request) === "second check" && request.file === "orders4"
		? toMessageResponse("The list is long.")
		: undefined
}
