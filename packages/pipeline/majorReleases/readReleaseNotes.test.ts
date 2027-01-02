import { afterEach, expect, test } from "bun:test"
import type { MajorRelease } from "./findMajorRelease"
import { restoreRegistries, stubRegistries, toStubReleaseUrl } from "./majorReleaseTestFixtures"
import { MakerPageError } from "./packageReader"
import { isPackageInReleaseNotes, readReleaseNotes } from "./readReleaseNotes"

const REPOSITORY_NAME = "acme/kettle-tools"
const PUBLISHED_AT = "2026-12-01T00:00:00.000Z"

// a text that explains a version by itself
const LONG_RELEASE_NOTES =
	"The whistle is gone. Kettles now stop at 100 degrees by themselves, and every lid needs a hinge. Update your lids before you upgrade, because the old ones no longer fit."

const kettleRelease: MajorRelease = {
	packageKey: "@acme/kettle",
	packageName: "@acme/kettle",
	packageVersion: "2.0.0",
	publishedAt: new Date(PUBLISHED_AT),
	yearlyMajorVersionCount: 1,
	repositoryUrl: `https://github.com/${REPOSITORY_NAME}`,
}

afterEach(restoreRegistries)

// a release with a tag and its notes
function toStubRelease({ tagName, body }: { tagName: string; body: string }): {
	tagName: string
	body: string
	publishedAt: string
} {
	return { tagName, body, publishedAt: PUBLISHED_AT }
}

function toReleaseUrl(tagName: string): string {
	return toStubReleaseUrl({ repositoryName: REPOSITORY_NAME, tagName })
}

test.each([
	"@acme/kettle@2.0.0",
	"kettle@2.0.0",
	"@acme/kettle-v2.0.0",
	"kettle-v2.0.0",
	"kettle_v2.0.0",
	"kettle-2.0.0",
	"kettle/v2.0.0",
	"kettle/2.0.0",
	"release-2.0.0",
	"rel/2.0.0",
	"v2.0.0",
	"2.0.0",
])("the release of the tag %s has the notes", async (tagName) => {
	stubRegistries(
		{},
		{ repositories: { [REPOSITORY_NAME]: { releases: [toStubRelease({ tagName, body: LONG_RELEASE_NOTES })] } } },
	)
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: toReleaseUrl(tagName),
		releaseNotesText: LONG_RELEASE_NOTES,
	})
})

test("a tag with the package's name comes before a tag with only the version", async () => {
	const stubReleases = [
		toStubRelease({ tagName: "v2.0.0", body: `Teapots: ${LONG_RELEASE_NOTES}` }),
		toStubRelease({ tagName: "kettle@2.0.0", body: LONG_RELEASE_NOTES }),
	]
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: { releases: stubReleases } } })
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: toReleaseUrl("kettle@2.0.0"),
		releaseNotesText: LONG_RELEASE_NOTES,
	})
})

test("a release from long before the version is about another package", async () => {
	// stub a repository with one release of the date
	const toRepositoryOptions = (publishedAt: string): Parameters<typeof stubRegistries>[1] => ({
		repositories: {
			[REPOSITORY_NAME]: {
				releases: [{ ...toStubRelease({ tagName: "v2.0.0", body: LONG_RELEASE_NOTES }), publishedAt }],
			},
		},
	})
	stubRegistries({}, toRepositoryOptions("2024-03-01T00:00:00Z"))
	expect(await readReleaseNotes(kettleRelease)).toBeNull()

	// the release can come some hours before the version or weeks after it
	for (const publishedAt of ["2026-11-30T18:00:00Z", "2027-01-12T00:00:00Z"]) {
		stubRegistries({}, toRepositoryOptions(publishedAt))
		expect((await readReleaseNotes(kettleRelease))?.url).toBe(toReleaseUrl("v2.0.0"))
	}
})

test("the notes of a Go module are at the tag of its version", async () => {
	stubRegistries(
		{},
		{
			repositories: {
				[REPOSITORY_NAME]: { releases: [toStubRelease({ tagName: "v7.0.0", body: LONG_RELEASE_NOTES })] },
			},
		},
	)
	const goRelease = { ...kettleRelease, packageName: "github.com/acme/kettle-tools/v7", packageVersion: "v7.0.0" }
	expect((await readReleaseNotes(goRelease))?.url).toBe(toReleaseUrl("v7.0.0"))
})

