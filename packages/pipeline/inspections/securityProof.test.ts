import { afterEach, expect, mock, test } from "bun:test"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"
import { toChanges, toReport, toStored } from "./inspectionFindingChangeTestFixtures"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { guidanceEvidence } from "./inspectionGuidanceEvidence"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import {
	SNAPSHOT_FILES,
	TREE_ENTRIES,
	toCheckpointStore,
	toStoredInspectionFinding,
} from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import {
	type RecheckableInspectionFinding,
	type RecheckInspectionFindingsOptions,
	recheckInspectionFindings,
} from "./recheckInspectionFindings"
import { behavior, candidate, credited, expectedBehavior, path, rows, source } from "./securityProofTestFixtures"
import { assessProof, proofWindow } from "./securityProofTests"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

const storedFinding = toStoredInspectionFinding("stored-1", {
	findingType: "missingAuthorization",
	fixGuidance: "Prior guidance",
})
const evidenceDigest = guidanceEvidence(toTestSnapshotEvidence(SNAPSHOT_FILES), storedFinding).digest
const finding = { ...storedFinding, evidenceDigest }
const proof: SecurityProof = { digest: evidenceDigest, promptVersion: 4, behavior }

afterEach(() => {
	mock.restore()
})

async function optionsFor(row: RecheckableInspectionFinding, limit = 10): Promise<RecheckInspectionFindingsOptions> {
	const present = { mechanismStatus: "present" as const, isCut: false, severity: row.severity, isOnHotPath: false }
	const results = row.status === "fixed" ? {} : { [row.id]: present }
	return {
		inspectionKind: "security",
		repository: PRIVATE_REPOSITORY,
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		storedFindings: [row],
		reservedCents: 52500,
		checkpointStore: await toCheckpointStore(limit, { results, limitDollars: limit, spentDollars: 0 }),
	}
}

test("rejecting or omitting an addition never reverses guidance or spends twice", async () => {
	let calls = 0
	let response: unknown
	stubInspectModel(async () => {
		calls++
		return toStubTextTurn(JSON.stringify(response))
	})
	for (const output of [
		{ confirmed: false, guidance: "" },
		{ confirmed: true, guidance: "Replaced", expectedBehavior: null },
		{ confirmed: true, guidance: "Replaced", expectedBehavior: { ...expectedBehavior, sentence: "Returns 403" } },
	]) {
		response = output
		const initial = calls
		const options = await optionsFor(finding)
		await prepareInspectionGuidance(options)
		// Keep the original decision and remember the evidence actually attempted.
		const result = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
		expect(result).toMatchObject({
			fixGuidance: "Prior guidance",
			evidenceDigest,
			mechanismStatus: "present",
		})
		expect(result?.securityProof?.behavior).toBeUndefined()
		expect(result?.securityProof?.promptVersion).toBe(4)
		const prior = { ...finding, securityProof: result?.securityProof }
		await prepareInspectionGuidance(await optionsFor(prior))
		expect(calls).toBe(initial + 1)
		// Pay again once the version or the evidence changes.
		for (const attempt of [
			{ digest: "different", promptVersion: 4 },
			{ digest: result?.securityProof?.digest ?? "", promptVersion: 3 },
		]) {
			await prepareInspectionGuidance(await optionsFor({ ...prior, securityProof: attempt }))
		}
		expect(calls).toBe(initial + 3)
	}
})

// Simulate an earlier failed addition whose receipt already names the current snapshot.
const changed = { ...finding, evidenceDigest: "older", securityProof: { digest: evidenceDigest, promptVersion: 4 } }

test("changed evidence replaces confirmed guidance even without behavior", async () => {
	stubInspectModel(async () =>
		toStubTextTurn(JSON.stringify({ confirmed: true, guidance: "New guidance", expectedBehavior: null })),
	)
	const options = await optionsFor(changed)
	await prepareInspectionGuidance(options)
	// Replace both parts of the old revision.
	const saved = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(saved).toMatchObject({
		fixGuidance: "New guidance",
		evidenceDigest,
		securityProof: { digest: evidenceDigest },
	})
	expect(saved?.securityProof?.behavior).toBeUndefined()
})

