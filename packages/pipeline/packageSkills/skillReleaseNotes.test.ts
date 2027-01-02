import { expect, spyOn, test } from "bun:test"
import { createStubRepositoryReader, type GuideRepository, toNpmVersions } from "./guideRepositoryTestFixtures"
import type { SkillPackageMetadata, SkillReleaseNote } from "./skillPackageReleases"
import { listGuideReleaseNotes, readNpmReleaseNotes } from "./skillReleaseNotes"

// create the registry record of an npm package. the versions are its stable releases, oldest first
function createNpmPackageMetadata({
	packageName,
	packageVersions,
	packageDirectory,
}: {
	packageName: string
	packageVersions: string[]
	packageDirectory?: string
}): SkillPackageMetadata {
	return {
		name: packageName,
		repository: { url: "git+https://github.com/acme/kettle.git", directory: packageDirectory },
		"dist-tags": { latest: packageVersions.at(-1)! },
		versions: toNpmVersions(packageName, packageVersions),
	}
}

// read the release pages of a package from a repository, and count the requests for lists of releases
async function readPackageReleaseNotes(
	packageMetadata: SkillPackageMetadata,
	guideRepository: GuideRepository,
): Promise<{ releaseNotes: SkillReleaseNote[]; requestCount: number }> {
	const repositoryReader = createStubRepositoryReader(guideRepository)
	const readReleasesSpy = spyOn(repositoryReader, "readReleases")
	const releaseNotes = await readNpmReleaseNotes({
		packageMetadata,
		repositoryReader,
		githubRepository: guideRepository,
	})
	return { releaseNotes, requestCount: readReleasesSpy.mock.calls.length }
}

const KETTLE_REPOSITORY_NAME = { githubOwner: "acme", githubName: "kettle" }
const toRepositoryRelease = (tagName: string): { tagName: string; body: string } => ({
	tagName,
	body: `Changes of ${tagName}`,
})

test("the releases are read back to the first release of the newest major version", async () => {
	// the release 16.1.0, 150 previews, the release 16.0.0 and 250 older releases
	const previewReleases = Array.from({ length: 150 }, (_, index) =>
		toRepositoryRelease(`v16.1.0-canary.${150 - index}`),
	)
	const olderReleases = Array.from({ length: 250 }, (_, index) => toRepositoryRelease(`v15.0.${250 - index}`))
	const repositoryReleases = [
		toRepositoryRelease("v16.1.0"),
		...previewReleases,
		toRepositoryRelease("v16.0.0"),
		...olderReleases,
	]

	// the second hundred has the release 16.0.0
	const kettlePackageMetadata = createNpmPackageMetadata({
		packageName: "kettle",
		packageVersions: ["15.0.250", "16.0.0", "16.1.0"],
	})
	const { releaseNotes, requestCount } = await readPackageReleaseNotes(kettlePackageMetadata, {
		...KETTLE_REPOSITORY_NAME,
		repositoryReleases,
	})
	expect(requestCount).toBe(2)
	expect(releaseNotes.map(({ version }) => version)).toEqual(["16.1.0", "16.0.0", "15.0.250"])
})

test("a tag with the version alone ends no search for the tags of a package with its name", async () => {
	// the first hundred releases have the 2.0.0 of another package, and the second hundred the teapot's own
	const nightlyReleases = Array.from({ length: 120 }, (_, index) => toRepositoryRelease(`nightly-${index}`))
	const repositoryReleases = ["@acme/teapot@2.1.0", "v2.0.0"].map(toRepositoryRelease)
	repositoryReleases.push(...nightlyReleases, toRepositoryRelease("@acme/teapot@2.0.0"), ...nightlyReleases)
	const teapotPackageMetadata = createNpmPackageMetadata({
		packageName: "@acme/teapot",
		packageVersions: ["2.0.0", "2.1.0"],
	})
	const { releaseNotes, requestCount } = await readPackageReleaseNotes(teapotPackageMetadata, {
		...KETTLE_REPOSITORY_NAME,
		repositoryReleases,
	})
	expect(requestCount).toBe(2)
	expect(releaseNotes.map(({ version }) => version)).toEqual(["2.1.0", "2.0.0"])
})

test("a repository without the first release gets ten requests, and v6.0.0 does not count as 16.0.0", async () => {
	const repositoryReleases = Array.from({ length: 1_200 }, (_, index) =>
		toRepositoryRelease(index === 50 ? "v6.0.0" : `nightly-${index}`),
	)
	const kettlePackageMetadata = createNpmPackageMetadata({ packageName: "kettle", packageVersions: ["16.0.0"] })
	expect(
		(await readPackageReleaseNotes(kettlePackageMetadata, { ...KETTLE_REPOSITORY_NAME, repositoryReleases }))
			.requestCount,
	).toBe(10)
})

