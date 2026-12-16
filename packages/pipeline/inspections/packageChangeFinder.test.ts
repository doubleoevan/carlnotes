import { expect, mock, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { files, source } from "./packageChangeTestFixtures"
import { readDependencies } from "./packageDependencies"

test("unproven private names never leave the reader", async () => {
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ dependencies: { "internal-package": "1.0.0" } }),
	)
	const requested: string[] = []
	const pass = await findPackageChangeFindings({
		inspectionKind: "upgrades",
		snapshotFiles,
		modulePaths: null,
		context: { releases: [], pages: [], costDollars: 0 },
		pass: toFreshInspectionFindingPass(10),
		savePass: async () => {},
		packageChangeRead: {
			isPrivate: true,
			metadata: new Map([
				[
					"package-lock.json",
					JSON.stringify({
						packages: {
							"node_modules/internal-package": {
								version: "1.0.0",
								resolved: "https://registry.npmjs.org/internal-package/-/internal-package-1.0.0.tgz",
							},
						},
					}),
				],
			]),
			loadPackageEvidence: async (name) => {
				requested.push(name)
				return source
			},
			save: async () => {},
		},
	})
	expect(requested).toEqual([])
	expect(pass.findings).toEqual([])
})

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
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => ({ ...source, changes }),
				save: async (rows, _incomplete, fixGuidanceByPackageChangeActionId) => {
					// Every action keeps the evidence for its own prompt, with one shared issue.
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

test("upstream failures leave an explicit coverage gap even when the result is empty", async () => {
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=22" }, dependencies: { pages: "1.0.0" } }),
	)
	expect(readDependencies(snapshotFiles).incomplete).toBe(false)
	const coverage: boolean[] = []
	await findPackageChangeFindings({
		inspectionKind: "upgrades",
		snapshotFiles,
		modulePaths: null,
		context: { releases: [], pages: [], costDollars: 0 },
		pass: toFreshInspectionFindingPass(10),
		savePass: async () => {},
		packageChangeRead: {
			isPrivate: false,
			metadata: new Map(),
			loadPackageEvidence: async () => {
				throw new Error("Unavailable")
			},
			save: async (rows, incomplete) => {
				expect(rows).toEqual([])
				coverage.push(incomplete)
			},
		},
	})
	expect(coverage).toEqual([true])
})

test("reuse numeric ranks only for the same authorized evidence and corrected Takeaways", async () => {
	// Use an isolated ownership pool so test order cannot warm the first read.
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
		// Charge the initial score once, and reproduce its ordering without adding the bonus twice.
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

		// Re-read corrected evidence, transfers and unscoped reads independently.
		await run(pool, "Corrected use")
		expect(requests[1]).toContain("Corrected use")
		expect(requests[1]).not.toContain("Original use")
		await run(pool, "Corrected use", {
			...source,
			changes: source.changes.map((row) => ({ ...row, text: "Add page grouping" })),
		})
		// vary the scope and correction inputs
		await run(pool.concat("-team"), "Corrected use")
		await run(undefined, "Corrected use")
		await run(undefined, "Corrected use")
		// check the resulting request count
		expect(requests).toHaveLength(6)
	} finally {
		mock.restore()
	}
})

test("the Performance guidance step cannot remove a verified Tech Stack adoption or replace its citations", async () => {
	// the worker calls this step for every kind after the finder has already checked the release and code
	const touched: string[] = []
	await prepareInspectionGuidance({
		inspectionKind: "upgrades",
		reservedCents: 100,
		snapshotFiles: files,
		treeEntries: [],
		storedFindings: [],
		checkpointStore: {
			read: async () => {
				touched.push("read")
				return null
			},
			write: async () => {
				touched.push("write")
			},
		},
	})
	expect(touched).toEqual([])
})

