import { expect, spyOn, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { groupPackageChanges } from "./groupPackageChanges"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { readNpmMetadata } from "./npmRegistry"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { dependency, source } from "./packageChangeTestFixtures"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"

// Two versions of the tracing library share one successor across four pnpm workspaces.
const deprecatedPackageName = "@opentelemetry/sdk-trace-base"
const replacementPackageName = "@opentelemetry/sdk-trace"
const peerPackageName = "@opentelemetry/api"
const workspacePaths = ["contrib/tracing", "packages/lambda-worker", "packages/test", "contrib/tracing-v2"]

function createTracingWorkspaceFiles(): Map<string, string> {
	// Match the SDK's partial Node selector, decorators and ambient declarations.
	const workspaceFiles = new Map([
		[".nvmrc", "22"],
		["package.json", JSON.stringify({ engines: { node: ">= 22.18.0" } })],
		["packages/lambda-worker/types.d.ts", "export const version: string"],
		[
			"contrib/tracing/src/index.ts",
			`import * as tracing from "${deprecatedPackageName}"\n@decorate() class Plugin {}\nnew tracing.Provider()`,
		],
		[
			"contrib/tracing-v2/src/__tests__/otel.ts",
			`import {Provider as Trace} from "${deprecatedPackageName}"\nnew Trace()\nfunction shadow(Trace) { new Trace() }`,
		],
		["packages/lambda-worker/src/otel.ts", `import {Processor} from "${deprecatedPackageName}"\nnew Processor()`],
		[
			"packages/test/src/types.ts",
			`import type {Provider} from ${JSON.stringify(deprecatedPackageName)}\nexport type Span = Provider`,
		],
	])

	// The lock records the peer on the dependency itself.
	const importers = Object.fromEntries(
		workspacePaths.map((workspace) => {
			const installedPackageVersion = workspace.endsWith("-v2") ? "2.5.1" : "1.25.1"
			workspaceFiles.set(
				`${workspace}/package.json`,
				JSON.stringify({ dependencies: { [deprecatedPackageName]: `^${installedPackageVersion}` } }),
			)
			return [
				workspace,
				{
					dependencies: {
						[deprecatedPackageName]: { version: `${installedPackageVersion}(${peerPackageName}@1.9.1)` },
					},
				},
			]
		}),
	)
	workspaceFiles.set("pnpm-lock.yaml", JSON.stringify({ importers }))
	return workspaceFiles
}

test("a partial Node selector intersects the engines range and each installed version retains its workspaces", () => {
	// Count constructors through real bindings only.
	const workspaceFiles = createTracingWorkspaceFiles()
	const dependencyRead = readTestDependencies(workspaceFiles)
	expect(dependencyRead.incomplete).toBe(false)
	expect(dependencyRead.dependencies).toHaveLength(4)
	expect(dependencyRead.dependencies.every((packageDependency) => packageDependency.node === "22.18.0")).toBe(true)
	expect(
		dependencyRead.dependencies.flatMap((packageDependency) =>
			packageDependency.packageCallSites.map((site) => site.api),
		),
	).toEqual(["Provider", "Processor", "Provider"])

	// Keep separate version scopes for ordinary deprecations.
	const deprecationEvidence = {
		...source,
		packageMetadataByVersion: { "1.25.1": { deprecated: "Retired" }, "2.5.1": { deprecated: "Retired" } },
	}
	const packageChanges = groupPackageChanges({
		packageChanges: dependencyRead.dependencies.flatMap((packageDependency) =>
			packageChangeCandidates(packageDependency, deprecationEvidence),
		),
		dependencies: dependencyRead.dependencies,
		snapshotFiles: workspaceFiles,
	})
	expect(new Set(packageChanges.map((packageChange) => packageChange.installedPackageVersion))).toEqual(
		new Set(["1.25.1", "2.5.1"]),
	)
	for (const packageChange of packageChanges) {
		expect(packageChange.declaringWorkspacePaths).toEqual(
			packageChange.installedPackageVersion === "1.25.1" ? workspacePaths.slice(0, 3) : workspacePaths.slice(3),
		)
	}

	// A conflicting minor or exact pin still rules out the upgrade.
	for (const nodeSelector of ["22.17", "22.17.9", "21"]) {
		workspaceFiles.set(".nvmrc", nodeSelector)
		expect(readTestDependencies(workspaceFiles).incomplete).toBe(true)
	}
})

test.each([true, false])(
	"one npm rename cites the compatible successor with constructors present %s",
	async (hasCallSites) => {
		// build a snapshot with optional call sites
		const snapshotFiles = createTracingWorkspaceFiles()
		if (!hasCallSites) {
			for (const path of snapshotFiles.keys()) {
				// remove source files for the manifest-only case
				if (path.endsWith(".ts")) {
					snapshotFiles.delete(path)
				}
			}
		}
		// The latest major requires a different peer from the one installed in the SDK.
		const deprecationNotice = { deprecated: `Use ${replacementPackageName} package` }
		const findingPass = await findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			packageChangeRead: {
				asOf: new Date("2026-12-10"),
				metadata: new Map(),
				isPrivate: false,
				loadPackageEvidence: async (packageName): Promise<PackageReleaseEvidence> =>
					packageName === deprecatedPackageName
						? {
								...source,
								url: `https://www.npmjs.com/package/${deprecatedPackageName}`,
								changes: [],
								latestStablePackageVersion: "2.5.1",
								packageMetadataByVersion: { "1.25.1": deprecationNotice, "2.5.1": deprecationNotice },
							}
						: {
								...source,
								url: `https://www.npmjs.com/package/${replacementPackageName}`,
								latestStablePackageVersion: "3.1.2",
								packageMetadataByVersion: {
									"2.12.1": { peerDependencies: { [peerPackageName]: "<1.10.0" } },
									"3.1.2": { peerDependencies: { [peerPackageName]: ">=1.10.0" } },
								},
								publishedAtByPackageVersion: { "2.12.1": "2026-11-09", "3.1.2": "2026-12-02" },
							},
				save: async (packageChanges) => {
					// Verify both versions share a single action and a real source citation.
					expect(packageChanges).toHaveLength(1)
					expect(packageChanges[0]).toMatchObject({
						packageChangeKinds: ["Replacements"],
						replacementPackageName: replacementPackageName,
						replacementPackageVersion: "2.12.1",
						installedPackageVersion: "1.25.1",
						declaringWorkspacePaths: workspacePaths.slice(0, 3),
					})
					expect(packageChanges[0]?.packageCallSites).toHaveLength(hasCallSites ? 3 : 0)
					expect(packageChanges[0]?.replacedReviewFingerprints).toHaveLength(4)
					expect(packageChanges[0]?.packageChangeReason).toContain("2.5.1 in contrib/tracing-v2")
					expect(packageChanges[0]?.inspectionFindingFingerprint).toBeTruthy()
				},
			},
		})
		expect(findingPass.findings.map((inspectionFinding) => inspectionFinding.findingType)).toEqual(["replacePackage"])
		if (!hasCallSites) {
			expect(findingPass.findings[0]?.fix).toContain("2.12.1")
		}
	},
)

