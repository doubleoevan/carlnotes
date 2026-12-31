// verification tests: a report that passes, a top-level report, the fingerprint of a moved finding, a repeat report,
// and each refusal with a reason the model can correct
import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { toReportTool } from "./inspectionFindingAnswers"
import { runTestPerformanceChecks, toTestSnapshotEvidence } from "./sourceReadTestFixtures"
import {
	toUniqueInspectionFindings,
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"
import {
	MAPPED_SNAPSHOT_FILES,
	ORDERS_FILE_LINES,
	REPORT,
	SNAPSHOT_FILES,
	verifyPerformanceReport,
} from "./verifyInspectionFindingTestFixtures"

// a top-level report that passes every check
const MODULE_REPORT = {
	...REPORT,
	symbolName: MODULE_SYMBOL_NAME,
	findingType: "synchronousIoOnHotPath",
	startLine: 3,
	endLine: 9,
	focusLine: 5,
}

// verify a report that has to pass, and return its finding
function toVerifiedInspectionFinding(
	report: Record<string, unknown>,
	snapshotFiles: Map<string, string> = SNAPSHOT_FILES,
): VerifiedInspectionFinding {
	const verification = verifyPerformanceReport(report, snapshotFiles)
	if (verification.status !== "verified") {
		throw new Error(`the report was refused: ${verification.reason}`)
	}
	return verification.inspectionFinding
}

describe("a verified report", () => {
	// a report inside the file with the symbol in its lines passes, with no sketch as null
	test("accepts a report whose symbol is in its lines", () => {
		const inspectionFinding = toVerifiedInspectionFinding(REPORT)
		expect(inspectionFinding).toMatchObject({ ...REPORT, fixSketch: null })
		expect(inspectionFinding.fingerprint).toMatch(/^[0-9a-f]{64}$/)
	})

	// the same finding ten lines lower, after ten lines added above it, has the same fingerprint
	test("gives a finding ten lines lower the same fingerprint", () => {
		const addedLines = Array.from({ length: 10 }, (_, i) => `const added${i} = ${i}`)
		const movedSnapshotFiles = new Map([["src/orders.ts", [...addedLines, ...ORDERS_FILE_LINES].join("\n")]])
		const movedReport = { ...REPORT, startLine: 50, endLine: 72, focusLine: 61 }
		const movedInspectionFinding = toVerifiedInspectionFinding(movedReport, movedSnapshotFiles)
		expect(movedInspectionFinding.fingerprint).toBe(toVerifiedInspectionFinding(REPORT).fingerprint)
	})

	// a top-level report is verified by its file, its range, and its focus line alone
	test("accepts a top-level report with no name in its lines", () => {
		expect(verifyPerformanceReport({ ...MODULE_REPORT, startLine: 10, endLine: 20, focusLine: 12 }).status).toBe(
			"verified",
		)
	})

	// a sketch of 12 lines passes
	test("accepts a fix sketch of 12 lines", () => {
		const fixSketch = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n")
		expect(toVerifiedInspectionFinding({ ...REPORT, fixSketch }).fixSketch).toBe(fixSketch)
	})

	// a repeat report of a fingerprint replaces the first report's fields, and another type stays beside it
	test("leaves one finding with the later fields for a repeat report", () => {
		const firstInspectionFinding = toVerifiedInspectionFinding(MODULE_REPORT)
		const widenedInspectionFinding = toVerifiedInspectionFinding({ ...MODULE_REPORT, endLine: 34 })
		const otherTypeInspectionFinding = toVerifiedInspectionFinding({ ...MODULE_REPORT, findingType: "unboundedFanOut" })
		expect(
			toUniqueInspectionFindings([firstInspectionFinding, otherTypeInspectionFinding, widenedInspectionFinding]),
		).toEqual([widenedInspectionFinding, otherTypeInspectionFinding])
	})
})

describe("a refused report", () => {
	// each refused report and a word its reason names
	const refusedReports: [string, Record<string, unknown>, string][] = [
		["a missing field", { ...REPORT, symbolName: undefined }, "symbolName"],
		["a finding type outside the kind's list", { ...REPORT, findingType: "hardToFollow" }, "unboundedFanOut"],
		["a missing file", { ...REPORT, filePath: "src/missing.ts" }, "src/missing.ts"],
		["a range past the file's end", { ...REPORT, startLine: 290, endLine: 320, focusLine: 300 }, "300 lines"],
		["a range over 200 lines", { ...REPORT, startLine: 1, endLine: 240, focusLine: 45 }, "200 lines"],
		["a focus line outside the range", { ...REPORT, focusLine: 70 }, "focusLine 70"],
		["a symbol absent from its lines", { ...REPORT, startLine: 50, endLine: 62 }, "OrderService.listOrders"],
		["a mechanism over 300 characters", { ...REPORT, mechanism: "x".repeat(340) }, "mechanism"],
		["a fix over 1,000 characters", { ...REPORT, fix: "x".repeat(1_400) }, "fix"],
		["a fix sketch over 15 lines", { ...REPORT, fixSketch: "line\n".repeat(22) }, "fixSketch"],
		["a top-level focus line outside its range", { ...MODULE_REPORT, focusLine: 14 }, "focusLine 14"],
	]
	for (const [caseName, report, reasonWord] of refusedReports) {
		test(`refuses ${caseName}`, () => {
			const verification = verifyPerformanceReport(report)
			expect(verification).toMatchObject({ status: "refused", reason: expect.stringContaining(reasonWord) })
		})
	}

	// a longer name that holds the segment is no whole word
	test("refuses a symbol that appears only inside a longer name", () => {
		const fileText = "function listOrdersByDay() {\n\treturn db.query()\n}\n"
		const snapshotFiles = new Map([["src/days.ts", fileText]])
		const report = {
			...REPORT,
			filePath: "src/days.ts",
			startLine: 1,
			endLine: 3,
			focusLine: 2,
			symbolName: "listOrders",
		}
		expect(verifyInspectionFinding({ inspectionKind: "performance", report, snapshotFiles }).status).toBe("refused")
	})
})

describe("a report in a file the source reader mapped", () => {
	// the map entry of the file with two classes that each declare listOrders
	const { mapFilesByPath } = toTestSnapshotEvidence(MAPPED_SNAPSHOT_FILES)

	// verify a range of the mapped file
	function verifyRange(
		symbolName: string,
		startLine: number,
		endLine: number,
		reportChanges: Record<string, unknown> = {},
	): ReturnType<typeof verifyInspectionFinding> {
		const report = { ...REPORT, symbolName, startLine, endLine, focusLine: startLine, ...reportChanges }
		return verifyInspectionFinding({
			inspectionKind: "performance",
			report,
			snapshotFiles: MAPPED_SNAPSHOT_FILES,
			mapFilesByPath,
		})
	}

	test("accepts lines inside the symbol, even if its name is on none of them", () => {
		expect(verifyRange("OrderService.listOrders", 50, 60).status).toBe("verified")
		expect(verifyRange("OrderService.listOrders", 38, 64).status).toBe("verified")
		expect(verifyRange("(*OrderService).listOrders", 50, 60).status).toBe("verified")
	})

	test("refuses lines that leave the symbol with the symbol's own lines", () => {
		const reason = "lines 60 to 70 are not inside OrderService.listOrders, which is lines 38 to 64 of src/orders.ts"
		const refusal = { status: "refused" as const, reason, failedRule: "symbolRange" as const }
		expect(verifyRange("OrderService.listOrders", 60, 70)).toEqual(refusal)
	})

	test("the container a report names picks one of two symbols that share a name", () => {
		// a name with no known container may be either symbol
		expect(verifyRange("OrderService.listOrders", 70, 73).status).toBe("refused")
		expect(verifyRange("ArchiveService.listOrders", 70, 73).status).toBe("verified")
		expect(verifyRange("listOrders", 70, 73).status).toBe("verified")
		expect(verifyRange("listOrders", 1, 5)).toMatchObject({
			reason: expect.stringContaining("which is lines 38 to 64 or lines 70 to 74 of src/orders.ts"),
		})
	})

	test("a name the map does not hold has to be in the reported lines", () => {
		expect(verifyRange("readPage", 48, 52).status).toBe("verified")
		expect(verifyRange("readPage", 52, 56).status).toBe("refused")
	})

	test("top-level reports remain valid and a Python function ends before its module-level caller", () => {
		// Reject attribution to a function when the only match is a call outside the body.
		expect(verifyRange(MODULE_SYMBOL_NAME, 1, 20).status).toBe("verified")
		const pythonFiles = new Map([["app/orders.py", "def list_orders():\n    return query()\n\nlist_orders()\n"]])
		const pythonReport = {
			...REPORT,
			filePath: "app/orders.py",
			symbolName: "list_orders",
			startLine: 4,
			endLine: 4,
			focusLine: 4,
		}
		const { mapFilesByPath: pythonMapFiles } = toTestSnapshotEvidence(pythonFiles)
		expect(pythonMapFiles.get("app/orders.py")?.symbols).toHaveLength(1)
		expect(
			verifyInspectionFinding({
				inspectionKind: "performance",
				report: pythonReport,
				snapshotFiles: pythonFiles,
				mapFilesByPath: pythonMapFiles,
			}).status,
		).toBe("refused")
		expect(
			verifyInspectionFinding({
				inspectionKind: "performance",
				report: { ...pythonReport, startLine: 1, endLine: 2, focusLine: 2 },
				snapshotFiles: pythonFiles,
				mapFilesByPath: pythonMapFiles,
			}).status,
		).toBe("verified")
	})

	test("a supporting site is held to its own symbol's lines", () => {
		// a model call with one supporting site in ArchiveService.listOrders
		const controlFields = {
			findingType: "unboundedModelSpend",
			subject: "aiCalls",
			controlCheckExplanation: "No limit on this path",
		}
		const toSupportingSite = (endLine: number): Record<string, unknown> => ({
			filePath: "src/orders.ts",
			symbolName: "ArchiveService.listOrders",
			startLine: 70,
			endLine,
			focusLine: 70,
		})
		const verifySite = (endLine: number): ReturnType<typeof verifyInspectionFinding> =>
			verifyRange("OrderService.listOrders", 50, 60, {
				...controlFields,
				supportingSites: [toSupportingSite(endLine)],
			})

		// the site passes inside its method and is refused past it
		expect(verifySite(74).status).toBe("verified")
		expect(verifySite(76)).toMatchObject({ reason: expect.stringContaining("lines 70 to 74 of src/orders.ts") })
	})

	test("the finder reads the refusal as the report tool's error and corrects it", () => {
		const symbolNames: string[] = []
		const reportTool = toReportTool({
			inspectionKind: "performance",
			snapshotFiles: MAPPED_SNAPSHOT_FILES,
			mapFilesByPath,
			addInspectionFinding: ({ symbolName }) => symbolNames.push(symbolName),
		})

		// the first report leaves the method. the second report stays inside the lines that the refusal named
		const report = { ...REPORT, startLine: 60, endLine: 70, focusLine: 60 }
		expect(reportTool.run(report)).toEqual({
			text: expect.stringContaining("lines 38 to 64"),
			isError: true,
			failedRule: "symbolRange",
		})
		expect(reportTool.run({ ...report, endLine: 64 })).toEqual({ text: "Recorded.", isError: false })
		expect(symbolNames).toEqual(["OrderService.listOrders"])
	})
})

test("Performance checks supporting sites with the primary range and symbol rules", () => {
	// One call and a proxy at module scope.
	const files = new Map([
		...SNAPSHOT_FILES,
		["call.ts", "function ask(){\nreturn generateText(options)\n}"],
		["proxy.yml", "model: paid"],
	])
	const support = { filePath: "proxy.yml", symbolName: MODULE_SYMBOL_NAME, startLine: 1, endLine: 1, focusLine: 1 }
	const call = {
		...REPORT,
		subject: "aiCalls",
		findingType: "unboundedModelSpend",
		filePath: "call.ts",
		symbolName: "ask",
		startLine: 1,
		endLine: 3,
		focusLine: 2,
		controlCheckExplanation: "No budget enforced by the caller or proxy",
		supportingSites: [support],
	}
	const inspectionFinding = toVerifiedInspectionFinding(call, files)
	expect(inspectionFinding.qualityEvidence?.sites).toEqual([
		{ path: "call.ts", line: 2 },
		{ path: "proxy.yml", line: 1 },
	])
	expect(toUniqueInspectionFindings([inspectionFinding, inspectionFinding])).toHaveLength(1)

	// Require the call inside a Kotlin function instead of the function's own declaration.
	files.set("Ask.kt", "suspend fun ask() {\n    chatModel.call(prompt)\n}")
	expect(verifyPerformanceReport({ ...call, filePath: "Ask.kt" }, files).status).toBe("verified")
	expect(verifyPerformanceReport({ ...call, filePath: "Ask.kt", focusLine: 1 }, files).status).toBe("refused")

	// Never retain copied credentials in a verified report or its suggested code.
	const marker = ["sk", "test", "artificial9876543210"].join("_")
	const masked = toVerifiedInspectionFinding({ ...call, mechanism: marker, fix: marker, fixSketch: marker }, files)
	expect(JSON.stringify(masked)).not.toContain(marker)
	for (const invalid of [
		{ filePath: "missing" },
		{ symbolName: "wrong" },
		{ focusLine: 3 },
		{ endLine: 0 },
		{ endLine: 2 },
		{ filePath: "src/orders.ts", endLine: 201 },
	]) {
		expect(verifyPerformanceReport({ ...call, supportingSites: [{ ...support, ...invalid }] }, files).status).toBe(
			"refused",
		)
	}
	for (const invalid of [
		{ controlCheckExplanation: "" },
		{ focusLine: 1 },
		{ focusLine: 3 },
		{ subject: "capacityAndDeploys" },
		{ findingType: "unboundedFanOut" },
		{ focusLine: 4 },
	]) {
		expect(verifyPerformanceReport({ ...call, ...invalid }, files).status).toBe("refused")
	}
	expect(verifyPerformanceReport({ ...REPORT, subject: "frontendRenderingAndBundle" }).status).toBe("verified")
})

test("a disruptive release belongs to its restart instruction and preserves the worker as supporting evidence", () => {
	// keep policy, grace and workload in three independent files.
	const worker = { filePath: "jobs.ts", symbolName: "archive", startLine: 1, endLine: 3, focusLine: 2 }
	const release = { filePath: "ci/publish.yml", symbolName: MODULE_SYMBOL_NAME, startLine: 1, endLine: 2, focusLine: 2 }
	const grace = { ...release, filePath: "workload.yaml", focusLine: 1 }
	const files = new Map([
		[worker.filePath, "function archive(){\nreturn new Worker('archive', run)\n}"],
		[release.filePath, "steps:\n  - run: kubectl rollout restart deployment/archive"],
		[grace.filePath, "kind: Deployment\nterminationGracePeriodSeconds: 5"],
	])
	const fields = {
		...REPORT,
		subject: "capacityAndDeploys",
		findingType: "deployInterruptsLongWork",
		controlCheckExplanation: "Every release cuts the active job short.",
	}

	// require one stable primary citation and fingerprint when the same evidence arrives in either order.
	const misplaced = toVerifiedInspectionFinding({ ...fields, ...worker, supportingSites: [grace, release] }, files)
	const direct = toVerifiedInspectionFinding({ ...fields, ...release, supportingSites: [worker, grace] }, files)
	expect(misplaced).toMatchObject(release)
	expect(misplaced.fingerprint).toBe(direct.fingerprint)
	expect(direct).toMatchObject({
		rolloutWorkerSites: [{ path: worker.filePath, line: 2, symbolName: worker.symbolName }],
	})
	expect(misplaced).toMatchObject({
		rolloutWorkerSites: [{ path: worker.filePath, line: 2, symbolName: worker.symbolName }],
	})
	expect(misplaced.qualityEvidence?.sites).toEqual([
		{ path: release.filePath, line: 2 },
		{ path: worker.filePath, line: 2 },
		{ path: grace.filePath, line: 1 },
	])

	// Preserve the release location when the command selects a namespace or context.
	for (const command of [
		"kubectl -n prod apply -f worker.yaml",
		"kubectl --kubeconfig '/tmp/prod;blue/config' apply -f worker.yaml",
		"docker compose up -d --force-recreate archive",
		"kubectl --context=prod --namespace 'jobs team' apply -f worker.yaml",
	]) {
		files.set(release.filePath, `steps:\n  - run: ${command}`)
		const candidates = runTestPerformanceChecks(files).get("capacityAndDeploys")
		expect(candidates?.some((site) => site.path === release.filePath && site.checkName === "release")).toBe(true)
		const verifiedReleaseFinding = toVerifiedInspectionFinding(
			{ ...fields, ...worker, supportingSites: [grace, release] },
			files,
		)
		expect(verifiedReleaseFinding).toMatchObject(release)
		expect(verifiedReleaseFinding.fingerprint).toBe(direct.fingerprint)
	}

	// Transfer the history of a worker that a Java annotation registers.
	const listenerWorker = { ...worker, filePath: "Jobs.java", symbolName: "Jobs.archive" }
	files.set(listenerWorker.filePath, 'class Jobs {\n@KafkaListener(topics = "archive") void archive(String id) {}\n}')
	const listenerSite = { ...listenerWorker, startLine: 2, endLine: 2 }
	const replacedFinding = toVerifiedInspectionFinding(
		{ ...fields, ...release, supportingSites: [listenerSite, grace] },
		files,
	)
	expect(replacedFinding.rolloutWorkerSites).toEqual([{ path: "Jobs.java", line: 2, symbolName: "Jobs.archive" }])

	// Never transfer the worker's history through a log message.
	const workerSource = files.get(worker.filePath) ?? ""
	files.set(worker.filePath, 'function archive(){\nlogger.info("new Worker registered")\n}')
	const printed = toVerifiedInspectionFinding({ ...fields, ...release, supportingSites: [worker, grace] }, files)
	expect(printed.rolloutWorkerSites).toEqual([])
	files.set(worker.filePath, workerSource)

	// Reject commands printed as quoted text.
	files.set(release.filePath, "steps:\n  - run: echo 'kubectl rollout restart deployment/archive'")
	expect(verifyPerformanceReport({ ...fields, ...worker, supportingSites: [grace, release] }, files).status).toBe(
		"refused",
	)

	// A simulated or printed command is also invalid as the primary line.
	expect(verifyPerformanceReport({ ...fields, ...release, supportingSites: [worker, grace] }, files).status).toBe(
		"refused",
	)
	files.set(release.filePath, "steps:\n  - run: kubectl apply --dry-run=server -f worker.yaml")
	expect(verifyPerformanceReport({ ...fields, ...release, supportingSites: [worker, grace] }, files).status).toBe(
		"refused",
	)

	// Do not match a file name or a later command as the rollout verb.
	files.set(release.filePath, "steps:\n  - run: kubectl -n prod get deployment/apply")
	expect(verifyPerformanceReport({ ...fields, ...worker, supportingSites: [grace, release] }, files).status).toBe(
		"refused",
	)

	// Never guess a release from an unrelated file or accept a fabricated site.
	expect(verifyPerformanceReport({ ...fields, ...worker, supportingSites: [grace] }, files).status).toBe("refused")
	expect(
		verifyPerformanceReport({ ...fields, ...worker, supportingSites: [{ ...release, focusLine: 10 }] }, files).status,
	).toBe("refused")
})