test("the same feature with different workspace checks produces separate prompts", async () => {
	// Each receiving agent must use that workspace's actual package manager and scripts.
	const snapshotFiles = new Map<string, string>()
	for (const [packageManager, script] of [
		["npm", "test"],
		["pnpm", "build"],
	] as const) {
		snapshotFiles.set(
			`${packageManager}/package.json`,
			JSON.stringify({
				packageManager: packageManager,
				engines: { node: ">=20" },
				dependencies: { pages: "1.0.0" },
				scripts: { [script]: "verify" },
			}),
		)
		snapshotFiles.set(`${packageManager}/use.ts`, 'import {page} from "pages"\npage()')
	}
	try {
		stubInspectModel(async () => toStubTextTurn("", "refusal"))
		const pass = await findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async () => source,
				save: async () => {},
			},
		})
		expect(pass.findings).toHaveLength(2)
		expect(pass.findings.find((row) => row.filePath === "npm/use.ts")?.fix).toContain("npm run test")
		expect(pass.findings.find((row) => row.filePath === "pnpm/use.ts")?.fix).toContain("pnpm run build")
	} finally {
		mock.restore()
	}
})

test("a failed successor request leaves the list incomplete while a known incompatible successor does not", async () => {
	// All three responses leave the deprecation visible without a migration action.
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }),
	)
	const retired = {
		...source,
		latestStablePackageVersion: "1.0.0",
		packageMetadataByVersion: { "1.0.0": { deprecated: "Use next-pages" } },
		changes: [],
	}
	const coverage: boolean[] = []
	for (const unavailable of ["failed", "partial", "complete"]) {
		await findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				isPrivate: false,
				metadata: new Map(),
				loadPackageEvidence: async (name) => {
					if (name === "pages") {
						return retired
					}
					if (unavailable === "failed") {
						throw new Error("Unavailable")
					}
					return {
						...source,
						url: "https://www.npmjs.com/package/next-pages",
						archived: true,
						incomplete: unavailable === "partial",
						packageCoverageReasons: [],
					}
				},
				save: async (rows, incomplete) => {
					expect(rows).toHaveLength(1)
					coverage.push(incomplete)
				},
			},
		})
	}
	expect(coverage).toEqual([true, true, false])
})

test("a paid ranking survives a failed list save and a failed completion checkpoint", async () => {
	// No shared cache is available. A fresh worker can only use the encrypted checkpoint.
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
		// Simulate a worker update after the first charge. Old and new checkpoints must both replay.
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

test("a failed lookup and missing notes keep their own reasons and leave the next deprecation intact", async () => {
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({
			engines: { node: ">=20" },
			dependencies: { broken: "1.0.0", undocumented: "1.0.0", pages: "1.0.0" },
		}),
	)
	const loaded: string[] = []
	const pass = await findPackageChangeFindings({
		inspectionKind: "upgrades",
		snapshotFiles,
		modulePaths: null,
		context: { releases: [], pages: [], costDollars: 0 },
		pass: toFreshInspectionFindingPass(10),
		savePass: async () => {},
		packageChangeRead: {
			isPrivate: false,
			metadata: new Map(),
			loadPackageEvidence: async (name) => {
				// record each requested package
				loaded.push(name)
				if (name === "broken") {
					throw new Error("sensitive upstream response")
				}
				// simulate missing release documentation
				if (name === "undocumented") {
					return { ...source, changes: [] }
				}
				return {
					...source,
					latestStablePackageVersion: "1.0.0",
					changes: [],
					packageMetadataByVersion: { "1.0.0": { deprecated: "retired" } },
				}
			},
			save: async (rows, incomplete, _, packageCoverageGaps) => {
				expect(incomplete).toBe(true)
				expect(packageCoverageGaps).toEqual([
					{ packageName: "broken", packageCoverageReason: "Couldn’t read the package metadata from npm." },
					{ packageName: "undocumented", packageCoverageReason: "Missing release notes or dates for 1.2.0." },
				])
				expect(rows.map((row) => row.packageName)).toEqual(["pages"])
			},
		},
	})
	expect(loaded).toEqual(["broken", "undocumented", "pages"])
	expect(pass.findings).toHaveLength(1)
})