test("a repository without the release has the notes in its changelog", async () => {
	const filesByTag = {
		HEAD: {
			"CHANGELOG.md": `## 2.0.0\n\n- Teapots: ${LONG_RELEASE_NOTES}`,
			"packages/kettle/CHANGELOG.md": `# Kettle\n\n## 2.0.0\n\n${LONG_RELEASE_NOTES}\n\n## 1.9.0\n\n- Add a lid`,
			"packages/kettle/README.md": LONG_RELEASE_NOTES,
		},
	}
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: { filesByTag } } })
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: `https://github.com/${REPOSITORY_NAME}/blob/HEAD/packages/kettle/CHANGELOG.md`,
		releaseNotesText: `## 2.0.0\n\n${LONG_RELEASE_NOTES}`,
	})
})

test("the changelog of the same major version comes before the other changelogs", async () => {
	const majorNumbers = Array.from({ length: 20 }, (_, i) => i + 1)
	const changelogFileEntries = majorNumbers.map((majorNumber) => [
		`docs/CHANGELOG-${majorNumber}.0.md`,
		`# ${majorNumber}.0.0\n\n${LONG_RELEASE_NOTES}`,
	])
	stubRegistries(
		{},
		{ repositories: { [REPOSITORY_NAME]: { filesByTag: { HEAD: Object.fromEntries(changelogFileEntries) } } } },
	)
	const releaseNotes = await readReleaseNotes({ ...kettleRelease, packageVersion: "18.0.0" })
	expect(releaseNotes?.url).toBe(`https://github.com/${REPOSITORY_NAME}/blob/HEAD/docs/CHANGELOG-18.0.md`)
})

test("the first page that a short release text links replaces the text", async () => {
	const announcementUrl = "https://blog.acme.dev/kettle-2/"
	const releaseBody = `Read ${announcementUrl}\r\n\r\n**Full Changelog**: https://github.com/acme/kettle-tools/compare/v1.9.0...v2.0.0`
	const pageHtml = `<html><body><nav>All posts</nav><main><h1>Kettle 2</h1><p>${LONG_RELEASE_NOTES}</p></main></body></html>`
	stubRegistries(
		{},
		{
			repositories: { [REPOSITORY_NAME]: { releases: [toStubRelease({ tagName: "v2.0.0", body: releaseBody })] } },
			publicPagesByUrl: {
				[announcementUrl]: () => new Response(pageHtml, { headers: { "Content-Type": "text/html" } }),
			},
		},
	)
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: announcementUrl,
		releaseNotesText: `# Kettle 2\n${LONG_RELEASE_NOTES}`,
	})
})

test("a linked file of a repository is read as plain text, and only its section counts", async () => {
	const fileUrl = `https://github.com/${REPOSITORY_NAME}/blob/v2.0.0/CHANGELOG.md#200`
	const responseHeaders = { "Content-Type": "text/plain; charset=utf-8" }
	const changelogText = `## 2.0.1\n\n- Fix the lid\n\n## 2.0.0\n\n${LONG_RELEASE_NOTES}\n\n## 1.9.0\n\n- Add a lid`
	const registryStub = stubRegistries(
		{},
		{
			repositories: {
				[REPOSITORY_NAME]: {
					releases: [toStubRelease({ tagName: "v2.0.0", body: `See [the changelog](${fileUrl}).` })],
				},
			},
			publicPagesByUrl: {
				[`https://raw.githubusercontent.com/${REPOSITORY_NAME}/v2.0.0/CHANGELOG.md#200`]: () =>
					new Response(changelogText, { headers: responseHeaders }),
			},
		},
	)
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: fileUrl,
		releaseNotesText: `## 2.0.0\n\n${LONG_RELEASE_NOTES}`,
	})
	expect(registryStub.requestedUrls).toHaveLength(2)
})

test("the links that GitHub adds by itself and a hidden comment explain nothing", async () => {
	const releaseBody = `<!-- Release notes generated using configuration in .github/release.yml, ${LONG_RELEASE_NOTES} -->\n\n**Full Changelog**: https://github.com/acme/kettle-tools/compare/v1.9.0...v2.0.0`
	const stubRepository = { releases: [toStubRelease({ tagName: "v2.0.0", body: releaseBody })] }
	const registryStub = stubRegistries({}, { repositories: { [REPOSITORY_NAME]: stubRepository } })
	expect(await readReleaseNotes(kettleRelease)).toBeNull()
	expect(new Set(registryStub.requestedUrls)).toEqual(new Set(["https://api.github.com/graphql"]))

	// a changelog still explains the version
	const filesByTag = { HEAD: { "CHANGELOG.md": `## 2.0.0\n\n${LONG_RELEASE_NOTES}` } }
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: { ...stubRepository, filesByTag } } })
	expect((await readReleaseNotes(kettleRelease))?.url).toEndWith("/blob/HEAD/CHANGELOG.md")
})

