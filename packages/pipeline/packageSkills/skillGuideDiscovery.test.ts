import { expect, test } from "bun:test"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { discoverSkillGuides, isSkillGuideCurrent } from "./skillGuideDiscovery"
import { releaseGuideSections } from "./skillGuideSections"
import { readSkillEvidence } from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"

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
