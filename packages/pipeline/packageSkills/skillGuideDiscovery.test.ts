import { expect, test } from "bun:test"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { toNpmVersions } from "./guideRepositoryTestFixtures"
import { skillMigrationText } from "./proposeSkillEntries"
import { readGuidePage } from "./readGuidePage"
import { discoverSkillGuides, isSkillGuideCurrent, readPublicRepositoryUrls } from "./skillGuideDiscovery"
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
	// Leave out the guide of another major version, another package's guide and a file that is no guide.
	const packageMetadata = metadata()
	const signal = new AbortController().signal
	const files = ["docs/upgrading-to-2.md", "docs/upgrading-to-3.md", "sibling/UPGRADE.md", "docs/other.md"]
	const urls = await discoverSkillGuides(packageMetadata, [], signal, [], guideReader(files))
	expect(urls).toEqual([`https://github.com/demo/kit/blob/${sha}/docs/upgrading-to-2.md`])
	// Read the page that was found.
	const { guideSections } = await readGuidePage({ packageMetadata, url: urls[0]!, signal })
	expect(guideSections[0]?.version).toBe("2.0.0")
	expect(guideSections[0]?.text).toContain("Removed the old public API")
})
test("no guide is found for unrelated Topic links, and nothing is read from a private repository", async () => {
	// Offer a page of another host and a release page of another repository.
	const packageMetadata = metadata()
	const signal = new AbortController().signal
	const links = ["https://bad.invalid/migration", "https://github.com/demo/other/releases/tag/v2.0.0"]
	expect(await discoverSkillGuides(packageMetadata, [], signal, links, guideReader([]))).toEqual([])
	expect(await discoverSkillGuides(metadata(), [], signal, links, guideReader(["UPGRADE.md"], "private"))).toEqual([])
})

test("the release pages of an npm package are read even if its repository has too many files to list", async () => {
	// offer a package whose repository's files can't be listed
	const packageMetadata = { ...metadata(), registry: "npm" as const }
	packageMetadata.versions = toNpmVersions("kit", Object.keys(packageMetadata.versions))
	const repositoryReader = guideReader([])
	repositoryReader.listTree = async () => {
		throw new Error("too many requests")
	}

	// find no guide, and keep the release page
	expect(await discoverSkillGuides(packageMetadata, [], new AbortController().signal, [], repositoryReader)).toEqual([])
	expect(packageMetadata.releaseNotes?.map(({ version, url }) => [version, url])).toEqual([
		["2.0.0", "https://github.com/demo/kit/releases/tag/v2.0.0"],
	])
})

test("the page of the newest major version is found anywhere in the docs of a package's own repository", async () => {
	const signal = new AbortController().signal
	const guideFilePaths = [
		"docs/guides/upgrading/version-2.mdx",
		"docs/src/use/migrate-to-2.0.0.md",
		"docs/guides/upgrading/version-1.mdx",
		"docs/guides/version-2.mdx",
		"examples/upgrading/version-2.mdx",
	]
	const toGuideFileUrl = (guideFilePath: string): string => `https://github.com/demo/kit/blob/${sha}/${guideFilePath}`
	expect(await discoverSkillGuides(metadata(), [], signal, [], guideReader(guideFilePaths))).toEqual(
		guideFilePaths.slice(0, 2).map(toGuideFileUrl),
	)

	// another package of the repository gets none of these pages
	const otherPackageMetadata = {
		...metadata(),
		name: "lid",
		repository: { url: metadata().repository, directory: "packages/lid" },
	}
	expect(
		await discoverSkillGuides(
			otherPackageMetadata as SkillPackageMetadata,
			[],
			signal,
			[],
			guideReader(guideFilePaths),
		),
	).toEqual([])
})