test("changed evidence records a contradiction and discards the disputed recheck", async () => {
	const contradiction = { filePath: "api/orders.ts", line: 2, exactSourceLine: "return orders.map(load)" }
	stubInspectModel(async () =>
		toStubTextTurn(
			JSON.stringify({
				confirmed: false,
				guidance: "",
				reason: "Orders are already scoped before mapping.",
				contradiction,
			}),
		),
	)
	const options = await optionsFor(changed)
	await prepareInspectionGuidance(options)
	// Retain the evidence of disagreement as on the normal guidance path.
	const saved = await options.checkpointStore.read()
	expect(saved?.rechecks?.results[finding.id]).toBeUndefined()
	expect(saved?.isGuidanceIncomplete).toBe(true)
	expect(saved?.pass.decisions?.at(-1)).toMatchObject({
		stage: "guidance",
		outcome: "unresolved",
		contradiction: { filePath: contradiction.filePath, line: 2 },
	})
})

test("a missing answer on changed evidence leaves the present recheck without guidance", async () => {
	stubInspectModel(async () => toStubTextTurn(""))
	const options = await optionsFor(changed)
	await prepareInspectionGuidance(options)
	// Keep the mechanism decision without attaching the old revision.
	const result = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(result?.mechanismStatus).toBe("present")
	expect(result?.fixGuidance).toBeUndefined()
	expect(result?.evidenceDigest).toBeUndefined()
	expect(result?.securityProof).toBeUndefined()
})

test("a rejected prompt size is a completed attempt, not an outage", async () => {
	let calls = 0
	stubInspectModel(async () => {
		calls++
		throw Object.assign(new Error("Too long"), { status: 413 })
	})
	// Keep the original decision after an input rejection.
	const options = await optionsFor(finding)
	await prepareInspectionGuidance(options)
	const result = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(result?.fixGuidance).toBe("Prior guidance")
	expect(result?.securityProof?.promptVersion).toBe(4)
	await prepareInspectionGuidance(await optionsFor({ ...finding, securityProof: result?.securityProof }))
	expect(calls).toBe(1)
})

