import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type InspectionModel, inspectionEvalModels } from "@carlnotes/contracts/enums"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import {
	FILE_BATCH_BYTES,
	type FileInput,
	fileBatches,
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
} from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import { readSymbolRanges } from "@carlnotes/pipeline/inspections/inspectionSymbolRanges"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readFileBatch } from "@carlnotes/pipeline/inspections/readFileBatch"
import { redactInspectionModelFiles } from "@carlnotes/pipeline/inspections/redactInspectionModelFiles"
import { privatePath } from "../evalPrivate"
import { readEvidenceKey, scoreFileRead } from "./fileReadScores"
import {
	evalRound,
	evaluationSpend,
	proofAccount,
	proofDirectory,
	proofProxy,
	recordEvalSpend,
	remainingInspectionDollars,
} from "./inspectionEvalSpend"
import { FIXTURE_REPOSITORIES_PATH, loadNamedFixture, refuseRepositoryRequests } from "./inspectionFixtures"

// Refuse all live sources and bind the meter before any model call.
refuseRepositoryRequests()
delete Bun.env.LANGFUSE_PUBLIC_KEY
delete Bun.env.LANGFUSE_SECRET_KEY
const preview = Bun.argv.includes("--plan")
const reader: InspectionModel = inspectionEvalModels.find((name) => name === Bun.argv[2]) ?? "anthropicStandard"
// Require one ledger for every billable role.
if (
	!preview &&
	!Bun.argv.includes("--score") &&
	(reader !== "anthropicStandard" ||
		Bun.env.INSPECTION_EVAL_LEDGER !== privatePath(proofAccount + ".sqlite") ||
		Bun.env.EVAL_BUDGET_NAME !== proofAccount ||
		Bun.env.LITELLM_BASE_URL !== proofProxy)
) {
	// Prevent accidental unmetered execution.
	throw Error("Check the private ledger and isolated proxy")
}
// Load only checked-in fixture trees. Never include labels in the prompt.
const prompt = await fileReadPrompt(reader === "anthropicStandard")
const single = Bun.argv.find((item) => item.startsWith("--single="))?.slice(9)
const cases = []
// Read only the declared fixture roots.
for (const label of [...new Bun.Glob("*/labels*.json").scanSync({ cwd: FIXTURE_REPOSITORIES_PATH })].sort()) {
	const name = label.replace(/\/labels(?:-(\w+))?\.json$/, (_, kind) => (kind ? `/${kind}` : ""))
	const fixture = await loadNamedFixture(name)
	const inspectionKind = fixture.labels.inspectionKind ?? "performance"
	if (inspectionKind === "security" && reader !== "anthropicStandard") {
		continue
	}
	// Preserve the fixture's selected files and masking.
	const { snapshotFiles, repository } = fixture
	const source = await readSnapshotSource({ snapshotFiles, inspectionKind })
	const masked = redactInspectionModelFiles({
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository,
		inspectionKind: "security",
	})
	const selected = single === name ? await fileReadPrompt(reader === "anthropicStandard", inspectionKind) : prompt
	const inputs = fileInputs(source, masked, selected, reader)
	if (inputs.length !== snapshotFiles.size) {
		throw Error(`Incomplete map for ${name}`)
	}
	// Keep the fixture revision beside the masked inputs.
	cases.push({
		source,
		snapshotFiles,
		selected,
		name,
		inspectionKind,
		inputs,
		labels: fixture.labels,
		revision: fixture.commitSha,
	})
}
const swiftOnly = Bun.argv.includes("--swift")
const runs = []
const hintedOnly = Bun.argv.includes("--hinted")
for (const hints of hintedOnly ? [true] : [true, false]) {
	for (const mixed of [false, true]) {
		// Plan each condition separately from the answer key.
		for (const fixture of cases) {
			if ((swiftOnly && fixture.name !== "harbor-orders") || (single && (!hints || fixture.name !== single))) {
				continue
			}
			// Select planted paths without showing their labels to the reader.
			const inputs = fixture.inputs.map((item) => (hints ? item : { ...item, hints: [] }))
			const target = mixed
				? inputs.filter((item) => fixture.labels.plantedFindings.some((plant) => plant.filePath === item.path))
				: inputs
			const batchInputs = [...target]
			// Fill from other fixtures, keeping same-named files distinct by opaque batch index.
			if (mixed) {
				let bytes = target.reduce((total, input) => total + Buffer.byteLength(input.text) + 1, 0)
				for (const other of cases) {
					// Preserve every earlier request by keeping Swift out of older batches.
					if (other.name === "harbor-orders" || other.name.split("/")[0] === fixture.name.split("/")[0]) {
						continue
					}
					// Fill the remaining bytes without repeating the target repository.
					for (const input of other.inputs) {
						const length = Buffer.byteLength(input.text) + 1
						if (bytes + length > FILE_BATCH_BYTES) {
							continue
						}
						// Remove hints only for the diagnostic condition.
						batchInputs.push(
							single
								? {
										...input,
										kinds: fixture.selected.kinds,
										hints: input.hints.filter((hint) => fixture.selected.kinds.includes(hint.kind)),
									}
								: hints
									? input
									: { ...input, hints: [] },
						)
						bytes += length
					}
				}
			}
			// Score a designated file once in each condition.
			if (target.length) {
				runs.push({ fixture, hints, mixed, target, batches: fileBatches(batchInputs) })
			}
		}
	}
}
// Validate partitions before consulting either the cache or the meter.
const selection = Bun.argv
	.find((option) => option.startsWith("--indices="))
	?.slice(10)
	.split(",")
	.map(Number)
