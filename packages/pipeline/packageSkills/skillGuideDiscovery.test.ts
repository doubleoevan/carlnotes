import { expect, test } from "bun:test"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { skillMigrationText } from "./proposeSkillEntries"
import { discoverSkillGuides, isSkillGuideCurrent } from "./skillGuideDiscovery"
import { releaseGuideSections } from "./skillGuideSections"
import { readSkillEvidence } from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"
import { swiftGuideDeclarations, swiftGuideReader } from "./swiftGuideDeclarations"

const sha = "a".repeat(40)
function metadata(): SkillPackageMetadata {
	return {
		name: "kit",
		registry: "pypi",
		repository: "https://github.com/demo/kit",
		versions: { "1.0.0": {}, "2.0.0": {}, "2.1.0": {} },
		"dist-tags": { latest: "2.1.0" },
	}
}
function guideReader(paths: string[], visibility = "public") {
	return {
		readRepository: async () => ({ visibility, githubName: "kit", githubOwner: "demo", defaultBranch: "main" }),
		readDefaultBranchCommit: async () => sha,
		listTree: async () => paths.map((path) => ({ path, size: 200 })),
		// Return only the files the reader requested.
		readFiles: async (_: unknown, _sha: string, files: string[]) =>
			new Map(
				files.map((f) => [f, "## Upgrade to 2.0\n- Removed the old public API. Migrate callers to the new interface."]),
			),
		readReleases: async () => [
			{
				tagName: "v2.0.0",
				publishedAt: "2026-01-01",
				body: "Removed the old public API. Migrate callers to the new interface.",
			},
		],
	} as unknown as RepositoryReader
}
test("discover one pinned document in the package root with no supplied links", async () => {
	const meta = metadata()
	const signal = new AbortController().signal
	const files = ["docs/upgrading-to-2.md", "docs/upgrading-to-3.md", "sibling/UPGRADE.md", "docs/other.md"]
	const urls = await discoverSkillGuides(meta, [], signal, [], guideReader(files))
	expect(urls).toEqual([`https://github.com/demo/kit/blob/${sha}/docs/upgrading-to-2.md`])
	// Recheck the old commit after a new one becomes current without trusting siblings.
	const url = urls[0]!
	expect(isSkillGuideCurrent(meta, url.replace(sha, "b".repeat(40)))).toBeTrue()
	expect(isSkillGuideCurrent(meta, url.replace("/kit/", "/unknown/"))).toBeFalse()
	const evidence = await readSkillEvidence(meta, url, signal)
	expect(evidence[0]?.version).toBe("2.0.0")
	expect(evidence[0]?.text).toContain("Removed the old public API")
})
// Use a release only after resolving its repository.
test("read the public release when no guide exists and reject unrelated Topic links", async () => {
	const meta = metadata()
	const signal = new AbortController().signal
	const links = ["https://bad.invalid/migration", "https://github.com/demo/other/releases/tag/v2.0.0"]
	expect(await discoverSkillGuides(meta, [], signal, links, guideReader([]))).toEqual([
		"https://github.com/demo/kit/releases/tag/v2.0.0",
	])
	expect(await discoverSkillGuides(metadata(), [], signal, links, guideReader(["UPGRADE.md"], "private"))).toEqual([])
})
// Restrict repository matches to the package directory.
test("limit a monorepo to its own subdirectory and keep verified Topic links", async () => {
	const meta = metadata()
	meta.repository = { url: "https://github.com/demo/kit", directory: "packages/one" }
	const signal = new AbortController().signal
	const paths = ["packages/one/UPGRADE.md", "packages/two/UPGRADE.md", "UPGRADE.md"]
	const urls = await discoverSkillGuides(meta, [], signal, [], guideReader(paths))
	expect(urls).toEqual([`https://github.com/demo/kit/blob/${sha}/packages/one/UPGRADE.md`])
	// Accept a Topic source only after binding it to a published release.
	const note = "https://github.com/demo/kit/releases/tag/2.1.0"
	meta.notes = [{ version: "2.1.0", text: "Official release", url: note }]
	expect((await discoverSkillGuides(meta, [], signal, [note], guideReader(paths)))[0]).toBe(note)
})
test("preserve release headings across bounded excerpts and remove complete fixes before splitting", () => {
	const guide = {
		name: "kit",
		version: "2.1.0",
		versions: ["1.0.0", "2.0.0", "2.1.0"],
		url: "https://kit.dev/v2/changelog",
	}
	const lines = [
		"## 2.1.0",
		"### Fixes",
		"oldValue ".repeat(900),
		"## Migration from 1.0 to 2.0",
		"- Removed publicAPI. ".repeat(650),
		"## 1.0.0",
		"Removed earlier.",
	].join("\n")
	const excerpts = releaseGuideSections(guide, lines)
	expect(excerpts.length).toBeGreaterThan(1)
	// Check every chunk against the intended release.
	for (const excerpt of excerpts) {
		expect(excerpt.version).toBe("2.0.0")
		expect(excerpt.text).toStartWith("## v2.0.0")
		expect(excerpt.text).not.toMatch(/earlier|oldValue/)
	}
})

