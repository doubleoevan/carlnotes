import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { currentGuidanceEvidence, guidanceEvidence, readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { inheritedFinderCents, prepareResume } from "./restoreInspectionCheckpoint"
import { restoreReaderTestSettings, toTestSnapshotEvidence, useMissingReaderBinary } from "./sourceReadTestFixtures"

// put the spies and the reader settings back
afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test("guidance evidence with a missing binary reads the cited lines on a degraded map", async () => {
	useMissingReaderBinary()
	const fileText = "export function listOrders() {\n\treturn db.select()\n}\n"
	const snapshotEvidence = await readSnapshotEvidence({
		snapshotFiles: new Map([["api/orders.ts", fileText]]),
		inspectionKind: "performance",
	})

	// the cited lines are read from the file, with no dependency that a map would name
	const degradedGuidanceEvidence = guidanceEvidence(snapshotEvidence, {
		filePath: "api/orders.ts",
		symbolName: "listOrders",
		startLine: 1,
		endLine: 3,
	})
	expect(degradedGuidanceEvidence.lines.text).toContain("return db.select()")
	expect(degradedGuidanceEvidence.dependencies).toEqual([])
})

test("refresh guidance for changed implementations and reuse it for unrelated edits", () => {
	const caller = 'import {load} from "./load"\nexport function list(){return load()}\nexport function other(){return 1}'
	const finding = { filePath: "entry.ts", symbolName: "list", startLine: 2, endLine: 2 }
	const evidence = (source: string, helper: string): ReturnType<typeof guidanceEvidence> =>
		guidanceEvidence(
			toTestSnapshotEvidence(
				new Map([
					["entry.ts", source],
					["load.ts", helper],
				]),
			),
			finding,
		)
	const original = evidence(caller, "export function load(){return 2}")
	expect(original.dependencies).toHaveLength(1)
	expect(evidence(caller, "export function load(){return 3}").digest).not.toBe(original.digest)
	expect(evidence(caller.replace("return 1", "return 0"), "export function load(){return 2}").digest).toBe(
		original.digest,
	)
})

test("a caller, proxy, retry policy or worker change invalidates an unchanged operation", () => {
	// Reuse the shared encrypted site representation.
	const modelSpendInspectionFinding = {
		id: "1",
		status: "open" as const,
		fingerprint: "f",
		filePath: "ask.ts",
		symbolName: "ask",
		startLine: 1,
		endLine: 1,
		findingType: "unboundedModelSpend" as const,
		mechanism: "No budget",
		severity: "medium" as const,
		isOnHotPath: false,
		qualityEvidence: { sites: [{ path: "ask.ts", line: 1 }] },
	}
	const files = new Map([
		["ask.ts", 'export function ask(){return generateText(options)}\nimport {log} from "./log"'],
		["log.ts", "export function log(value){return value}"],
		["other.ts", 'import {log} from "./log"\nlog(1)'],
		["job.ts", 'import {ask} from "./ask"\nask()'],
		["proxy.yaml", "model: paid"],
	])
	const original = currentGuidanceEvidence(toTestSnapshotEvidence(files), modelSpendInspectionFinding)
	const unrelated = new Map([
		...files,
		["other.ts", 'import {log} from "./log"\nlog(2)'],
		["deploy.yaml", "kind: Deployment"],
	] as [string, string][])
	expect(currentGuidanceEvidence(toTestSnapshotEvidence(unrelated), modelSpendInspectionFinding).digest).toBe(
		original.digest,
	)
	for (const [path, source] of [
		["proxy.yaml", "budget: 100"],
		["job.ts", 'import {ask} from "./ask"\nreserveBudget()'],
		["retry.ts", "if(nonRetryable) return"],
		["worker.ts", "limit(1)"],
	] as const) {
		const updated = currentGuidanceEvidence(
			toTestSnapshotEvidence(new Map([...files, [path, source]])),
			modelSpendInspectionFinding,
		)
		expect(updated.digest).not.toBe(original.digest)
		expect(JSON.stringify(updated.inspectionGuidanceEvidence)).toContain(source.split("\n").at(-1) ?? source)
	}
})

test("independent guidance sees inherited guards and a bypass, and keeps a finding with incomplete guidance", async () => {
	// The exceptional caller bypasses a reservation. Other controls are implemented outside the client.
	const exampleValue = "demoPassphraseForTests"
	const snapshotFiles = new Map([
		["workerSettings.ts", `const password = "${exampleValue}" // queue limit`],
		["ask.ts", "export function ask(){return generateText(options)}"],
		["service.ts", 'import {ask} from "./ask"\nexport function run(){return ask()}'],
		["caller.ts", 'import {run} from "./service"\nexport function submit(){reserveBudget();return run()}'],
		["manual.ts", 'import {ask} from "./ask"\nexport function manual(){return ask()}'],
		["proxy.yml", "caching: enabled\nrate_limit_recovery: bounded\nretry: transient_only\nmax_concurrency: 2"],
	])
	const pass = toFreshInspectionFindingPass(100)
	pass.ending = { status: "finished", riskPlaces: [] }
	pass.findings = (
		["unboundedModelSpend", "uncachedRepeatedPrompt", "unboundedModelConcurrency", "modelCallWithoutDeadline"] as const
	).map((findingType) => ({
		findingType,
		subject: "aiCalls",
		fingerprint: findingType,
		filePath: "ask.ts",
		symbolName: "ask",
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		severity: "medium",
		impact: "medium",
		isOnHotPath: false,
		mechanism: "Check the unguarded path.",
		fix: "Enforce the control.",
		fixEffort: "small",
		fixSketch: null,
		qualityEvidence: {
			sites: [
				{ path: "ask.ts", line: 1 },
				{ path: findingType === "modelCallWithoutDeadline" ? "removed.yml" : "manual.ts", line: 2 },
			],
		},
	}))
	const checkpointStore = await toTestCheckpointStore({ pass })

	// Exercise the bundled confirmation prompt and accept only the bypass in these scripted verdicts.
	const inputs: string[] = []
	stubInspectModel(async (request) => {
		const input = JSON.stringify(request)
		inputs.push(input)
		const confirmed = input.includes("unboundedModelSpend")
		const caching = input.includes("uncachedRepeatedPrompt")
		return toStubTextTurn(
			JSON.stringify({
				confirmed,
				reason: confirmed
					? null
					: caching
						? "The proxy caches repeated prompts."
						: "The proxy limits concurrent requests to two.",
				contradiction: confirmed
					? null
					: {
							filePath: "proxy.yml",
							line: caching ? 1 : 4,
							exactSourceLine: caching ? "caching: enabled" : "max_concurrency: 2",
						},
				guidance: confirmed ? `Reserve before manual calls. Test exhaustion. ${exampleValue}` : "",
			}),
		)
	})
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		checkpointStore,
		storedFindings: [],
		reservedCents: 53000,
		treeEntries: [],
	})
	const saved = await checkpointStore.read()
	expect(inputs).toHaveLength(3)
	expect(JSON.stringify(inputs)).not.toContain(exampleValue)
	expect(saved?.pass.findings[0]?.fixGuidance).not.toContain(exampleValue)
	for (const input of inputs) {
		expect(input).toContain("inspectionGuidanceEvidence")
		for (const control of [
			"reserveBudget",
			"manual",
			"caching: enabled",
			"rate_limit_recovery: bounded",
			"retry: transient_only",
		]) {
			expect(input).toContain(control)
		}
	}
	expect(saved?.pass.findings.map((row) => row.findingType)).toEqual([
		"unboundedModelSpend",
		"modelCallWithoutDeadline",
	])
	expect(saved?.excludedFindingFingerprints).toEqual(["uncachedRepeatedPrompt", "unboundedModelConcurrency"])
	expect(saved?.isGuidanceIncomplete).toBe(true)
})

