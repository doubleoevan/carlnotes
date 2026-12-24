import { expect, mock, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { files, source } from "./packageChangeTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"

test("unproven private names never leave the reader", async () => {
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ dependencies: { "internal-package": "1.0.0" } }),
	)
	const requested: string[] = []
	const pass = await findPackageChangeFindings({
		inspectionKind: "upgrades",
		snapshotFiles,
		sourceRead: readTestSource(snapshotFiles, "upgrades"),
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

test("upstream failures leave an explicit coverage gap even when the result is empty", async () => {
	const snapshotFiles = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=22" }, dependencies: { pages: "1.0.0" } }),
	)
	expect(readTestDependencies(snapshotFiles).incomplete).toBe(false)
	const coverage: boolean[] = []
	await findPackageChangeFindings({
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

test("the Performance guidance step cannot remove a verified Tech Stack adoption or replace its citations", async () => {
	// the worker calls this step for every kind after the finder has already checked the release and code
	const touched: string[] = []
	await prepareInspectionGuidance({
		inspectionKind: "upgrades",
		reservedCents: 100,
		snapshotFiles: files,
		repository: PRIVATE_REPOSITORY,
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
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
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
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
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
		sourceRead: readTestSource(snapshotFiles, "upgrades"),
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