test("read only public names and argument labels discussed by the Swift guide at both tags", async () => {
	const previous = "b".repeat(40)
	const name = "github.com/demo/kit"
	const meta = {
		...metadata(),
		registry: "swift" as const,
		name,
		versions: { "1.0.0": { gitHead: previous }, "2.0.0": { gitHead: sha } },
	}
	const text =
		"We removed the “XY” prefix from all names. Box no longer has a color. Shape.dot changed argument labels.\n## Bug fixes\nFixed Box.weight."
	const section = {
		registry: "swift" as const,
		name,
		version: "2.0.0",
		versions: Object.keys(meta.versions),
		text,
		url: "https://github.com/demo/kit/releases/tag/2.0.0",
	}
	// Verify the file selection separately from the contents.
	const paths = ["Sources/Kit/Box.swift", "Sources/Kit/Shape.swift", "Tests/Box.swift", "Sources/Kit/Secret.swift"]
	const commits: string[] = []
	const reader = guideReader(paths)
	reader.readFiles = async (_, commit, files) => {
		expect(files).toEqual(paths.slice(0, 2))
		commits.push(commit)
		const label = commit === sha ? "width" : "radius"
		// Exclude implementation text and names from unrelated bug fixes.
		return new Map([
			[paths[0]!, "public struct XYBox {\n    public var color: String { leak() }\n    public var weight: Int\n}"],
			[paths[1]!, "public indirect enum Shape {\n    case dot(" + label + ": Int)\n}"],
		])
	}
	// Confirm the writer still sees the labels after filtering fixes.
	const signal = AbortSignal.timeout(1000)
	const sharedReader = swiftGuideReader(signal, reader)
	const [excerpt, second] = await Promise.all([
		swiftGuideDeclarations(meta, section, signal, sharedReader),
		swiftGuideDeclarations(meta, section, signal, sharedReader),
	])
	expect(second).toEqual(excerpt)
	const source = skillMigrationText(excerpt.text)
	expect(commits.sort()).toEqual([sha, previous])
	expect(source).toContain("XYBox.color")
	expect(source).toContain("Shape.dot(radius: Int)")
	expect(source).toContain("Shape.dot(width: Int)")
	expect(source).not.toMatch(/leak|weight/)
	// Reject unverified addresses and incomplete release pairs without fetching any source.
	for (const unavailable of [guideReader(paths, "private"), guideReader(paths)]) {
		if ((await unavailable.readRepository("")).visibility === "public") {
			const original = unavailable.readRepository
			unavailable.readRepository = async (address) => ({ ...(await original(address)), githubOwner: "other" })
		}
		// Fail if the lookup proceeds past repository metadata.
		unavailable.listTree = async () => {
			throw Error("Unexpected source read")
		}
		expect(await swiftGuideDeclarations(meta, section, signal, unavailable)).toBe(section)
	}
	// Keep guides without both commits unchanged.
	expect(await swiftGuideDeclarations({ ...meta, versions: {} }, section, signal, reader)).toBe(section)
	expect(commits).toHaveLength(2)
})

test("keep each migration heading with its own examples and retain small removals", () => {
	const guide = {
		name: "kit",
		version: "2.1.0",
		versions: ["1.0.0", "2.0.0", "2.1.0"],
		url: "https://kit.dev/v2/changelog",
	}
	const lines = [
		"## 2.0.0",
		"### Module layout",
		"Removed require support. ".repeat(16),
		"### Routes",
		"A trailing parameter now throws. ".repeat(24),
		"### Removed legacy",
	]
	const sections = releaseGuideSections(guide, lines.join("\n"))
	expect(sections).toHaveLength(3)
	expect(sections[0]?.text).toContain("Module layout")
	// Keep neighboring headings on separate receipts.
	expect(sections[0]?.text).not.toContain("Routes")
	expect(sections[1]?.text).toContain("Routes")
	expect(sections[2]?.text).toContain("Removed legacy")
	expect(sections.every((section) => section.text.startsWith("## v2.0.0\n"))).toBeTrue()
})

test("bound a dense list and skip a repeated navigation footer without losing any migration", () => {
	const guide = {
		name: "kit",
		version: "2.1.0",
		versions: ["1.0.0", "2.0.0", "2.1.0"],
		url: "https://kit.dev/v2/changelog",
	}
	const rows = Array.from({ length: 19 }, (_, index) => "- Removed old_" + index + ".")
	const body = [
		"## 2.0.0",
		"On this page",
		"### Removed types",
		...rows,
		"### Removed exports",
		"The legacy global is no longer exported.",
		"### Removed settings",
		"Old settings have no effect on new callers.",
		"###",
		"On this page",
		"Removed types",
		"Removed exports",
		"Removed settings",
	].join("\n")
	const excerpts = releaseGuideSections(guide, body)
	const text = excerpts.map((excerpt) => excerpt.text).join("\n")
	expect(text.split("On this page")).toHaveLength(2)
	const lastChange = "Removed a final setting at the end of the document."
	const extended = releaseGuideSections(guide, body + "\n" + lastChange)
	expect(extended.at(-1)?.text).toContain(lastChange)
	// Check that each migration appears once and each request stays small.
	for (const row of rows) {
		expect(text.split(row)).toHaveLength(2)
	}
	for (const excerpt of excerpts) {
		expect(excerpt.text.match(/- Removed old_/g)?.length ?? 0).toBeLessThanOrEqual(6)
	}
})
