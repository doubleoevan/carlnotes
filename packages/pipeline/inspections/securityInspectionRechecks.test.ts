import { expect, test } from "bun:test"
import { guidanceEvidence } from "./inspectionGuidanceEvidence"
import {
	SNAPSHOT_FILES,
	setUpRecheckModel,
	TREE_ENTRIES,
	toCheckpointStore,
	toStoredInspectionFinding,
} from "./inspectionRecheckTestFixtures"
import { hasCompleteRechecks, recheckInspectionFindings } from "./recheckInspectionFindings"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

const { sentRequests, recheckModel } = setUpRecheckModel()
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
		treeEntries: TREE_ENTRIES,
		storedFindings: [{ ...inspectionFinding, evidenceDigest }],
	}

	// Security keeps the unchanged evidence with no call, like the other kinds
	const unchangedResults = await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set([inspectionFinding.filePath]),
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(0)
	expect(unchangedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium" })

	// Verify the Security prompt and severity after a source change.
	const changedResults = await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set(["api/long.ts"]),
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(1)
	expect(JSON.stringify(sentRequests[0])).toContain("an earlier Security inspection")
	expect(changedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium", isOnHotPath: false })
})

test("a Security recheck of an incremental read also reads the changed files beside the finding's file", async () => {
	// Import the unchanged handler from a changed route.
	const securitySnapshotFiles = new Map([
		["api/handler.ts", 'export function getRow(c) {\n  return loadRow(c.req.param("id"))\n}'],
		[
			"api/routes.ts",
			'import { getRow } from "./handler"\napp.get("/rows/:id", requireOwner, getRow)\nconst password = "syntheticPassphrase98"',
		],
		["api/unrelated.ts", "export const ignoredValue = 1"],
	])
	const inspectionFinding = toStoredInspectionFinding("access", {
		filePath: "api/handler.ts",
		symbolName: "getRow",
		findingType: "missingAuthorization",
	})
	const recheckOptions = {
		reservedCents: 53000,
		inspectionKind: "security" as const,
		snapshotFiles: securitySnapshotFiles,
		treeEntries: [...securitySnapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 10 })),
		storedFindings: [inspectionFinding],
	}

	// Include the changed route while excluding unrelated files.
	await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set(["api/unrelated.ts"]),
		checkpointStore: await toCheckpointStore(),
	})
	const incrementalRequest = JSON.stringify(sentRequests[0])
	expect(incrementalRequest).toContain("changed file api/routes.ts")
	expect(incrementalRequest).toContain("requireOwner")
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
		treeEntries: TREE_ENTRIES,
		unchangedFiles: new Set(["api/long.ts"]),
		storedFindings: [unchangedFinding, changedFinding],
		checkpointStore,
	})

	// Prioritize the changed finding within the shared allowance.
	expect(JSON.stringify(sentRequests[0])).toContain("listOrders")
	expect((await checkpointStore.read())?.rechecks?.limitDollars).toBe(5)
})

test("a config-only guard update rechecks unchanged work and an uncertain verdict cannot advance coverage", async () => {
	for (const findingType of ["unboundedModelSpend", "sharedWorkerPool"] as const) {
		const sourceText = findingType === "sharedWorkerPool" ? "new Worker(queue)" : "generateText(options)"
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
		for (const status of ["present", "absent", "uncertain"] as const) {
			recheckModel.mechanismStatus = status
			const checkpointStore = await toCheckpointStore()
			const recheckOptions = {
				storedFindings: [storedInspectionFinding],
				snapshotFiles,
				treeEntries: [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 10 })),
				checkpointStore,
				inspectionKind: "performance" as const,
				reservedCents: 52500,
				unchangedFiles: new Set(["api/orders.ts"]),
			}
			// Read the committed result after rechecking.
			await recheckInspectionFindings(recheckOptions)
			const recheckResult = (await checkpointStore.read())?.rechecks?.results.one
			expect(JSON.stringify(sentRequests.at(-1))).toContain("worker: isolated")
			expect(recheckResult?.mechanismStatus).toBe(status === "uncertain" ? undefined : status)
			expect(await hasCompleteRechecks(recheckOptions)).toBe(status !== "uncertain")
			// Check the evidence retained for a present mechanism.
			if (status === "present") {
				expect(recheckResult).toMatchObject({ severity: "high", isOnHotPath: true })
			}
		}
	}
})