test("a sentence counts if no other place says more, and a title alone never counts", async () => {
	const shortReleaseNotes = "The first stable release, compatible with Kettle 1.9 in every way."
	const stubRepository = { releases: [toStubRelease({ tagName: "v2.0.0", body: shortReleaseNotes })] }
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: stubRepository } })
	expect(await readReleaseNotes(kettleRelease)).toEqual({
		url: toReleaseUrl("v2.0.0"),
		releaseNotesText: shortReleaseNotes,
	})

	// the changelog says more
	const filesByTag = { HEAD: { "CHANGELOG.md": `## 2.0.0\n\n${LONG_RELEASE_NOTES}` } }
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: { ...stubRepository, filesByTag } } })
	expect((await readReleaseNotes(kettleRelease))?.url).toEndWith("/blob/HEAD/CHANGELOG.md")

	// a title alone
	stubRegistries(
		{},
		{
			repositories: { [REPOSITORY_NAME]: { releases: [toStubRelease({ tagName: "v2.0.0", body: "Release 2.0.0" })] } },
		},
	)
	expect(await readReleaseNotes(kettleRelease)).toBeNull()
})

test("a .NET package has its notes on Microsoft's page of breaking changes", async () => {
	const breakingChangesUrl = "https://learn.microsoft.com/en-us/dotnet/core/compatibility/11"
	const pageHtml = `<main><h1>Breaking changes in .NET 11</h1><p>${LONG_RELEASE_NOTES}</p></main>`
	const registryStub = stubRegistries(
		{},
		{
			publicPagesByUrl: {
				[breakingChangesUrl]: () => new Response(pageHtml, { headers: { "Content-Type": "text/html" } }),
			},
		},
	)
	const dotnetRelease = {
		...kettleRelease,
		packageName: "Microsoft.Extensions.DependencyInjection",
		packageVersion: "11.0.0",
		repositoryUrl: "https://github.com/dotnet/dotnet",
	}
	expect(await readReleaseNotes(dotnetRelease)).toEqual({
		url: breakingChangesUrl,
		releaseNotesText: `# Breaking changes in .NET 11\n${LONG_RELEASE_NOTES}`,
	})
	expect(registryStub.requestedUrls).toEqual([breakingChangesUrl])
})

test("a repository that moved has its notes at its current address", async () => {
	const movedRepository = {
		currentRepositoryName: "teapot/kettle-tools",
		releases: [toStubRelease({ tagName: "v2.0.0", body: LONG_RELEASE_NOTES })],
	}
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: movedRepository } })
	expect((await readReleaseNotes(kettleRelease))?.url).toBe(
		"https://github.com/teapot/kettle-tools/releases/tag/v2.0.0",
	)
})

test("a package without a repository on GitHub has no notes, and nothing is requested", async () => {
	const registryStub = stubRegistries({})
	for (const repositoryUrl of [undefined, "https://gitlab.com/acme/kettle"]) {
		expect(await readReleaseNotes({ ...kettleRelease, repositoryUrl })).toBeNull()
	}
	expect(registryStub.requestedUrls).toEqual([])

	// GitHub doesn't know the repository, or it has neither a release nor a changelog
	expect(await readReleaseNotes(kettleRelease)).toBeNull()
	stubRegistries(
		{},
		{ repositories: { [REPOSITORY_NAME]: { filesByTag: { HEAD: { "README.md": LONG_RELEASE_NOTES } } } } },
	)
	expect(await readReleaseNotes(kettleRelease)).toBeNull()
})