test("a marked fix stays unverified on a rejected, missing or cut confirmation", async () => {
	// Each stored row has an initial positive verdict but lacks a complete second check.
	const pass = toFreshInspectionFindingPass(10)
	const storedFindings = ["rejected", "missing", "cut"].map((id) => ({
		id,
		fingerprint: id,
		status: "fixedUnverified" as const,
		filePath: "call.ts",
		symbolName: "ask",
		findingType: "unboundedModelSpend" as const,
		qualityEvidence: { sites: [{ path: id === "missing" ? "gone.ts" : "call.ts", line: 1 }] },
		startLine: 1,
		endLine: 1,
		mechanism: "Missing budget",
		severity: "high" as const,
		isOnHotPath: true,
	}))
	const checkpointStore = await toTestCheckpointStore({
		pass,
		rechecks: {
			limitDollars: 10,
			spentDollars: 0,
			results: Object.fromEntries(
				storedFindings.map(({ id }) => [id, { mechanismStatus: "present" as const, isCut: id === "cut" }]),
			),
		},
	})
	stubInspectModel(async () => toStubTextTurn(JSON.stringify({ confirmed: false, guidance: "" })))
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles: new Map([["call.ts", "function ask(){return generateText({})}"]]),
		repository: PRIVATE_REPOSITORY,
		checkpointStore,
		storedFindings,
		reservedCents: 53000,
		treeEntries: [],
	})

	// Comparison can reopen a fix only when a confirmed result survives.
	const saved = await checkpointStore.read()
	expect(saved?.rechecks?.results).toEqual({})
	expect(saved?.isGuidanceIncomplete).toBe(true)
})