test("a workspace without a call of the package adds no second row for the same change", () => {
	const calledDependency = { ...dependency, workspace: "apps/web" }
	const uncalledDependency = { ...dependency, workspace: "apps/worker", packageCallSites: [] }
	const groupDeprecations = (dependencies: PackageDependency[]): InspectionPackageChange[] =>
		groupPackageChanges({
			packageChanges: dependencies.flatMap((packageDependency) =>
				packageChangeCandidates(packageDependency, {
					...source,
					changes: [],
					packageMetadataByVersion: { "1.0.0": { deprecated: "Retired" } },
				}),
			),
			dependencies,
			snapshotFiles: new Map(),
		})

	// the row with the calls names both workspaces, whichever comes first
	for (const dependencies of [
		[calledDependency, uncalledDependency],
		[uncalledDependency, calledDependency],
	]) {
		const packageChanges = groupDeprecations(dependencies)
		expect(packageChanges).toHaveLength(1)
		expect(packageChanges[0]?.packageCallSites).toEqual(calledDependency.packageCallSites)
		expect(packageChanges[0]?.declaringWorkspacePaths).toEqual(["apps/web", "apps/worker"])
	}

	// a change without any call keeps its row
	expect(groupDeprecations([uncalledDependency])).toHaveLength(1)
})

