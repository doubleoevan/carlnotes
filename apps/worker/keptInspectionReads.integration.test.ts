// an Inspection that read every area to its end keeps its read if only checks after it are missing. the next Inspection
// reads what changed and makes the missed checks. each test runs whole Inspections on a real database
import { expect, spyOn, test } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { publishRecoveredInspection } from "@carlnotes/pipeline/inspections/inspectionPublication"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { stubPackageRegistry } from "@carlnotes/pipeline/inspections/packageRegistryTestFixtures"
import { type FileRequest, toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { eq } from "drizzle-orm"
import { loadInspectionRepositoryBaseline, loadInspectionRow } from "./inspectionFindingActivityTestFixtures"
import {
	seedSharedRead,
	startChecks,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
	toMessageResponse,
} from "./parallelFileReadTestFixtures"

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
// the guidance that a second check writes
const FIX_GUIDANCE = "Load one page at a time."

type FinishOptions = {
	passEnding?: string
	// the gaps that the workflow adds because the check step did not run
	gapsWithoutChecks?: InspectionGap[]
}
type InspectionRow = typeof inspections.$inferSelect
type ToReply = (request: FileRequest, inspectionId: string) => Response | undefined | Promise<undefined>

testOnDatabase("a second check without an answer keeps the read, and the next Inspection makes it", async (options) => {
	// get no usable answer to the second check of one finding
	const lastInspection = await inspectFirstCommit(options, { toReply: withoutSecondCheckAnswer })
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
		await inspectFirstCommit(options, { toReply: withoutSecondCheckAnswer })
		const { nextInspection, requestNames } = await inspectNextCommit(options, ORDER_FILES, {
			commitSha: options.commitSha,
		})
		expect(requestNames).toEqual(["architecture orders1", "recheck orders4", "second check orders4"])
		expect(nextInspection.reportGaps).toBeNull()
	},
)

testOnDatabase("an earlier issue that may have moved keeps the read and stays open", async (options) => {
	// store an issue whose file is gone and whose symbol another file still names
	const earlierFinding = await storeEarlierFinding(options, "src/removed.ts")
	const lastInspection = await inspectFirstCommit(options)
	expect(lastInspection.reportGaps).toEqual([{ reason: "earlierRecheck" }])

	// expect no paid check in the next one, and the same gap and status for the issue
	const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_ORDER_FILES)
	expect(requestNames).toEqual(CHANGED_FILE_REQUESTS)
	expect(nextInspection.reportGaps).toEqual([{ reason: "earlierRecheck" }])
	expect(await loadFindings(options.topicId)).toContainEqual(earlierFinding)
})