test("pages about an upgrade are read before a changelog, after the pages of the Topic", async () => {
	const packageMetadata = metadata()
	const guideFilePaths = ["CHANGELOG.md", "MIGRATION.md"]
	const releasePageUrl = "https://github.com/demo/kit/releases/tag/v2.1.0"
	packageMetadata.releaseNotes = [
		{ version: "2.1.0", text: "Read https://kit.news/kit-2-upgrade-guide.", url: releasePageUrl },
	]
	const guideUrls = await discoverSkillGuides(
		packageMetadata,
		[],
		new AbortController().signal,
		[releasePageUrl],
		guideReader(guideFilePaths),
	)
	expect(guideUrls).toEqual([
		releasePageUrl,
		"https://kit.news/kit-2-upgrade-guide",
		`https://github.com/demo/kit/blob/${sha}/MIGRATION.md`,
		`https://github.com/demo/kit/blob/${sha}/CHANGELOG.md`,
	])
})
// Restrict repository matches to the package directory.
test("limit a monorepo to its own subdirectory and keep verified Topic links", async () => {
	const packageMetadata = metadata()
	packageMetadata.repository = { url: "https://github.com/demo/kit", directory: "packages/one" }
	const signal = new AbortController().signal
	const paths = ["packages/one/UPGRADE.md", "packages/two/UPGRADE.md", "UPGRADE.md"]
	const urls = await discoverSkillGuides(packageMetadata, [], signal, [], guideReader(paths))
	expect(urls).toEqual([`https://github.com/demo/kit/blob/${sha}/packages/one/UPGRADE.md`])
	// Accept a Topic source only after binding it to a published release.
	const note = "https://github.com/demo/kit/releases/tag/2.1.0"
	packageMetadata.releaseNotes = [{ version: "2.1.0", text: "Official release", url: note }]
	expect((await discoverSkillGuides(packageMetadata, [], signal, [note], guideReader(paths)))[0]).toBe(note)
})
test("read only public names and argument labels discussed by the Swift guide at both tags", async () => {
	const previous = "b".repeat(40)
	const name = "github.com/demo/kit"
	const packageMetadata = {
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
		versions: Object.keys(packageMetadata.versions),
		text,
		url: "https://github.com/demo/kit/releases/tag/2.0.0",
	}
	// Verify the file selection separately from the contents.
	const paths = ["Sources/Kit/Box.swift", "Sources/Kit/Shape.swift", "Tests/Box.swift", "Sources/Kit/Secret.swift"]
	const commits: string[] = []
	const repositoryReader = guideReader(paths)
	repositoryReader.readFiles = async (_, commit, files) => {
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
	const sharedReader = swiftGuideReader(signal, repositoryReader)
	const [excerpt, second] = await Promise.all([
		swiftGuideDeclarations(packageMetadata, section, signal, sharedReader),
		swiftGuideDeclarations(packageMetadata, section, signal, sharedReader),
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
		expect(await swiftGuideDeclarations(packageMetadata, section, signal, unavailable)).toBe(section)
	}
	// Keep guides without both commits unchanged.
	expect(await swiftGuideDeclarations({ ...packageMetadata, versions: {} }, section, signal, repositoryReader)).toBe(
		section,
	)
	expect(commits).toHaveLength(2)
})

// the addresses of pages of published entries, and whether each page still belongs to the package "kit"
const PUBLISHED_PAGES: [sourceUrl: string, isCurrent: boolean][] = [
	// guide files at an older commit, also of an older major version
	[`https://github.com/demo/kit/blob/${"b".repeat(40)}/docs/upgrading-to-2.md`, true],
	[`https://github.com/demo/kit/blob/${"b".repeat(40)}/MIGRATION-1.md`, true],
	[`https://github.com/demo/kit/blob/${"b".repeat(40)}/docs/guides/upgrading/version-1.mdx`, true],
	[`https://github.com/acme/kit/blob/${"b".repeat(40)}/CHANGELOG.md`, true],
	// release pages that the record doesn't have, and a page that a release linked
	["https://github.com/demo/kit/releases/tag/v1.0.0", true],
	["https://github.com/demo/kit/releases/tag/kit@1.0.0", true],
	["https://kit.news/kit-1-upgrade-guide", true],
	// another repository, a file that is no guide, a file that can change, and releases that are not the package's
	[`https://github.com/demo/other/blob/${"b".repeat(40)}/CHANGELOG.md`, false],
	[`https://github.com/demo/kit-tools/blob/${"b".repeat(40)}/CHANGELOG.md`, false],
	[`https://github.com/demo/kit/blob/${"b".repeat(40)}/README.md`, false],
	[`https://github.com/demo/kit/blob/${"b".repeat(40)}/packages/lid/CHANGELOG.md`, false],
	["https://github.com/demo/kit/blob/main/CHANGELOG.md", false],
	["https://github.com/demo/kit/releases/tag/v3.0.0", false],
	["https://github.com/demo/kit/releases/tag/v11.0.0", false],
	["https://github.com/demo/kit/issues/1.0.0", false],
	["https://kit.news/kit-3-upgrade-guide", false],
	["https://kit.news/teapot-1-upgrade-guide", false],
]

test.each(PUBLISHED_PAGES)("the published page %s is still valid: %p", (sourceUrl, isCurrentPage) => {
	const repositoryUrls = ["https://github.com/demo/kit", "https://github.com/acme/kit"]
	expect(isSkillGuideCurrent({ packageMetadata: metadata(), sourceUrl, repositoryUrls })).toBe(isCurrentPage)
})

test("a page of a repository that is not public anymore is not valid", async () => {
	const sourceUrl = `https://github.com/demo/kit/blob/${sha}/CHANGELOG.md`
	const signal = new AbortController().signal
	const isPublishedPageCurrent = async (repositoryReader: RepositoryReader): Promise<boolean> => {
		const repositoryUrls = await readPublicRepositoryUrls({ packageMetadata: metadata(), signal, repositoryReader })
		return isSkillGuideCurrent({ packageMetadata: metadata(), sourceUrl, repositoryUrls })
	}

	// ask about the same page before and after the repository went private
	expect(await isPublishedPageCurrent(guideReader([]))).toBe(true)
	expect(await isPublishedPageCurrent(guideReader([], "private"))).toBe(false)

	// a failed request throws an error
	const failingRepositoryReader = guideReader([])
	failingRepositoryReader.readRepository = async () => {
		throw new Error("rate limit")
	}
	await expect(isPublishedPageCurrent(failingRepositoryReader)).rejects.toThrow("rate limit")
})

test("a renamed repository has its old address and its new address", async () => {
	const packageMetadata = { ...metadata(), repository: "https://github.com/oldowner/kit" }
	expect(
		await readPublicRepositoryUrls({
			packageMetadata,
			signal: new AbortController().signal,
			repositoryReader: guideReader([]),
		}),
	).toEqual(["https://github.com/oldowner/kit", "https://github.com/demo/kit"])
	const packageMetadataWithoutRepository = { ...metadata(), repository: undefined }
	expect(
		await readPublicRepositoryUrls({
			packageMetadata: packageMetadataWithoutRepository,
			signal: new AbortController().signal,
			repositoryReader: guideReader([]),
		}),
	).toEqual([])
})