test("a pnpm prerelease and a registry alias keep their exact installed versions", () => {
	// A prerelease is an installed version even though only stable releases are targets.
	const workspaceFiles = new Map([
		[
			"package.json",
			JSON.stringify({
				engines: { node: ">=22" },
				devDependencies: { typescript: "^7.1.0-beta", "typescript-compat": "npm:typescript@5.7.3" },
			}),
		],
		[
			"pnpm-lock.yaml",
			JSON.stringify({
				packages: {
					"typescript@5.7.3": {
						resolution: { tarball: "https://registry.yarnpkg.com/typescript/-/typescript-5.7.3.tgz" },
					},
				},
				importers: {
					".": {
						devDependencies: {
							typescript: { version: "7.1.0-beta" },
							"typescript-compat": { version: "typescript@5.7.3(outer@1.0.0-beta.1(host@2.0.0))" },
						},
					},
				},
			}),
		],
		["index.ts", 'import {parse} from "typescript-compat"\nparse()'],
	])
	const dependencyRead = readTestDependencies(workspaceFiles)
	expect(dependencyRead.incomplete).toBe(false)
	expect(
		dependencyRead.dependencies.map((packageDependency) => [
			packageDependency.packageName,
			packageDependency.installedPackageVersion,
			packageDependency.packageCallSites.length,
		]),
	).toEqual([
		["typescript", "7.1.0-beta", 0],
		["typescript", "5.7.3", 1],
	])
	const aliasedDependency = dependencyRead.dependencies[1]
	expect(aliasedDependency?.hasPublicPackageArchive).toBe(true)
	expect(aliasedDependency?.readInstalledPeer?.("outer")).toBe("1.0.0-beta.1")
	expect(aliasedDependency?.readInstalledPeer?.("host")).toBeUndefined()
})

test("release headings apply only to the named API in their section", () => {
	// A different call and an unrelated section provide no evidence about page.
	const releaseNotes =
		"### Breaking changes\n- `page()` removes a callback\n- `other()` changes\n### New features\n- `page()` accepts an option\n- Add `page.query()` for searches\n### Notes\n- `page()` example"
	const packageChanges = packageChangeCandidates(dependency, {
		...source,
		changes: [{ version: "1.2.0", text: releaseNotes, url: source.url }],
	})
	expect(packageChanges.map((packageChange) => packageChange.packageChangeKinds)).toEqual([
		["Breaking changes"],
		["New features"],
	])
})

test("large npm histories tolerate older boolean deprecation flags", async () => {
	// Keep the full document above the generic fetch limit.
	const registryResponse = {
		"dist-tags": { latest: "2.0.0" },
		versions: { "1.0.0": { deprecated: false }, "2.0.0": {} },
		time: {},
		readme: "x".repeat(5_000_001),
	}
	const fetchPublicUrlSpy = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async () =>
		Response.json(registryResponse),
	)
	try {
		// read and check package metadata
		const packageMetadata = await readNpmMetadata("large-history")
		expect(packageMetadata.versions["1.0.0"]?.deprecated).toBeUndefined()
		expect(packageMetadata.versions["2.0.0"]).toBeDefined()
	} finally {
		// restore the public fetch method
		fetchPublicUrlSpy.mockRestore()
	}
})