testOnDatabase("checks that never ran keep the read, and the next Inspection makes each of them", async (options) => {
	// store an issue whose code changed since its last check, and publish as the workflow does if the check step failed
	await storeEarlierFinding(options, "src/orders2.ts")
	const gapsWithoutChecks: InspectionGap[] = [{ reason: "recheck" }]
	const lastInspection = await inspectFirstCommit(options, { gapsWithoutChecks })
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

testOnDatabase("an issue whose changed caller was never checked is checked by the next Inspection", async (options) => {
	// store an issue in a file that another folder calls, and let the first Inspection check it
	const importPath = "../src/orders7"
	const snapshotFiles = new Map(ORDER_FILES)
		.set("src/orders7.ts", "export const orders7 = (orders) => orders.map((order) => order.total)")
		.set("api/routes.ts", `import { orders7 } from "${importPath}"\nexport const listTotals = () => orders7([])`)
	await storeEarlierFinding(options, "src/orders7.ts", "orders7")
	expect((await inspectFirstCommit(options, {}, snapshotFiles)).reportGaps).toBeNull()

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
			const lastInspection = await inspectFirstCommit(options, {}, packageFiles)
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
const UNFINISHED_READS: Record<
	string,
	FinishOptions & { gap: InspectionGap["reason"]; toReply?: ToReply; findingBudgetCents?: number }
> = {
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
	"an outage": {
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
		const { reportGaps, reportCard, readEvidence } = await inspectFirstCommit(options, {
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

// run a full Inspection of the first commit and publish its report
async function inspectFirstCommit(
	options: StoredCheckpointOptions,
	{
		toReply,
		findingBudgetCents,
		...finishOptions
	}: FinishOptions & { toReply?: ToReply; findingBudgetCents?: number } = {},
	snapshotFiles = ORDER_FILES,
): Promise<InspectionRow> {
	const { inspectionId } = options.charge
	await seedSharedRead(options, snapshotFiles, findingBudgetCents)
	stubSharedReadServices(
		snapshotFiles,
		async (request) => (await toReply?.(request, inspectionId)) ?? toCheckReply(request),
	)
	return finishInspection(inspectionId, finishOptions)
}

// run an Inspection's read and its checks, and publish the report as the workflow does
async function finishInspection(
	inspectionId: string,
	{ passEnding = "finished", gapsWithoutChecks }: FinishOptions = {},
): Promise<InspectionRow> {
	expect(await startFindingActivity(inspectionId).passEnding).toBe(passEnding)
	if (!gapsWithoutChecks) {
		expect(await startChecks(inspectionId).ending).toBe("done")
	}
	expect(await publishRecoveredInspection({ inspectionId, gaps: gapsWithoutChecks })).toBe("published")
	return loadInspectionRow(inspectionId)
}

// inspect a later commit on the last Inspection's read, and name each request with its file
async function inspectNextCommit(
	options: StoredCheckpointOptions,
	snapshotFiles: Map<string, string>,
	{
		toReply,
		commitSha = new Bun.CryptoHasher("sha1").update(JSON.stringify([...snapshotFiles])).digest("hex"),
	}: { toReply?: (request: FileRequest) => Response | undefined; commitSha?: string } = {},
): Promise<{ nextInspection: InspectionRow; requestNames: string[] }> {
	const inspectionId = crypto.randomUUID()
	await db.insert(inspections).values({
		id: inspectionId,
		topicId: options.topicId,
		ownerId: options.charge.ownerId,
		inspectionKind: options.inspectionKind ?? "performance",
		githubOwner: "sample",
		repositoryVisibility: "public",
		commitSha,
		trigger: "manual",
		progressRevision: 0,
	})
	// leave the read unbound, so that its plan decides the mode
	await seedSharedRead({ ...options, charge: { ...options.charge, inspectionId } }, snapshotFiles)
	await db.update(inspections).set({ readAlias: null }).where(eq(inspections.id, inspectionId))
	const { requests } = stubSharedReadServices(snapshotFiles, (request) => toReply?.(request) ?? toCheckReply(request))
	const nextInspection = await finishInspection(inspectionId)

	// expect an incremental read whose commit is the next baseline
	expect(nextInspection.readMode).toBe("incremental")
	expect((await loadInspectionRepositoryBaseline(options.topicId)).inspectedCommitSha).toBe(commitSha)
	return { nextInspection, requestNames: requests.map((request) => `${toRequestName(request)} ${request.file}`) }
}

type StoredFinding = Pick<typeof inspectionFindings.$inferSelect, "filePath" | "status" | "fixGuidance">

// store an open issue that an earlier Inspection checked on other code
async function storeEarlierFinding(
	options: StoredCheckpointOptions,
	filePath: string,
	symbolName = "orders2",
): Promise<StoredFinding> {
	const earlierFinding = { filePath, status: "open" as const, fixGuidance: "Add a page limit." }
	await db.insert(inspectionFindings).values({
		...earlierFinding,
		topicId: options.topicId,
		fingerprint: "earlier",
		symbolName,
		findingType: "unboundedQuery",
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		mechanism: "Loads every order.",
		fix: "Use a page limit.",
		evidenceDigest: "of other code",
		impact: "high",
		lastSeenCommitSha: "a".repeat(40),
		symbolLinesHash: "of other code",
	})
	return earlierFinding
}

// each issue of the Topic, by file
async function loadFindings(topicId: string): Promise<StoredFinding[]> {
	const findingRows = await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))
	return findingRows
		.map(({ filePath, status, fixGuidance }) => ({ filePath, status, fixGuidance }))
		.toSorted((firstFinding, secondFinding) => firstFinding.filePath.localeCompare(secondFinding.filePath))
}

// confirm every finding in both of its checks
function toCheckReply(request: FileRequest): Response | undefined {
	switch (toRequestName(request)) {
		case "recheck":
			return toMessageResponse(JSON.stringify({ mechanismStatus: "present", severity: "high", isOnHotPath: true }))
		case "second check":
			return toMessageResponse(JSON.stringify({ confirmed: true, guidance: FIX_GUIDANCE }))
	}
}

// give no usable answer to the second check of one file
function withoutSecondCheckAnswer(request: FileRequest): Response | undefined {
	return toRequestName(request) === "second check" && request.file === "orders4"
		? toMessageResponse("The list is long.")
		: undefined
}

// tell the checks and the architecture read from the requests about files
function toRequestName({ kind, body }: FileRequest): string {
	if (kind !== "other") {
		return kind
	}

	// each check names the fields of its answer
	const requestText = JSON.stringify(body)
	if (requestText.includes("mechanismStatus")) {
		return "recheck"
	}
	return requestText.includes("confirmed") ? "second check" : "architecture"
}