test("the changelog replaces a linked page that is gone, and a linked page that is down is an error", async () => {
	const pageUrl = "https://blog.acme.dev/kettle-2/"
	const stubRepositories = {
		[REPOSITORY_NAME]: {
			releases: [toStubRelease({ tagName: "v2.0.0", body: `See ${pageUrl}` })],
			filesByTag: { HEAD: { "CHANGELOG.md": `## 2.0.0\n\n${LONG_RELEASE_NOTES}` } },
		},
	}
	stubRegistries(
		{},
		{
			repositories: stubRepositories,
			publicPagesByUrl: { [pageUrl]: () => new Response("Not found", { status: 404 }) },
		},
	)
	expect((await readReleaseNotes(kettleRelease))?.url).toEndWith("/blob/HEAD/CHANGELOG.md")

	// a page that is down for now is an error, so the Finding doesn't get another page
	stubRegistries(
		{},
		{
			repositories: stubRepositories,
			publicPagesByUrl: { [pageUrl]: () => new Response("Try later", { status: 503 }) },
		},
	)
	const failedReleaseNotesRead = readReleaseNotes(kettleRelease)
	await expect(failedReleaseNotesRead).rejects.toBeInstanceOf(MakerPageError)
	await expect(failedReleaseNotesRead).rejects.toHaveProperty("cause.status", 503)
})

test("a link in the title of a pull request is not the maker's page", async () => {
	const changeLine = `* See https://evil.example/kettle-2 by @stranger in https://github.com/${REPOSITORY_NAME}/pull/1`
	const filesByTag = { HEAD: { "CHANGELOG.md": `## 2.0.0\n\n${LONG_RELEASE_NOTES}` } }
	const publicPagesByUrl = { "https://evil.example/kettle-2": () => new Response(`<p>${LONG_RELEASE_NOTES}</p>`) }
	stubRegistries(
		{},
		{
			repositories: {
				[REPOSITORY_NAME]: { releases: [toStubRelease({ tagName: "v2.0.0", body: changeLine })], filesByTag },
			},
			publicPagesByUrl,
		},
	)
	expect((await readReleaseNotes(kettleRelease))?.url).toBe(
		`https://github.com/${REPOSITORY_NAME}/blob/HEAD/CHANGELOG.md`,
	)
})

test("notes that belong to another Finding give way to the next place", async () => {
	const filesByTag = { HEAD: { "CHANGELOG.md": `## 2.0.0\n\n${LONG_RELEASE_NOTES}` } }
	const stubReleases = [toStubRelease({ tagName: "v2.0.0", body: `Teapots: ${LONG_RELEASE_NOTES}` })]
	stubRegistries({}, { repositories: { [REPOSITORY_NAME]: { releases: stubReleases, filesByTag } } })
	expect(
		await readReleaseNotes(kettleRelease, { isTakenPage: (pageUrl) => pageUrl === toReleaseUrl("v2.0.0") }),
	).toEqual({
		url: `https://github.com/${REPOSITORY_NAME}/blob/HEAD/CHANGELOG.md`,
		releaseNotesText: `## 2.0.0\n\n${LONG_RELEASE_NOTES}`,
	})

	// a package has no notes if every page belongs to another Finding
	expect(await readReleaseNotes(kettleRelease, { isTakenPage: () => true })).toBeNull()
})

test.each<[string, { url: string; releaseNotesText: string }, boolean]>([
	["the full name", { url: toReleaseUrl("v2.0.0"), releaseNotesText: "`@acme/kettle` boils faster" }, true],
	["a longer name", { url: toReleaseUrl("v2.0.0"), releaseNotesText: "@acme/kettle-lid closes by itself" }, false],
	[
		"a name inside an address",
		{ url: toReleaseUrl("v2.0.0"), releaseNotesText: "https://npm.example/@acme/kettle/lid" },
		false,
	],
	["the last part of the name", { url: toReleaseUrl("v2.0.0"), releaseNotesText: "The kettle boils faster" }, false],
	["a tag with the name", { url: toReleaseUrl("@acme/kettle@2.0.0"), releaseNotesText: LONG_RELEASE_NOTES }, true],
	["a tag with another name", { url: toReleaseUrl("@acme/teapot@2.0.0"), releaseNotesText: LONG_RELEASE_NOTES }, false],
	[
		"a changelog in the package's folder",
		{
			url: `https://github.com/${REPOSITORY_NAME}/blob/HEAD/packages/kettle/CHANGELOG.md`,
			releaseNotesText: LONG_RELEASE_NOTES,
		},
		true,
	],
	[
		"a changelog of the whole repository",
		{ url: `https://github.com/${REPOSITORY_NAME}/blob/HEAD/CHANGELOG.md`, releaseNotesText: LONG_RELEASE_NOTES },
		false,
	],
])("notes name a package: %s", (_, releaseNotes, isNamedPackage) => {
	expect(isPackageInReleaseNotes(releaseNotes, kettleRelease)).toBe(isNamedPackage)
})
