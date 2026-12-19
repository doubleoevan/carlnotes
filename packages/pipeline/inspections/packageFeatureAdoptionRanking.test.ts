// the package feature adoption ranking tests. the paid ranking scores at most twenty actions and is charged once
// across a failed save, a failed checkpoint and a newer source read. a rank is reused only for the same authorized
// evidence and corrected Repository Memories
import { expect, mock, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { files, source } from "./packageChangeTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

test("the existing inspection alias scores only twenty actions and a refused score keeps every distinct action", async () => {
	const requests: Record<string, unknown>[] = []
	const actionIds = new Set<string>()
	const changes = Array.from({ length: 23 }, (_, index) => ({
		url: source.url,
		version: "1.2.0",
		text: "Add page option ".concat(String(index).padStart(2, "0")),
	}))
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }),
	)
	try {
		stubInspectModel(async (request) => {
			requests.push(request)
			return toStubTextTurn("", "refusal")
		})
		const pass = await findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => ({ ...source, changes }),
				save: async (rows, _incomplete, fixGuidanceByPackageChangeActionId) => {
					// every action keeps the evidence for its own Fix Prompt. all actions share one Inspection Finding
					expect(new Set(rows.map((row) => row.inspectionFindingFingerprint)).size).toBe(1)
					for (const row of rows) {
						if (!row.packageChangeActionId) {
							throw new Error("Missing package change action")
						}
						actionIds.add(row.packageChangeActionId)
						expect(fixGuidanceByPackageChangeActionId[row.packageChangeActionId]).toContain(row.packageChangeSummary)
					}
				},
			},
		})
		// inspect the model request
		expect(requests).toHaveLength(1)
		expect(requests[0]?.model).toBe("health-inspection-performance")
		const prompt = JSON.stringify(requests[0]?.messages)
		// check the prompt and resulting actions
		expect(prompt).toContain("Add page option 19")
		expect(prompt).not.toContain("Add page option 20")
		expect(pass.findings).toHaveLength(1)
		expect(actionIds.size).toBe(23)
	} finally {
		mock.restore()
	}
})

test("reuse numeric ranks only for the same authorized evidence and corrected Repository Memories", async () => {
	// use an isolated ownership pool so test order cannot warm the first read
	const pool = crypto.randomUUID()
	const requests: string[] = []
	const seen: number[] = []
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({
			engines: { node: ">=20" },
			dependencies: { pages: "1.0.0" },
		}),
	)
	const run = (
		rankScope: string | undefined,
		note: string,
		release = source,
	): ReturnType<typeof findPackageChangeFindings> =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			fieldNotes: [note],
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				rankScope,
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => release,
				save: async (rows) => {
					seen.push(rows[0]?.packageChangeImpactScore ?? -1)
				},
			},
		})
	try {
		// charge the initial score once and reproduce its ordering without adding the bonus twice
		stubInspectModel(async (request) => {
			requests.push(JSON.stringify(request.messages))
			return toStubTextTurn(JSON.stringify({ scores: [{ id: 0, benefit: 3, effort: 1 }] }))
		})
		// run the finder twice and compare the recorded inputs
		expect((await run(pool, "Original use")).spentDollars).toBeGreaterThan(0)
		expect((await run(pool, "Original use")).spentDollars).toBe(0)
		expect(seen[0]).toBeGreaterThan(0)
		expect(seen[0]).toBe(seen[1])
		expect(requests).toHaveLength(1)

		// rank again for a corrected Repository Memory and for changed release evidence
		await run(pool, "Corrected use")
		expect(requests[1]).toContain("Corrected use")
		expect(requests[1]).not.toContain("Original use")
		await run(pool, "Corrected use", {
			...source,
			changes: source.changes.map((row) => ({ ...row, text: "Add page grouping" })),
		})
		// rank again for another ownership pool and for each read with no rank scope
		await run(pool.concat("-team"), "Corrected use")
		await run(undefined, "Corrected use")
		await run(undefined, "Corrected use")
		// check the resulting request count
		expect(requests).toHaveLength(6)
	} finally {
		mock.restore()
	}
})

test("a paid ranking survives a failed list save and a failed completion checkpoint", async () => {
	// no shared cache is available. a fresh worker can only use the encrypted checkpoint
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }),
	)
	const charges: number[] = []
	let saved = toFreshInspectionFindingPass(10)
	let calls = 0
	const run = (failure?: "list" | "completion"): ReturnType<typeof findPackageChangeFindings> =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: structuredClone(saved),
			savePass: async (checkpoint, dollars) => {
				charges.push(dollars)
				if (failure === "completion" && checkpoint.ending) {
					throw new Error("Failed completion")
				}
				saved = structuredClone(checkpoint)
			},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => source,
				save: async () => {
					expect(saved.spentDollars).toBeGreaterThan(0)
					if (failure === "list") {
						throw new Error("Failed list save")
					}
				},
			},
		})
	try {
		stubInspectModel(async () => {
			calls++
			return toStubTextTurn(JSON.stringify({ scores: [{ id: 0, benefit: 3, effort: 1 }] }))
		})
		await expect(run("list")).rejects.toThrow("Failed list save")
		// simulate a worker update after the first charge. old and new checkpoints must both replay
		const ranking = saved.packageFeatureAdoptionRanking
		if (!ranking) {
			throw new Error("Missing charged ranking")
		}
		saved = {
			...saved,
			packageFeatureAdoptionRanking: undefined,
			upgradeRanking: { digest: ranking.packageRankingInputDigest, scores: ranking.scores },
		}
		// exercise the failed completion and next run
		await expect(run("completion")).rejects.toThrow("Failed completion")
		const result = await run()
		expect(calls).toBe(1)
		// verify the charges and ending
		expect(charges).toEqual([result.spentDollars, 0, 0])
		expect(result.ending?.status).toBe("finished")
	} finally {
		mock.restore()
	}
})

test("a pass that paid for its ranking never buys another after its call sites change", async () => {
	// one adoption whose call sites a newer source reader lists differently
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }),
	)
	const sourceRead = readTestSource(snapshotFiles, "upgrades")
	const earlierCallSites = sourceRead.packageCallSites.map((callSite) => ({ ...callSite, line: callSite.line + 1 }))
	const earlierRead = { ...sourceRead, packageCallSites: earlierCallSites }
	let calls = 0
	let saved = toFreshInspectionFindingPass(10)
	const run = (
		runSourceRead: typeof sourceRead,
		runOptions: { isInterrupted?: boolean; isStopped?: boolean } = {},
	): ReturnType<typeof findPackageChangeFindings> =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: runSourceRead,
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: structuredClone(saved),
			stopRequested: async () => runOptions.isStopped ?? false,
			savePass: async (checkpoint) => {
				saved = structuredClone(checkpoint)
			},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => source,
				save: async () => {
					if (runOptions.isInterrupted) {
						throw new Error("The worker stopped")
					}
				},
			},
		})
	try {
		// the first replica stops after the charge with a ranking that the replica could not use
		stubInspectModel(async () => {
			calls++
			return toStubTextTurn("", "refusal")
		})
		await expect(run(earlierRead, { isInterrupted: true })).rejects.toThrow("The worker stopped")
		const { spentDollars } = saved
		expect(spentDollars).toBeGreaterThan(0)

		// the next replica lists another call site. even a closed pass finishes at no cost
		const result = await run(sourceRead, { isStopped: true })
		expect(calls).toBe(1)
		expect(result.spentDollars).toBe(spentDollars)
		expect(result.ending?.status).toBe("finished")
	} finally {
		mock.restore()
	}
})
