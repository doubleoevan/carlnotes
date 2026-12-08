// A paid, paired evaluation. Reuse the same confirmed first commit for both reads of the second.
import { withInspectionCalls, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { unchangedInspectionFiles } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import {
	hasCompleteRechecks,
	type RecheckableInspectionFinding,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { refuseRepositoryRequests } from "./inspectionFixtures"
import { pairedSnapshots } from "./pairedSnapshots"

type Stage = "before" | "full" | "incremental"
type Stored = RecheckableInspectionFinding
type Result = {
	cost: number
	open: Stored[]
	fixed: string[]
	durationMs: number
	complete: boolean
	compactions: number
	calls: number
}
async function measure(
	stage: Stage,
	snapshotFiles: Map<string, string>,
	storedFindings: Stored[],
	selectedPaths?: string[],
): Promise<Result> {
	const started = Date.now()
	const receipts = new Map<string, number | null>()
	const checkpointStore = createMemoryCheckpointStore()
	const treeEntries = [...snapshotFiles].map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))
	const input = {
		inspectionKind: "performance" as const,
		readMode: stage === "incremental" ? ("incremental" as const) : ("full" as const),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		snapshotFiles,
		treeEntries,
		storedFindings,
		checkpointStore,
		reservedCents: 53000,
		selectedPaths,
		unchangedFiles: selectedPaths ? unchangedInspectionFiles(map, current) : undefined,
	}
	return withInspectionCalls(
		`paired-${stage}`,
		"finder",
		async () => {
			const pass = await findInspectionFindings(input)
			await withInspectionStep("recheck", () => recheckInspectionFindings(input))
			await prepareInspectionGuidance(input)
			const final = await checkpointStore.read()
			if (!final) {
				throw new Error("Missing checkpoint")
			}
			const reports = final.pass.findings
			const results = final.rechecks?.results ?? {}
			const fixed = storedFindings.filter((f) => results[f.id]?.mechanismStatus === "absent").map((f) => f.symbolName)
			const open: Stored[] = reports.map((f) => ({ ...f, id: f.fingerprint, status: "open" }))
			for (const stored of storedFindings) {
				if (results[stored.id]?.mechanismStatus === "present" && !open.some((f) => f.id === stored.id)) {
					open.push(stored)
				}
			}
			const complete = await hasCompleteRechecks(input)
			const cost = [...receipts.values()].reduce<number>((sum, price) => {
				if (price === null) {
					throw new Error("Unresolved fixture receipt")
				}
				return sum + price
			}, 0)
			const result = {
				cost,
				complete,
				durationMs: Date.now() - started,
				calls: receipts.size,
				compactions: pass.usage.compactionCount,
				fixed,
				open,
			}
			console.log(
				JSON.stringify({ ...result, stage, open: open.map((f) => [f.filePath, f.symbolName, f.findingType]) }),
			)
			return result
		},
		async (row) => {
			receipts.set(row.id, row.costDollars)
			if (row.durationMs !== null) {
				console.log(
					JSON.stringify({
						stage,
						attempt: row.id,
						role: row.role,
						costDollars: row.costDollars,
						tokens: row.tokens,
						effort: row.effort,
					}),
				)
			}
		},
	)
}

refuseRepositoryRequests()
const { before, after, decision, map, current } = await pairedSnapshots()
console.log(JSON.stringify({ before: map.digest, after: current.digest, decision }))
if (decision.mode !== "incremental") {
	throw new Error("Fixture exceeded the incremental allowance")
}
if (!Bun.argv.includes("--plan")) {
	const initial = await measure("before", before, [])
	const full = await measure("full", after, initial.open)
	const incremental = await measure("incremental", after, initial.open, decision.paths)
	const prior = initial.open.filter((f) => f.symbolName !== "salesExport")
	const retained = prior.every((f) => incremental.open.some((row) => row.id === f.id))
	const both = ["ledgerHistory", "priceList"].every((name) => incremental.open.some((f) => f.symbolName === name))
	const fixed = incremental.fixed.includes("salesExport")
	const complete = [initial, full, incremental].every((result) => result.complete && !result.compactions)
	const ratio = incremental.cost / full.cost
	const passed = both && retained && fixed && complete && ratio <= 0.5
	console.log(JSON.stringify({ both, retained, fixed, complete, ratio, passed }))
	if (!passed) {
		process.exitCode = 1
	}
}