test("a provider outage alone retries and a confirmed revision survives an incremental replay", async () => {
	let calls = 0
	stubInspectModel(async () => {
		calls++
		// Exhaust just the first provider request.
		if (calls === 1) {
			throw Object.assign(new Error("Unavailable"), { status: 503 })
		}
		return toStubTextTurn(JSON.stringify({ confirmed: true, guidance: "Check both roles", expectedBehavior }))
	})
	// A failed provider leaves no completed attempt.
	const failed = await optionsFor(finding)
	await prepareInspectionGuidance(failed)
	expect((await failed.checkpointStore.read())?.rechecks?.results[finding.id]?.securityProof).toBeUndefined()
	// Retain the confirmed guidance with its behavior through recovery.
	const options = await optionsFor({ ...finding, status: "reopened" })
	await prepareInspectionGuidance(options)
	await prepareInspectionGuidance(options)
	const result = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(result?.fixGuidance).toBe("Check both roles")
	expect(result?.securityProof?.behavior).toEqual(behavior)
	expect(result?.securityProof?.digest).toBe(result?.evidenceDigest ?? undefined)
	// Use local rechecks on unchanged evidence and recompute a changed form without paying.
	const prior = { ...finding, ...result }
	const next = await optionsFor(prior)
	next.fileChanges = { changedPaths: new Set(), unaffectedPaths: new Set(SNAPSHOT_FILES.keys()) }
	next.checkpointStore = await toCheckpointStore()
	next.treeEntries = [...TREE_ENTRIES, { path: "package.json", size: 80 }]
	next.readProofMetadata = async () => new Map([["package.json", '{"devDependencies":{"fast-check":"3"}}']])
	// Confirm metadata never changes the evidence digest.
	await recheckInspectionFindings(next)
	await prepareInspectionGuidance(next)
	const current = (await next.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(current?.securityProof?.behavior?.testForm).toBe("propertyBased")
	expect(calls).toBe(2)
})

test("a dismissed issue cannot combine old expected behavior with new guidance", () => {
	const changes = toChanges({
		storedFindings: [toStored("dismissed", { securityProof: proof })],
		reports: [{ ...toReport(), fixGuidance: "New guidance", securityProof: proof }],
	})
	expect(changes.updates[0]?.fields.securityProof).toBeNull()
})

test("deleting one test keeps the other test's credit", async () => {
	const otherPath = "other.test.ts"
	const partial = assessProof(
		behavior,
		[candidate, proofWindow(otherPath, source, 1)],
		rows.map((row) => ({ ...row, candidateIndex: row.caseIndex })),
	)
	const row = { ...finding, status: "fixed" as const, securityProof: { ...proof, behavior: partial } }
	const options = await optionsFor(row)
	// Keep the first cited test and omit the other from the entire tree.
	options.snapshotFiles = new Map([...SNAPSHOT_FILES, [path, source] as const])
	options.treeEntries = [...TREE_ENTRIES, { path, size: 100 }]
	await prepareInspectionGuidance(options)
	const saved = (await options.checkpointStore.read())?.securityProofUpdates?.[row.id]?.behavior
	expect(saved?.proofTest).toEqual({ coverage: "some", missingCaseIndexes: [1] })
	expect(saved?.creditedTests?.map((test) => test.path)).toEqual([path])
})

test("metadata failures leave Security guidance and its case-based fallback available", async () => {
	const options = await optionsFor(finding)
	options.treeEntries = [...TREE_ENTRIES, { path: "package.json", size: 100 }]
	options.readProofMetadata = async () => {
		throw Error("metadata unavailable")
	}
	// Confirm both halves of the revision without the optional metadata.
	stubInspectModel(async () =>
		toStubTextTurn(JSON.stringify({ confirmed: true, guidance: "Check roles", expectedBehavior })),
	)
	await prepareInspectionGuidance(options)
	const saved = (await options.checkpointStore.read())?.rechecks?.results[finding.id]
	expect(saved?.fixGuidance).toBe("Check roles")
	expect(saved?.securityProof?.behavior).toEqual(behavior)
})

test("proof coverage cannot change an absence, including a local removal", () => {
	for (const count of [0, 1, 2]) {
		const result = assessProof(
			behavior,
			[candidate],
			rows.map((row) => ({ ...row, asserted: row.caseIndex < count })),
		)
		const securityProof = { ...proof, behavior: result }
		const changes = toChanges({
			storedFindings: [toStored("open", { securityProof: proof })],
			recheckResults: { "stored-1": { mechanismStatus: "absent", isCut: false, securityProof } },
		})
		expect(changes.updates[0]?.fields.status).toBe("fixed")
		expect(changes.updates[0]?.fields.securityProof?.behavior?.proofTest?.coverage).toBe(
			(["none", "some", "all"] as const)[count],
		)
		if (count === 1) {
			expect(result.proofTest).toEqual({ coverage: "some", missingCaseIndexes: [1] })
		}
	}
	// A local fix has no proof judgment.
	const local = toChanges({
		storedFindings: [toStored("open", { securityProof: proof })],
		recheckResults: { "stored-1": { mechanismStatus: "absent", isCut: false } },
	})
	expect(local.updates[0]?.fields).toEqual({ status: "fixed" })
})

test("fixed rows keep unnamed tests locally and only rejudge changed lines", async () => {
	let calls = 0
	stubInspectModel(async () => {
		calls++
		return toStubTextTurn(JSON.stringify({ assertions: rows.map((row) => ({ ...row, asserted: false })) }))
	})
	// Separate unread and deleted tests using the tree.
	const row = { ...finding, status: "fixed" as const, securityProof: { ...proof, behavior: credited } }
	const check = async (text: string | undefined, present: boolean, limit = 10): Promise<SecurityProof | undefined> => {
		const options = await optionsFor(row, limit)
		options.snapshotFiles = new Map(SNAPSHOT_FILES)
		if (text) {
			options.snapshotFiles.set(path, text)
		}
		// Include an unread file in the pin when requested.
		if (present) {
			options.treeEntries = [...TREE_ENTRIES, { path, size: 100 }]
		}
		await prepareInspectionGuidance(options)
		return (await options.checkpointStore.read())?.securityProofUpdates?.[row.id]
	}
	// Preserve earlier credit when only part of the tree was selected.
	expect(await check(source, true)).toBeUndefined()
	expect(await check(undefined, true)).toBeUndefined()
	expect((await check(undefined, false))?.behavior?.proofTest).toEqual({ coverage: "none" })
	const weak = source.replaceAll("expect", "unused")
	const pending = await check(weak, true, 0)
	expect(pending?.behavior?.proofTest).toBeUndefined()
	expect(pending?.behavior?.creditedTests?.[0]?.pending).toBeTrue()
	expect(calls).toBe(0)
	// Restore the exact original digest locally after a pending check.
	const restored = await optionsFor({ ...row, securityProof: pending })
	restored.snapshotFiles = new Map([...SNAPSHOT_FILES, [path, source] as const])
	restored.treeEntries = [...TREE_ENTRIES, { path, size: 100 }]
	await prepareInspectionGuidance(restored)
	const current = (await restored.checkpointStore.read())?.securityProofUpdates?.[row.id]
	expect(current?.behavior?.proofTest).toEqual({ coverage: "all" })
	expect(calls).toBe(0)
	// Assess changed assertions once without a mechanism decision.
	expect((await check(weak, true))?.behavior?.proofTest).toEqual({ coverage: "none" })
	expect(calls).toBe(1)
})

test("a previously credited test loses credit even if the model still cites the skipped test", async () => {
	stubInspectModel(async () => toStubTextTurn(JSON.stringify({ assertions: rows })))
	const row = { ...finding, status: "fixed" as const, securityProof: { ...proof, behavior: credited } }
	const options = await optionsFor(row)
	// Disable the test without changing its two assertions.
	options.snapshotFiles = new Map([...SNAPSHOT_FILES, [path, source.replace("test(", "it.skip(")] as const])
	options.treeEntries = [...TREE_ENTRIES, { path, size: source.length }]
	await prepareInspectionGuidance(options)
	const result = (await options.checkpointStore.read())?.securityProofUpdates?.[row.id]
	expect(result?.behavior?.proofTest).toEqual({ coverage: "none" })
	expect(result?.behavior?.creditedTests).toEqual([])
})

test("only one active match can inherit a deleted file's credit without a model call", async () => {
	let calls = 0
	stubInspectModel(async () => {
		calls++
		return toStubTextTurn("")
	})
	const row = { ...finding, status: "fixed" as const, securityProof: { ...proof, behavior: credited } }
	// Change only the pinned file selection.
	const moved = "moved.test.ts"
	const check = async (files: [string, string][], unread = false): Promise<SecurityProof["behavior"]> => {
		const options = await optionsFor(row)
		options.snapshotFiles = new Map([...SNAPSHOT_FILES, ...files])
		options.treeEntries = [...TREE_ENTRIES, ...files.map(([path, text]) => ({ path, size: text.length }))]
		// Keep the original path in the tree for an incomplete read.
		if (unread) {
			options.treeEntries.push({ path, size: source.length })
		}
		// Inspect only the refreshed private revision.
		await prepareInspectionGuidance(options)
		return (await options.checkpointStore.read())?.securityProofUpdates?.[row.id]?.behavior
	}
	// Ignore copied text in production and adjust both bounds for the new header.
	const result = await check([
		[moved, `// heading\n${source}`],
		["orders.ts", source],
	])
	expect(result?.proofTest).toEqual({ coverage: "all" })
	expect(result?.creditedTests?.[0]).toMatchObject({ path: moved, startLine: 2, endLine: 5, label: "roles" })
	expect(await check([[moved, source]], true)).toBeUndefined()
	// Require one occurrence across all test files and reject disabled copies.
	expect(
		(
			await check([
				[moved, source],
				["other.test.ts", source],
			])
		)?.proofTest,
	).toEqual({ coverage: "none" })
	// Count duplicate occurrences inside a single file too.
	expect((await check([[moved, `${source}\n${source}`]]))?.proofTest).toEqual({ coverage: "none" })
	expect((await check([[moved, `describe.skip('off',()=>{\n${source}\n})`]]))?.proofTest).toEqual({ coverage: "none" })
	expect(calls).toBe(0)
})