test("the next Inspection makes a second check that the last one had no allowance for", async () => {
	// Save one finding without a second check, and leave no allowance for it.
	const findingPass = toFreshInspectionFindingPass(10)
	findingPass.findings.push({
		...toStoredInspectionFinding("orders", { filePath: "orders.ts" }),
		focusLine: 2,
		impact: "medium",
		subject: "concurrencyAndJobs",
		fix: "Limit concurrent loads.",
		fixEffort: "small",
		fixSketch: null,
	})
	const checkpointStore = await toTestCheckpointStore({ pass: findingPass, sharedLimitDollars: 0 })
	const guidanceOptions = {
		inspectionKind: "performance" as const,
		snapshotFiles: new Map([["orders.ts", "function listOrders() {\n return orders.map(load)\n}"]]),
		repository: PRIVATE_REPOSITORY,
		checkpointStore,
		storedFindings: [],
		reservedCents: 53000,
		treeEntries: [],
	}

	// Expect a gap for the check that was not made.
	await prepareInspectionGuidance(guidanceOptions)
	const firstCheckpoint = await checkpointStore.read()
	expect(firstCheckpoint).toMatchObject({ isGuidanceIncomplete: true })
	if (!firstCheckpoint) {
		throw new Error("Missing saved finding")
	}

	// Go on from the saved finding as the next Inspection does, with $10 for its checks.
	prepareResume(firstCheckpoint, { inheritedCents: 0 })
	Object.assign(firstCheckpoint.architecture ?? {}, { sharedLimitDollars: 10 })
	await checkpointStore.write(firstCheckpoint, 0)

	// Answer the check, and expect nothing missing.
	const fixGuidance = "Load one page at a time."
	stubInspectModel(async () => toStubTextTurn(JSON.stringify({ confirmed: true, guidance: fixGuidance })))
	await prepareInspectionGuidance(guidanceOptions)
	const nextCheckpoint = await checkpointStore.read()
	expect(nextCheckpoint?.pass.findings[0]?.fixGuidance).toBe(fixGuidance)
	expect(nextCheckpoint?.isGuidanceIncomplete).toBeFalsy()
})

test("a settled finder receipt ahead of the last cursor counts toward the next pass", async () => {
	// Add what the Inspections before it spent exactly once, and leave out the report work.
	const findingPass = toFreshInspectionFindingPass(30)
	findingPass.spentDollars = 10
	const checkpoint = await (await toTestCheckpointStore({ pass: findingPass })).read()
	const priorInspection = { inheritedCents: 300, cost: "14", customerModelCents: 0, finderCommittedCents: "1200" }
	expect(inheritedFinderCents(checkpoint, priorInspection)).toBe(1500)
	expect(inheritedFinderCents(checkpoint, { ...priorInspection, finderCommittedCents: "500" })).toBe(1300)
})

test("recovery persists a rematched fingerprint even when guidance is complete", async () => {
	// Match the longer stored name without paying for another judgment.
	const findingPass = toFreshInspectionFindingPass(30)
	const inspectionFinding = toStoredInspectionFinding("orders")
	findingPass.findings.push({
		...inspectionFinding,
		fingerprint: "short",
		focusLine: 2,
		impact: "medium",
		fix: "Limit orders",
		subject: "concurrencyAndJobs",
		fixEffort: "small",
		fixSketch: null,
		evidenceDigest: "done",
	})
	const checkpointStore = await toTestCheckpointStore({ pass: findingPass })
	// Give the activity a private copy as it would read from durable progress.
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles: new Map(),
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		reservedCents: 100,
		storedFindings: [{ ...inspectionFinding, symbolName: "Orders.listOrders" }],
		checkpointStore: { ...checkpointStore, read: async () => structuredClone(await checkpointStore.read()) },
	})
	const savedCheckpoint = await checkpointStore.read()
	expect(savedCheckpoint?.pass.findings[0]?.fingerprint).toBe(inspectionFinding.fingerprint)
	expect(savedCheckpoint?.excludedFindingFingerprints).toContain("short")
})

test("flush skipped guidance decisions together when no allowance remains", async () => {
	const pass = toFreshInspectionFindingPass(10)
	const snapshotFiles = new Map<string, string>()
	for (const id of ["a", "b", "c"]) {
		const filePath = `${id}.ts`
		snapshotFiles.set(filePath, "function listOrders() {\n return orders.map(load)\n}")
		// Keep each evidence site independent.
		pass.findings.push({
			...toStoredInspectionFinding(id, { filePath }),
			focusLine: 2,
			impact: "medium",
			subject: "concurrencyAndJobs",
			fix: "Limit concurrent loads.",
			fixEffort: "small",
			fixSketch: null,
		})
	}
	// Count durable writes only after setting up the checkpoint.
	const checkpointStore = await toTestCheckpointStore({ pass, sharedLimitDollars: 0 })
	const write = spyOn(checkpointStore, "write")
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore,
		reservedCents: 100,
	})
	const saved = await checkpointStore.read()
	expect(write).toHaveBeenCalledTimes(1)
	expect(saved?.isGuidanceIncomplete).toBe(true)
	expect(saved?.pass.decisions).toHaveLength(3)
	expect(saved?.pass.findings).toHaveLength(3)
})
