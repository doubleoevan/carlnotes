import { expect, test } from "bun:test"
import { type SkillRegistry, skillLanguages, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { inspectionEntryScope, type PublishedInspectionEntry } from "@carlnotes/db/packageSkills"
import { inspectionSkillInputs, type SkillBinding } from "@carlnotes/pipeline/inspections/inspectionSkillInputs"
import {
	separateSkillFiles,
	skillMetadataPaths,
	withSkillFiles,
} from "@carlnotes/pipeline/inspections/inspectionSkillMetadata"
import { entryApplies, groupSkillPairs, planSkillPairs } from "@carlnotes/pipeline/inspections/inspectionSkillPlan"
import {
	AWS_FOLDER,
	CLOUDFLARE_FOLDER,
	toServerDeploymentFiles,
} from "@carlnotes/pipeline/inspections/nestedWorkspaceTestFixtures"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { fixtureEntries, hummingbirdFixture, skillFixtureFiles } from "./skillFixtures"

// Exercise every registry in the publisher's own roster.
for (const registry of Object.keys(skillLanguages) as SkillRegistry[]) {
	test(`bind an exact direct dependency only within its published interval on ${registry}`, async () => {
		// Use valid registry coordinates.
		const examples: Partial<Record<SkillRegistry, string>> = {
			swift: "github.com/example/kit",
			go: "example.org/kit",
			maven: "org.example:kit",
			composer: "example/kit",
		}
		const packageName = examples[registry] ?? "kit"
		// Keep the Go version prefix.
		const version = (value: string) => (registry === "go" ? `v${value}` : value)
		const samplePublication = fixtureEntries("zod")[0] as PublishedInspectionEntry
		const entry = {
			...samplePublication.entry,
			registry,
			name: packageName,
			range: `>=${version("1.2.0")} <${version("2.0.0")}`,
			checkedThrough: version("1.3.0"),
			changedAt: version("1.2.0"),
		}
		const publication = { ...samplePublication, entry }
		const packageKey = skillPackageKey(entry)
		const binding: SkillBinding = {
			key: packageKey,
			version: version("1.2.0"),
			workspace: ".",
			paths: new Set(["use"]),
			entries: [publication],
		}
		// Include both interval boundaries and a later release that crosses the whole range.
		expect(entryApplies(publication, binding, "upgrades")).toBeTrue()
		expect(entryApplies(publication, { ...binding, version: version("2.0.0") }, "upgrades")).toBeFalse()
		expect(entryApplies(publication, binding, "performance")).toBeFalse()
		expect(entryApplies(publication, { ...binding, key: `${packageKey}s` }, "upgrades")).toBeFalse()
		const olderBinding = { ...binding, version: version("1.1.0") }
		expect(entryApplies(publication, olderBinding, "upgrades")).toBeFalse()
		expect(entryApplies(publication, olderBinding, "upgrades", version("2.3.0"))).toBeTrue()
		expect(entryApplies(publication, olderBinding, "security", version("2.3.0"))).toBeFalse()
		// Keep declared ranges, different registries and ambiguous workspaces out of the local query.
		const dependency = {
			ecosystem: registry,
			packageName,
			installedPackageVersion: binding.version,
			workspace: ".",
			packageCallSites: [],
		}
		const files = new Map([["use", "kit()"]])
		if (registry === "swift") {
			files.set(
				"Package.resolved",
				JSON.stringify({
					version: 3,
					pins: [{ location: "https://github.com/Example/Kit.git", state: { version: binding.version } }],
				}),
			)
		}
		const source = await readSnapshotSource({ snapshotFiles: files, inspectionKind: "upgrades" })
		const readBindings = (dependencies: Parameters<typeof inspectionSkillInputs>[0]["dependencies"]) =>
			inspectionSkillInputs({
				files,
				dependencies,
				source,
				kind: "upgrades",
				load: async (requestedPackages) => {
					expect(requestedPackages).toEqual([packageKey])
					return [publication]
				},
			})
		expect((await readBindings([dependency])).bindings).toHaveLength(1)
		expect((await readBindings([{ ...dependency, isDeclaredPackageVersion: true }])).unknownVersions).toBe(1)
		expect(
			(await readBindings([dependency, { ...dependency, installedPackageVersion: version("1.6.0") }])).bindings,
		).toHaveLength(0)
	})
}

test("keep a user-controlled archive path from supplying a different lock", () => {
	const lockfilePath = "package-lock.json"
	const source = new Map([
		[`.carlnotes-internal/inspection-skill/${lockfilePath}`, "forged"],
		[lockfilePath, "original"],
	])
	const metadata = new Map<string, string>()
	const snapshot = separateSkillFiles(withSkillFiles(source, new Map()), metadata)
	expect(metadata.size).toBe(0)
	expect(snapshot.get(lockfilePath)).toBe("original")
})

test("keep an alias in its workspace and leave similar imports and sibling workspaces alone", async () => {
	const files = new Map([
		["package.json", "{}"],
		["a/package.json", JSON.stringify({ dependencies: { local: "npm:zod@4.6.7" } })],
		["a/use.ts", 'import {z} from "local/zod"'],
		["a/other.ts", 'import {z} from "locally"'],
		["b/package.json", "{}"],
		["b/use.ts", 'import {z} from "local"'],
	])
	const dependency = {
		packageName: "zod",
		declaredPackageName: "local",
		installedPackageVersion: "4.6.7",
		workspace: "a",
		packageCallSites: [],
	}
	const inputs = await inspectionSkillInputs({
		kind: "upgrades",
		files,
		dependencies: [dependency],
		load: async () => fixtureEntries("zod"),
	})
	expect([...(inputs.bindings[0]?.paths ?? [])]).toEqual(["a/use.ts"])
})

test("bind a nested file to the package that the workspace above it declares", async () => {
	// Use a server whose AWS file imports only a type. The infrastructure folder is a separate npm project.
	const serverDeploymentFiles = toServerDeploymentFiles()
	const skillInputs = await inspectionSkillInputs({
		files: serverDeploymentFiles,
		kind: "upgrades",
		load: async () => fixtureEntries("hono"),
	})
	expect(skillInputs.bindings).toMatchObject([{ key: "hono", version: "5.0.5", workspace: "server" }])
	const expectedFilePaths = ["server/app.ts", `${AWS_FOLDER}/index.ts`, `${CLOUDFLARE_FOLDER}/index.ts`]
	expect([...(skillInputs.bindings[0]?.paths ?? [])].sort()).toEqual(expectedFilePaths)
	// Plan a review of each of the three files with the advice for the installed release.
	const skillPairs = planSkillPairs({
		inputs: skillInputs,
		files: serverDeploymentFiles,
		scope: "test",
		kind: "upgrades",
	})
	const reviewedFilePaths = new Set(
		skillPairs.map((skillPair) => skillPair.path).filter((filePath) => filePath.endsWith(".ts")),
	)
	expect([...reviewedFilePaths].sort()).toEqual(expectedFilePaths)
	expect(new Set(skillPairs.map((skillPair) => skillPair.reference.installedPackageVersion))).toEqual(
		new Set(["5.0.5"]),
	)
})

test("settle only checked missing names, including a subpath under a local alias", () => {
	const sample = fixtureEntries("zod")[0]
	if (!sample) {
		throw Error("missing Zod")
	}
	// Distinguish an alias from the checked path below it.
	const imported = { ...sample.entry, check: { mode: "import" as const, path: "zod/legacy" } }
	expect(inspectionEntryScope(imported)).toEqual({ removedNames: ["/legacy"] })
	expect(inspectionEntryScope({ ...imported, check: { mode: "import", path: "zod" } })).toEqual({})
	expect(inspectionEntryScope({ ...imported, check: { mode: "engines", minimum: "22.12.0" } })).toEqual({
		runtime: true,
	})
	expect(inspectionEntryScope({ ...imported, check: { mode: "removed", member: "old.parse" } })).toEqual({
		removedNames: ["parse"],
	})
})

test("select the workspace lock and runtime settings without reading excluded modules", () => {
	// Keep a parent lockfile, CI configuration and runtime evidence for the inspected module.
	const selectedPaths = ["app/src/index.ts"]
	const expectedPaths = [
		"package.json",
		"package-lock.json",
		"app/package.json",
		"app/.nvmrc",
		"app/Dockerfile",
		".github/workflows/check.yml",
	]
	const tree = [
		...selectedPaths,
		...expectedPaths,
		"other/package.json",
		"other/Dockerfile",
		"app/ignored/Dockerfile",
		"app/tsconfig.json",
		"app/node_modules/example/package.json",
	].map((path) => ({
		path,
		size: 490,
		linguistExcluded: path.includes("ignored"),
		isAttributeScopeMissing: path.includes("tsconfig"),
	}))
	expect(skillMetadataPaths(tree, selectedPaths)).toEqual(expectedPaths)
})

test("split a large catalog newest first without dropping a file or a pair", async () => {
	const files = skillFixtureFiles("zod")
	const sample = fixtureEntries("zod")[0]
	if (!sample) {
		throw Error("missing Zod")
	}
	// Require a second request even when the two files fit together.
	const entries = Array.from({ length: 129 }, (_, index) => ({ ...sample, createdAt: index, revision: String(index) }))
	const inputs = await inspectionSkillInputs({ files, kind: "upgrades", load: async () => entries })
	const pairs = planSkillPairs({ inputs, files, scope: "test", kind: "upgrades" })
	const groups = groupSkillPairs(pairs, files)
	expect(groups.map((group) => group.files[0]?.pairs.length)).toEqual([128, 1])
	expect(groups[0]?.pairs[0]?.reference.revision).toBe("128")
	expect(groups.flatMap((group) => group.pairs.map((pair) => pair.key)).sort()).toEqual(
		pairs.map((pair) => pair.key).sort(),
	)
})

test("bind the Swift release to the removed request type and clear the migrated handler", async () => {
	const { files, key, publication } = hummingbirdFixture()
	const kind = "upgrades"
	const source = await readSnapshotSource({ snapshotFiles: files, inspectionKind: kind })
	// Record every package key requested for this review.
	const requested: string[] = []
	const load = async (keys: string[]) => {
		requested.push(...keys)
		return [publication]
	}
	// Review only matching imports and keep this evidence separate from discovery.
	const inputs = await inspectionSkillInputs({ kind, files, source, load })
	expect(requested).toEqual([key])
	expect(JSON.stringify(source.map)).not.toContain("swiftImports")
	expect(inputs.bindings[0]?.version).toBe("2.0.0")
	const pairs = planSkillPairs({ inputs, files, kind, scope: "swift" })
	expect(pairs.map((pair) => [pair.path, pair.unused])).toEqual([
		["Sources/Api/Orders.swift", false],
		["Sources/Api/Status.swift", true],
	])
	// Require the same advice for a quote and the subsequent review.
	expect(planSkillPairs({ inputs, files, kind, scope: "swift", preview: true }).map((pair) => pair.key)).toEqual(
		pairs.map((pair) => pair.key),
	)
})

test("never load Swift advice for a branch, revision, fork, conflicting version or manifest alone", async () => {
	const { files } = hummingbirdFixture()
	const source = await readSnapshotSource({ snapshotFiles: files, inspectionKind: "upgrades" })
	const location = "https://github.com/hummingbird-project/hummingbird"
	const revision = "b".repeat(40)
	const requests: string[] = []
	// Reuse the source parse but replace the independent lock for every case.
	for (const pins of [
		[{ location, state: { branch: "main", revision } }],
		[{ location, state: { revision } }],
		[{ location: "https://github.com/fork/hummingbird", state: { version: "2.0.0" } }],
		[{ location, state: { version: "2.0.1" } }],
		[
			{ location, state: { version: "2.0.0" } },
			{ location, state: { version: "2.1.0" } },
		],
		[],
	]) {
		if (pins.length) {
			files.set("Package.resolved", JSON.stringify({ version: 3, pins }))
		} else {
			files.delete("Package.resolved")
		}
		// Refuse to query even a local catalog for an unconfirmed installation.
		const inputs = await inspectionSkillInputs({
			files,
			source,
			kind: "upgrades",
			load: async (keys) => {
				requests.push(...keys)
				return []
			},
		})
		expect(inputs.bindings).toHaveLength(0)
	}
	expect(requests).toEqual([])
})

test("select SwiftPM and Xcode locks only for the requested project", () => {
	const selected = ["Phone/Sources/Api/Orders.swift"]
	const project = "Phone/Phone.xcodeproj/project.pbxproj"
	const lock = "Phone/Phone.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
	const paths = [
		...selected,
		project,
		lock,
		"Phone/Package.swift",
		"Phone/Package.resolved",
		"Other/Package.swift",
		"Other/Package.resolved",
	]
	// Keep large Xcode metadata inside its own supported bound.
	const tree = paths.map((path) => ({ path, size: path === project ? 250000 : 60 }))
	expect(skillMetadataPaths(tree, selected)).toEqual([project, lock, "Phone/Package.swift", "Phone/Package.resolved"])
})

test("keep a nested Swift project's imports and explicit calls out of its parent's Skill", async () => {
	const { files, publication } = hummingbirdFixture()
	const nested = "Library/Sources/Other/Server.swift"
	files.set(
		"Library/Package.swift",
		'import PackageDescription\nlet package = Package(name:"Other",targets:[.target(name:"Other")])',
	)
	files.set(nested, "import Hummingbird\nfunc server(){ Hummingbird.HBRequest.init() }")
	// Give only the parent a release pin.
	const inputs = await inspectionSkillInputs({ kind: "upgrades", files, load: async () => [publication] })
	expect(inputs.bindings).toHaveLength(1)
	expect(inputs.bindings[0]?.paths.has(nested)).toBe(false)
})
