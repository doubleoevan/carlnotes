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
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { fixtureEntries, skillFixtureFiles } from "./skillFixtures"

// Exercise every registry in the publisher's own roster.
for (const registry of Object.keys(skillLanguages) as SkillRegistry[]) {
	test(`bind an exact direct dependency only within its published interval on ${registry}`, async () => {
		// Use valid registry coordinates.
		const packageName =
			registry === "go"
				? "example.org/kit"
				: registry === "maven"
					? "org.example:kit"
					: registry === "composer"
						? "example/kit"
						: "kit"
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
		["a/package.json", "{}"],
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
