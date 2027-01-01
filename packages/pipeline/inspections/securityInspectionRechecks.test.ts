import { expect, test } from "bun:test"
import { guidanceEvidence } from "./inspectionGuidanceEvidence"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import {
	SNAPSHOT_FILES,
	setUpRecheckModel,
	TREE_ENTRIES,
	toCheckpointStore,
	toStoredInspectionFinding,
} from "./inspectionRecheckTestFixtures"
import { compareInspectionMaps } from "./inspectionRepositoryMap"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { hasCompleteRechecks, recheckInspectionFindings } from "./recheckInspectionFindings"
import { readTestMap, toTestSnapshotEvidence } from "./sourceReadTestFixtures"

const { sentRequests } = setUpRecheckModel()
test("a Security finding in an unchanged file keeps its local result, and a changed one keeps its limit", async () => {
	// Change a different file while leaving the confirmed finding intact.
	const inspectionFinding = toStoredInspectionFinding("pattern", {
		findingType: "regexDenialOfService",
		fixGuidance: "Bound the pattern",
	})
	const evidenceDigest = guidanceEvidence(toTestSnapshotEvidence(SNAPSHOT_FILES), inspectionFinding).digest
	const recheckOptions = {
		reservedCents: 53000,
		inspectionKind: "security" as const,
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		storedFindings: [{ ...inspectionFinding, evidenceDigest }],
	}

	// Security keeps the unchanged evidence with no call, like the other kinds
	const unchangedResults = await recheckInspectionFindings({
		...recheckOptions,
		fileChanges: { changedPaths: new Set(), unaffectedPaths: new Set([inspectionFinding.filePath]) },
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(0)
	expect(unchangedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium" })

	// Verify the Security prompt and severity after a source change.
	const changedResults = await recheckInspectionFindings({
		...recheckOptions,
		fileChanges: { changedPaths: new Set([inspectionFinding.filePath]), unaffectedPaths: new Set(["api/long.ts"]) },
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(1)
	expect(JSON.stringify(sentRequests[0])).toContain("an earlier Security inspection")
	expect(changedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium", isOnHotPath: false })
})

test("a changed caller makes a Security finding due, and its recheck shows that caller alone", async () => {
	// Import the unchanged handler from a changed route and from an unchanged page.
	const securitySnapshotFiles = new Map([
		["api/admin.ts", 'import { getRow } from "./handler"\nexport const adminRow = getRow'],
		["api/handler.ts", 'export function getRow(c) {\n  return loadRow(c.req.param("id"))\n}'],
		[
			"api/routes.ts",
			'import { getRow } from "./handler"\napp.get("/rows/:id", requireOwner, getRow)\nconst password = "syntheticPassphrase98"',
		],
		["api/unrelated.ts", "export const ignoredValue = 1"],
	])
	// Keep the finding's own evidence the same, so that only its neighbor can make it due.
	const inspectionFinding = toStoredInspectionFinding("access", {
		filePath: "api/handler.ts",
		symbolName: "getRow",
		findingType: "missingAuthorization",
		fixGuidance: "Check the owner",
	})
	const evidenceDigest = guidanceEvidence(toTestSnapshotEvidence(securitySnapshotFiles), inspectionFinding).digest
	const earlierFiles = new Map(securitySnapshotFiles)
	earlierFiles.set("api/routes.ts", 'import { getRow } from "./handler"\napp.get("/rows/:id", getRow)')
	const recheckOptions = {
		reservedCents: 53000,
		inspectionKind: "security" as const,
		snapshotFiles: securitySnapshotFiles,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [...securitySnapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 10 })),
		storedFindings: [{ ...inspectionFinding, evidenceDigest }],
	}
	const recheckAfter = async (previousFiles: Map<string, string>): Promise<void> => {
		const fileChanges = compareInspectionMaps(readTestMap(previousFiles), readTestMap(securitySnapshotFiles))
		await recheckInspectionFindings({ ...recheckOptions, fileChanges, checkpointStore: await toCheckpointStore() })
	}

	// Ask nothing without a change.
	await recheckAfter(securitySnapshotFiles)
	expect(sentRequests).toHaveLength(0)

	// Include the changed route while excluding the unchanged page and unrelated files.
	await recheckAfter(earlierFiles)
	const incrementalRequest = JSON.stringify(sentRequests[0])
	expect(incrementalRequest).toContain("changed file api/routes.ts")
	expect(incrementalRequest).toContain("requireOwner")
	expect(incrementalRequest).not.toContain("adminRow")
	expect(incrementalRequest).not.toContain("ignoredValue")
	expect(incrementalRequest).not.toContain("syntheticPassphrase98")

	// Limit the Full recheck to the handler.
	sentRequests.length = 0
	await recheckInspectionFindings({ ...recheckOptions, checkpointStore: await toCheckpointStore() })
	expect(JSON.stringify(sentRequests[0])).not.toContain("requireOwner")
})

test("Security rechecks keep half the allowance for new reports, and go to findings with a changed cited file first", async () => {
	// Start with an unchanged finding before the affected one.
	const unchangedFinding = toStoredInspectionFinding("unchanged", {
		filePath: "api/long.ts",
		symbolName: "loadAll",
		findingType: "queryInjection",
		startLine: 1,
		endLine: 1,
	})
	const changedFinding = toStoredInspectionFinding("changed", { findingType: "queryInjection" })
	const checkpointStore = await toCheckpointStore()
	await recheckInspectionFindings({
		reservedCents: 53000,
		inspectionKind: "security",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		fileChanges: { changedPaths: new Set(["api/orders.ts"]), unaffectedPaths: new Set(["api/long.ts"]) },
		storedFindings: [unchangedFinding, changedFinding],
		checkpointStore,
	})

	// Prioritize the changed finding within half of the minimum and both findings' share.
	expect(JSON.stringify(sentRequests[0])).toContain("listOrders")
	expect((await checkpointStore.read())?.rechecks?.limitDollars).toBe(7.65)
})

test("a config-only guard update rechecks unchanged work and an uncertain verdict cannot advance coverage", async () => {
	// Pair each unchanged call with the configuration line that can guard it.
	const controls = [
		[
			"unboundedModelSpend",
			"generateText(options)",
			{
				line: 1,
				exactSourceLine: "budget: 20",
				reason: "The proxy now limits spend to the configured budget.",
			},
		],
		[
			"sharedWorkerPool",
			"new Worker(queue)",
			{
				line: 2,
				exactSourceLine: "worker: isolated",
				reason: "The configured worker now uses an isolated queue.",
			},
		],
	] as const
	for (const [findingType, sourceText, guard] of controls) {
		// Leave the original issue open until the recheck decides it.
		const snapshotFiles = new Map([
			["api/orders.ts", `function listOrders(){\n${sourceText}\n}`],
			["proxy.yaml", "budget: 20\nworker: isolated"],
		])
		const storedInspectionFinding = toStoredInspectionFinding("one", {
			findingType,
			qualityEvidence: { sites: [{ path: "api/orders.ts", line: 2 }] },
			fixGuidance: "Stale advice",
			evidenceDigest: "old",
		})
		// Exercise each possible verdict with the same evidence.
		for (const status of ["present", "absent", "uncertain"] as const) {
			// Give only the negative answer a contradiction.
			stubInspectModel(async (request) => {
				sentRequests.push(request)
				return toStubTextTurn(
					JSON.stringify({
						mechanismStatus: status,
						severity: "high",
						isOnHotPath: true,
						reason: status === "absent" ? guard.reason : null,
						contradiction:
							status === "absent"
								? { filePath: "proxy.yaml", line: guard.line, exactSourceLine: guard.exactSourceLine }
								: null,
					}),
				)
			})
			// Give each verdict an independent checkpoint.
			const checkpointStore = await toCheckpointStore()
			const recheckOptions = {
				storedFindings: [storedInspectionFinding],
				snapshotFiles,
				repository: PRIVATE_REPOSITORY,
				treeEntries: [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 10 })),
				checkpointStore,
				inspectionKind: "performance" as const,
				reservedCents: 52500,
				fileChanges: { changedPaths: new Set<string>(), unaffectedPaths: new Set(["api/orders.ts"]) },
			}
			// Read the committed result after rechecking.
			await recheckInspectionFindings(recheckOptions)
			const saved = await checkpointStore.read()
			const recheckResult = saved?.rechecks?.results.one
			expect(JSON.stringify(sentRequests.at(-1))).toContain("worker: isolated")
			expect(recheckResult?.mechanismStatus).toBe(status === "uncertain" ? undefined : status)
			expect(await hasCompleteRechecks(recheckOptions)).toBe(status !== "uncertain")
			// Check the saved contradiction separately from the primary finding location.
			if (status === "absent") {
				expect(saved?.pass.decisions?.at(-1)).toMatchObject({
					stage: "recheck",
					outcome: "removed",
					reason: guard.reason,
					contradiction: { filePath: "proxy.yaml", line: guard.line },
				})
			}
			// Check the evidence retained for a present mechanism.
			if (status === "present") {
				expect(recheckResult).toMatchObject({ severity: "high", isOnHotPath: true })
			}
		}
	}
})