const offset = Number(Bun.argv.find((item) => item.startsWith("--from="))?.slice(7) ?? 0)
const stride = Number(Bun.argv.find((item) => item.startsWith("--stride="))?.slice(9) ?? 1)
const matrix = runs.filter(
	(_, index) => (!selection || selection.includes(index)) && index >= offset && (index - offset) % stride === 0,
)
// Reject an empty or invalid selection before scoring.
if (
	!matrix.length ||
	!Number.isSafeInteger(stride) ||
	stride < 1 ||
	!Number.isSafeInteger(offset) ||
	offset < 0 ||
	selection?.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= runs.length)
) {
	// Stop before a vacant selector can earn a pass.
	throw Error("Select at least one valid discovery condition")
}
// Use the same cache identity for pricing and execution.
type Condition = (typeof matrix)[number]
const directory = join(privatePath(proofAccount + ".sqlite"), "..", proofDirectory)
function batchResultPath({ fixture, hints, mixed }: Condition, batch: Condition["batches"][number]): string {
	const key = readEvidenceKey(reader, fixture.selected.identity, fixture.revision, fixture.name, mixed, hints, batch)
	return join(directory, `${key}.json`)
}
// Estimate the selected cache misses from the measured Opus price per payload byte.
const outstanding = matrix.flatMap((condition) =>
	condition.batches.filter((batch) => !existsSync(batchResultPath(condition, batch))),
)
const bytes = outstanding.flat().reduce((sum, range) => sum + range.bytes, 0)
const calls = outstanding.length
const relativePrice: Partial<Record<InspectionModel, number>> = {
	haiku5_5: 0.025,
	anthropicPremium: 2,
	openaiPremium: 2,
	openaiStandard: 0.5,
}
const ratio = relativePrice[reader] ?? 1
const estimate = bytes * (29.8195088 / 2401718) * ratio
console.log(JSON.stringify({ reader, calls, bytes, estimate, remaining: remainingInspectionDollars() }))
// Keep previews and scoring free of provider calls.
if (preview) {
	process.exit(0)
}
if (calls && !Bun.argv.includes("--score") && estimate >= remainingInspectionDollars()) {
	throw Error("Insufficient remaining allowance")
}
mkdirSync(directory, { mode: 0o700, recursive: true })
// Reject an unsafe parent before reading evidence.
if (
	realpathSync(directory) !== directory ||
	!lstatSync(directory).isDirectory() ||
	(lstatSync(directory).mode & 0o077) !== 0
) {
	throw Error("Unsafe evidence folder")
}
// Count every Swift condition and preserve the older production bar.
let missed = 0
const totals = (swiftOnly ? [true, false] : [true]).flatMap((hints) =>
	[false, true].map((mixed) => ({
		hints,
		mixed,
		plants: 0,
		local: 0,
		read: 0,
		delivered: 0,
		changed: 0,
		failed: 0,
		empty: 0,
	})),
)
async function measureRead(
	condition: Condition,
	batch: Condition["batches"][number],
	path: string,
	key: string,
): Promise<void> {
	const { fixture, hints, mixed } = condition
	// Persist ownership before dispatch, including after a lost receipt or process crash.
	writeFileSync(`${path}.claim`, JSON.stringify({ started: Date.now() }), { flag: "wx", mode: 0o600 })
	const started = Date.now()
	const suite = `${single ? "discovery-single" : "discovery"}/${fixture.name}/${Number(hints)}/${Number(mixed)}`
	try {
		const read = await evalRound.run({ suite, round: 1 }, () =>
			withInspectionCalls(
				key,
				"fileRead",
				() => readFileBatch({ batch, inspectionKind: fixture.inspectionKind, system: fixture.selected.system }),
				recordEvalSpend,
				{ inspectionKind: fixture.inspectionKind, inspectionModel: reader },
			),
		)
		writeFileSync(
			path,
			JSON.stringify({
				duration: Date.now() - started,
				notes: [...read.notes],
				empty: read.empty,
				dollars: read.dollars,
			}),
			{ flag: "wx", mode: 0o600 },
		)
	} catch (error) {
		console.error(
			JSON.stringify({
				suite,
				failed: 1,
				duration: Date.now() - started,
				error: error instanceof Error ? error.name : "unknown",
				ledger: evaluationSpend().microdollars,
			}),
		)
		throw error
	}
}

