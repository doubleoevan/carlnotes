// verification tests: a report that passes, a top-level report, the fingerprint of a moved finding, a repeat report,
// and each refusal with a reason the model can correct
import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { isRolloutInstruction } from "./inspectionRollout"
import { runPerformanceStaticChecks } from "./inspectionStaticChecks"
import {
	toUniqueInspectionFindings,
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"

// a file of 300 lines with the method on line 45 and a top-level read on line 5
const ORDERS_FILE_LINES = Array.from({ length: 300 }, (_, i) => `const value${i + 1} = ${i + 1}`)
ORDERS_FILE_LINES[4] = "const template = readFileSync('page.html')"
ORDERS_FILE_LINES[44] = "async listOrders() {"

// the snapshot of the tests
const SNAPSHOT_FILES = new Map([["src/orders.ts", `${ORDERS_FILE_LINES.join("\n")}\n`]])

// a report that passes every check
const REPORT = {
	filePath: "src/orders.ts",
	symbolName: "OrderService.listOrders",
	findingType: "nPlusOneQuery",
	startLine: 40,
	endLine: 62,
	focusLine: 51,
	mechanism: "Each order loads its customer with one query inside the loop.",
	fix: "Load every customer of the page in one query before the loop.",
	impact: "high",
	severity: "critical",
	isOnHotPath: true,
	subject: "databaseQueries",
	fixEffort: "small",
}

// a top-level report that passes every check
const MODULE_REPORT = {
	...REPORT,
	symbolName: MODULE_SYMBOL_NAME,
	findingType: "synchronousIoOnHotPath",
	startLine: 3,
	endLine: 9,
	focusLine: 5,
}

// verify a report against a snapshot
function verify(
	report: Record<string, unknown>,
	snapshotFiles: Map<string, string> = SNAPSHOT_FILES,
): ReturnType<typeof verifyInspectionFinding> {
	return verifyInspectionFinding({ inspectionKind: "performance", report, snapshotFiles })
}

// verify a report that has to pass, and return its finding
function toVerifiedInspectionFinding(
	report: Record<string, unknown>,
	snapshotFiles: Map<string, string> = SNAPSHOT_FILES,
): VerifiedInspectionFinding {
	const verification = verify(report, snapshotFiles)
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
		expect(verify({ ...MODULE_REPORT, startLine: 10, endLine: 20, focusLine: 12 }).status).toBe("verified")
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
			const verification = verify(report)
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
		expect(verify({ ...call, supportingSites: [{ ...support, ...invalid }] }, files).status).toBe("refused")
	}
	for (const invalid of [
		{ controlCheckExplanation: "" },
		{ focusLine: 1 },
		{ focusLine: 3 },
		{ subject: "capacityAndDeploys" },
		{ findingType: "unboundedFanOut" },
		{ focusLine: 4 },
	]) {
		expect(verify({ ...call, ...invalid }, files).status).toBe("refused")
	}
	expect(verify({ ...REPORT, subject: "frontendRenderingAndBundle" }).status).toBe("verified")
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
		const candidates = runPerformanceStaticChecks(files).get("capacityAndDeploys")
		expect(candidates?.some((site) => site.path === release.filePath && site.checkName === "release")).toBe(true)
		const verifiedReleaseFinding = toVerifiedInspectionFinding(
			{ ...fields, ...worker, supportingSites: [grace, release] },
			files,
		)
		expect(verifiedReleaseFinding).toMatchObject(release)
		expect(verifiedReleaseFinding.fingerprint).toBe(direct.fingerprint)
	}

	// Never transfer the worker's history through a log message.
	const workerSource = files.get(worker.filePath) ?? ""
	files.set(worker.filePath, 'function archive(){\nlogger.info("new Worker registered")\n}')
	const printed = toVerifiedInspectionFinding({ ...fields, ...release, supportingSites: [worker, grace] }, files)
	expect(printed.rolloutWorkerSites).toEqual([])
	files.set(worker.filePath, workerSource)

	// Reject commands printed as quoted text.
	files.set(release.filePath, "steps:\n  - run: echo 'kubectl rollout restart deployment/archive'")
	expect(verify({ ...fields, ...worker, supportingSites: [grace, release] }, files).status).toBe("refused")

	// A simulated or printed command is also invalid as the primary line.
	expect(verify({ ...fields, ...release, supportingSites: [worker, grace] }, files).status).toBe("refused")
	files.set(release.filePath, "steps:\n  - run: kubectl apply --dry-run=server -f worker.yaml")
	expect(verify({ ...fields, ...release, supportingSites: [worker, grace] }, files).status).toBe("refused")

	// Do not match a file name or a later command as the rollout verb.
	files.set(release.filePath, "steps:\n  - run: kubectl -n prod get deployment/apply")
	expect(verify({ ...fields, ...worker, supportingSites: [grace, release] }, files).status).toBe("refused")

	// Never guess a release from an unrelated file or accept a fabricated site.
	expect(verify({ ...fields, ...worker, supportingSites: [grace] }, files).status).toBe("refused")
	expect(verify({ ...fields, ...worker, supportingSites: [{ ...release, focusLine: 10 }] }, files).status).toBe(
		"refused",
	)
})

test("Compose options can precede the forced rollout", () => {
	expect(isRolloutInstruction("docker compose -f worker.yml up -d --force-recreate archive")).toBe(true)
	expect(isRolloutInstruction("docker-compose --project-name=prod up --force-recreate")).toBe(true)
})
test("a release dry run cannot replace a worker", () => {
	// Reject local and server simulations across the supported CLIs.
	expect(isRolloutInstruction("kubectl apply --dry-run=client -f worker.yaml")).toBe(false)
	expect(isRolloutInstruction("kubectl rollout restart deployment/archive --dry-run=server")).toBe(false)
	expect(isRolloutInstruction("helm upgrade app ./chart --dry-run")).toBe(false)
	expect(isRolloutInstruction("docker compose --dry-run up --force-recreate")).toBe(false)
})

test.each([
	"sudo -n kubectl rollout restart deployment/worker",
	"sudo -u deployer -n helm upgrade release chart",
	"sudo --user=deployer aws --region us-east-1 ecs update-service",
	"KUBECONFIG=x kubectl apply -f k8s/",
	'if [ -n "$X" ]; then kubectl rollout restart deploy/w',
	"aws --region us-east-1 ecs update-service",
	"helm --kube-context prod upgrade release chart",
	"flyctl --access-token value deploy",
])("a rollout can follow a shell prefix or a global option in %s", (commandLine) => {
	expect(isRolloutInstruction(commandLine)).toBe(true)
	expect(isRolloutInstruction(`echo "${commandLine.replaceAll('"', "'")}"`)).toBe(false)
	expect(isRolloutInstruction(`${commandLine} --dry-run`)).toBe(false)
})

test("quoted rollout flags keep their meaning without running printed examples", () => {
	// preserve shell argument boundaries in workflow commands
	expect(isRolloutInstruction('kubectl apply "--dry-run=client" -f worker.yaml')).toBe(false)
	expect(isRolloutInstruction("helm upgrade app ./chart '--dry-run'")).toBe(false)
	expect(isRolloutInstruction('kubectl apply --dry-run="server" -f worker.yaml')).toBe(false)
	expect(isRolloutInstruction('kubectl apply --dry-run="false" -f worker.yaml')).toBe(true)
	expect(isRolloutInstruction('docker compose up "--force-recreate"')).toBe(true)
	expect(isRolloutInstruction('echo "kubectl apply -f job.yaml"')).toBe(false)
})