test("a request that fails leaves out the older releases", async () => {
	const repositoryReleases = Array.from({ length: 200 }, (_, index) => toRepositoryRelease(`v16.1.${200 - index}`))
	const repositoryReader = createStubRepositoryReader({ ...KETTLE_REPOSITORY_NAME, repositoryReleases })
	const readFixtureReleases = repositoryReader.readReleases

	// GitHub refuses the request for the second hundred
	spyOn(repositoryReader, "readReleases").mockImplementation(async (githubRepository, releaseLimit, pageNumber) => {
		if (pageNumber === 2) {
			throw new Error("rate limit")
		}
		return readFixtureReleases(githubRepository, releaseLimit, pageNumber)
	})

	// the first hundred releases end with 16.1.101
	const packageMetadata = createNpmPackageMetadata({
		packageName: "kettle",
		packageVersions: ["16.1.100", "16.1.101", "16.1.200"],
	})
	const releaseNotes = await readNpmReleaseNotes({
		packageMetadata,
		repositoryReader,
		githubRepository: KETTLE_REPOSITORY_NAME,
	})
	expect(releaseNotes.map(({ version }) => version)).toEqual(["16.1.200", "16.1.101"])
})

test("a tag with a version alone belongs to the package that the repository or a package.json names", async () => {
	const repositoryReleases = [
		{ tagName: "v2.1.0", body: "The lid of `@acme/teapot` is gone." },
		{ tagName: "v2.0.0", body: "The spout of `@acme/cup` and the knob of `@acme/teapot-lid` are gone." },
	]
	const fileTextByPath = {
		"packages/teapot/package.json": '{ "name": "@acme/teapot", "version": "2.1.0" }',
		"packages/cup/package.json": '{ "name": "@acme/cup", "version": "1.0.0" }',
	}
	const readReleaseNoteVersions = async (packageMetadata: SkillPackageMetadata): Promise<string[]> => {
		const { releaseNotes } = await readPackageReleaseNotes(packageMetadata, {
			...KETTLE_REPOSITORY_NAME,
			repositoryReleases,
			fileTextByPath,
		})
		return releaseNotes.map(({ version }) => version)
	}

	// the repository has the name of the first package. the page of a shared tag has to name any other package
	expect(
		await readReleaseNoteVersions(
			createNpmPackageMetadata({ packageName: "kettle", packageVersions: ["2.0.0", "2.1.0"] }),
		),
	).toEqual(["2.1.0", "2.0.0"])
	expect(
		await readReleaseNoteVersions(
			createNpmPackageMetadata({
				packageName: "@acme/teapot",
				packageVersions: ["2.0.0", "2.1.0"],
				packageDirectory: "packages/teapot",
			}),
		),
	).toEqual(["2.1.0"])

	// the package.json at the tag has another version, and a package without a folder has no package.json to read
	expect(
		await readReleaseNoteVersions(
			createNpmPackageMetadata({
				packageName: "@acme/cup",
				packageVersions: ["2.0.0", "2.1.0"],
				packageDirectory: "packages/cup",
			}),
		),
	).toEqual([])
	expect(
		await readReleaseNoteVersions(
			createNpmPackageMetadata({ packageName: "@acme/teapot", packageVersions: ["2.0.0", "2.1.0"] }),
		),
	).toEqual([])
})

test("a package whose name is in its tags gets only the pages of those tags", async () => {
	const repositoryReleases = ["@acme/teapot@2.1.0", "v2.1.0", "@acme/teapot-lid@2.1.0"].map(toRepositoryRelease)
	const fileTextByPath = { "packages/teapot/package.json": '{ "name": "@acme/teapot", "version": "2.1.0" }' }
	const teapotPackageMetadata = createNpmPackageMetadata({
		packageName: "@acme/teapot",
		packageVersions: ["2.1.0"],
		packageDirectory: "packages/teapot",
	})
	const { releaseNotes } = await readPackageReleaseNotes(teapotPackageMetadata, {
		...KETTLE_REPOSITORY_NAME,
		repositoryReleases,
		fileTextByPath,
	})
	expect(releaseNotes.map(({ url }) => url)).toEqual(["https://github.com/acme/kettle/releases/tag/@acme/teapot@2.1.0"])
})

test("the releases that break something come first, and then the newest releases", () => {
	const kettlePackageMetadata = createNpmPackageMetadata({
		packageName: "kettle",
		packageVersions: ["1.0.0", "2.0.0", "2.1.0", "2.2.0", "2.3.0"],
	})
	const releaseNotes = [
		{ version: "2.3.0", text: "A new color." },
		{ version: "2.2.0", text: "A new size." },
		{ version: "2.1.0", text: "The old lid is removed." },
		{ version: "2.0.0", text: "A new kettle." },
		// an older major version, and a version that npm doesn't list
		{ version: "1.0.0", text: "Removed the handle." },
		{ version: "2.4.0", text: "Removed the handle." },
	].map((releaseNote) => ({ ...releaseNote, url: `https://kettle.dev/${releaseNote.version}` }))
	expect(listGuideReleaseNotes({ ...kettlePackageMetadata, releaseNotes }).map(({ version }) => version)).toEqual([
		"2.1.0",
		"2.0.0",
		"2.3.0",
		"2.2.0",
	])
})