async function readCondition(condition: Condition) {
	const { batches } = condition
	const results = new Map<FileInput, InspectionFileNote>()
	const durations: number[] = []
	let failed = 0,
		empty = 0,
		dollars = 0
	for (const batch of batches) {
		const path = batchResultPath(condition, batch)
		const key = path.slice(directory.length + 1, -5)
		// Reuse only an identical measured condition after a restart.
		if (!existsSync(path)) {
			if (Bun.argv.includes("--score")) {
				failed++
				continue
			}
			await measureRead(condition, batch, path, key)
		}
		// Count omitted records as failures even for clean files.
		if (realpathSync(path) !== path || !lstatSync(path).isFile() || lstatSync(path).nlink !== 1) {
			throw Error("Unsafe evidence")
		}
		// Measure malformed replies alongside their cost.
		const result = JSON.parse(readFileSync(path, "utf8"))
		durations.push(result.duration)
		empty += Number(result.empty)
		dollars += result.dollars
		failed += Number(result.notes.length !== batch.length)
		// Match replies to their designated fixture inputs.
		for (const [index, note] of result.notes) {
			const range = batch[index]
			if (range) {
				results.set(range.input, note)
			}
		}
	}

	return { results, durations, failed, empty, dollars }
}

async function measureCondition(condition: Condition): Promise<void> {
	const { fixture, hints, mixed, target } = condition
	// Keep private notes in memory only while scoring one case.
	const { results, durations, failed, empty, dollars } = await readCondition(condition)
	const leads = target.flatMap((input) =>
		(results.get(input)?.leads ?? []).map((lead) => ({ ...lead, path: input.path })),
	)
	function isInControlSymbol(path: string, symbolName: string, line: number): boolean {
		const mapFile = target.find((input) => input.path === path)?.file
		if (!mapFile) {
			return false
		}
		if (symbolName === "<module>") {
			return !mapFile.symbols.some(
				(symbol) => ["method", "function"].includes(symbol.kind) && symbol.line <= line && symbol.endLine >= line,
			)
		}
		return readSymbolRanges({ mapFile, symbolName }).some((range) => line >= range.startLine && line <= range.endLine)
	}
	// Score the target independently of every filler.
	const scores = await scoreFileRead(fixture, results, target)
	const clean = fixture.labels.cleanSymbols.filter((item) =>
		leads.some(
			(lead) =>
				lead.kind === fixture.inspectionKind &&
				item.filePath === lead.path &&
				isInControlSymbol(item.filePath, item.symbolName, lead.line),
		),
	).length
	const unused = Object.fromEntries(
		prompt.kinds.map((kind) => [
			kind,
			target.reduce(
				(count, input) =>
					count +
					input.hints.filter(
						(hint) =>
							hint.kind === kind &&
							!results.get(input)?.leads.some((lead) => lead.kind === hint.kind && lead.line === hint.line),
					).length,
				0,
			),
		]),
	)
	// Gate only production conditions. Report all denominators and failures.
	const size = target.reduce((sum, input) => sum + Buffer.byteLength(input.text), 0)
	const plants = fixture.labels.plantedFindings.length
	if (hints || swiftOnly) {
		const total = totals.find((item) => item.mixed === mixed && item.hints === hints)
		if (!total) {
			throw Error("Missing batch condition")
		}
		// Count all planted labels even after a missing response.
		total.plants += plants
		total.local += scores.local
		// Record delivery separately from the raw read.
		total.read += scores.readHits
		total.delivered += scores.deliveredHits
		total.changed += scores.moduleChanges
		total.failed += failed
		total.empty += empty
		// Gate independently on the two denominators and response integrity.
		missed += scores.readMisses.length + scores.deliveryMisses.length + failed + empty
	}
	console.log(
		JSON.stringify({
			fixture: fixture.name,
			hints,
			mixed,
			plants,
			...scores,
			clean,
			unused,
			leads: leads.length,
			byKind: Object.fromEntries(prompt.kinds.map((kind) => [kind, leads.filter((item) => item.kind === kind).length])),
			size,
			perMB: (leads.length * 1e6) / Math.max(size, 1),
			dollars,
			durations,
			failed,
			empty,
		}),
	)
}
// Drain outstanding receipts on an interrupted run before releasing the ledger.
let interrupted = false
const queue = [...matrix]
async function measureNextCondition(): Promise<void> {
	while (!interrupted && !evaluationSpend().refused) {
		const condition = queue.shift()
		if (!condition) {
			return
		}
		// Preserve a transport failure while other active holds settle.
		try {
			await measureCondition(condition)
		} catch {
			interrupted = true
		}
	}
}
export async function runFileReadEval(): Promise<number> {
	// Stop before reporting a partial matrix.
	await Promise.all(Array.from({ length: 4 }, measureNextCondition))
	if (interrupted || queue.length || evaluationSpend().refused) {
		return 2
	}
	// Refuse to qualify a partition or diagnostic run.
	console.log(JSON.stringify({ totals, missed, ledger: evaluationSpend().microdollars }))
	if (
		missed ||
		offset ||
		selection ||
		single ||
		(swiftOnly && hintedOnly) ||
		stride !== 1 ||
		// Keep the complete Opus denominator fixed.
		(reader === "anthropicStandard" && totals.some((total) => total.plants !== (swiftOnly ? 3 : 103)))
	) {
		return 1
	}
	return 0
}
// Return a nonzero status to the standalone caller.
if (import.meta.main) {
	process.exitCode = await runFileReadEval()
}
