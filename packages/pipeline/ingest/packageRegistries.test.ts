// the package registries ingester reads the list of a Topic, keeps the pages of a registry that is down, and sends
// requests only to public lists
import { afterEach, expect, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	REGISTRY_HOSTS,
	restoreRegistries,
	type StubMajorRelease,
	stubMajorReleases,
	toStubReleaseNotes,
} from "../majorReleases/majorReleaseTestFixtures"
import * as maxTopicFindings from "../review/maxTopicFindings"
import type { IngestResult, Source } from "./ingester"
import { packageRegistriesIngester } from "./packageRegistries"

const releasesTopicSource = { id: "source_1", topicId: "topic_1", kind: "package_registries", config: {} } as Source

const KETTLE_PAGE_URL = "https://github.com/acme/kettle/releases/tag/v2.0.0"

// a package of each registry that many repositories name
const MAJOR_RELEASES: StubMajorRelease[] = [
	{ packageRegistry: "npm", packageName: "@acme/kettle", repositoryCount: 90 },
	{ packageRegistry: "pypi", packageName: "py-kettle", repositoryCount: 90 },
	{ packageRegistry: "cargo", packageName: "rs-kettle", repositoryCount: 90 },
	{ packageRegistry: "go", packageName: "example.com/kettle", repositoryCount: 90 },
	{ packageRegistry: "maven", packageName: "com.acme:jvm-kettle", repositoryCount: 90 },
	{ packageRegistry: "nuget", packageName: "Acme.Kettle", repositoryCount: 90 },
	{ packageRegistry: "composer", packageName: "acme/php-kettle", repositoryCount: 90 },
	{ packageRegistry: "rubygems", packageName: "rb-kettle", repositoryCount: 90 },
	// a Swift package counts only if the public Swift Package Index lists it
	{ packageRegistry: "swift", packageName: "github.com/apple/swift-argument-parser", repositoryCount: 90 },
]

afterEach(() => {
	restoreConnectionPool()
	restoreRegistries()
})

type StubFinding = Partial<maxTopicFindings.TopicFindingRow>

// the Topic has these Findings from its last Scan, and no package has a Skill
function stubTopicFindings(stubFindings: StubFinding[] = []): void {
	stubConnectionPool()
	const findingRows = stubFindings.map((stubFinding) => ({
		id: "finding_1",
		relevanceScore: 0.7,
		createdAt: new Date("2026-12-24T08:00:00Z"),
		isExempt: false,
		url: KETTLE_PAGE_URL,
		resourceId: "resource_1",
		reviewedContextHash: null,
		reviewedContentHash: null,
		personalSourceScoreBonus: 0 as const,
		title: "kettle 2.0.0",
		packageKey: "kettle",
		packageVersion: "2.0.0",
		...stubFinding,
	}))
	spyOn(maxTopicFindings, "loadTopicFindings").mockResolvedValue({ maxTopicFindings: 20, findingRows })
}

function toPackageKeys({ resources }: IngestResult): (string | undefined)[] {
	return resources.map(({ packageRelease }) => packageRelease?.packageKey).toSorted()
}

test("a Scan sends requests only to public lists, and only GitHub gets its token", async () => {
	stubTopicFindings()
	const makerPageUrl = "https://kettle.example/blog/version-2"
	const [npmMajorRelease, ...otherMajorReleases] = MAJOR_RELEASES as [StubMajorRelease, ...StubMajorRelease[]]
	const registryStub = stubMajorReleases(
		[{ ...npmMajorRelease, releaseNotesText: `Read ${makerPageUrl}` }, ...otherMajorReleases],
		{
			publicPagesByUrl: {
				[makerPageUrl]: () =>
					new Response(toStubReleaseNotes("@acme/kettle"), { headers: { "Content-Type": "text/plain" } }),
			},
		},
	)
	const ingestResult = await packageRegistriesIngester(releasesTopicSource)
	expect(toPackageKeys(ingestResult)).toEqual([
		"@acme/kettle",
		"cargo:rs-kettle",
		"composer:acme/php-kettle",
		"go:example.com/kettle/v2",
		"maven:com.acme:jvm-kettle",
		"nuget:acme.kettle",
		"pypi:py-kettle",
		"rubygems:rb-kettle",
		"swift:github.com/apple/swift-argument-parser",
	])
	expect(ingestResult.fallbackMode).toBeUndefined()

	// the registries, GitHub and the page that a maker links are the only hosts
	const parsedRequestUrls = registryStub.requestedUrls.map((requestedUrl) => new URL(requestedUrl))
	const publicHosts = [...Object.values(REGISTRY_HOSTS).flat(), "codeload.github.com", "kettle.example"]
	expect([...new Set(parsedRequestUrls.map(({ host }) => host))].toSorted()).toEqual(
		[...new Set(publicHosts)].toSorted(),
	)

	// each request about a package names a package from a public list
	const publicListPaths = ["/graphql", "/carlnotes/skills/tar.gz/HEAD"]
	const packageRequestUrls = parsedRequestUrls.filter(({ pathname }) => !publicListPaths.includes(pathname))
	expect(packageRequestUrls.filter(({ href }) => !/kettle|swift-argument-parser/i.test(href))).toEqual([])
	const queriedRepositoryNames = registryStub.sentGraphqlQueries.flatMap(({ variables }) =>
		variables.name ? [String(variables.name)] : [],
	)
	expect(
		queriedRepositoryNames.filter((repositoryName) => !/kettle|swift-argument-parser/i.test(repositoryName)),
	).toEqual([])

	// only the requests to GitHub have a token
	for (const [requestIndex, requestHeader] of registryStub.requestHeaders.entries()) {
		const isTokenExpected = parsedRequestUrls[requestIndex]?.origin === "https://api.github.com"
		expect(
			[...requestHeader.keys()].filter((headerName) => /authorization|cookie|key|token/i.test(headerName)),
		).toEqual(isTokenExpected ? ["authorization"] : [])
	}
})

// two npm packages that many repositories name
const NPM_MAJOR_RELEASES: StubMajorRelease[] = [
	{ packageRegistry: "npm", packageName: "kettle", repositoryCount: 200 },
	{ packageRegistry: "npm", packageName: "teapot", repositoryCount: 190 },
]

test("a page has the maker's notes, its package and its score, and the next Scan finds the same pages", async () => {
	stubTopicFindings()
	stubMajorReleases(NPM_MAJOR_RELEASES)
	const firstIngestResult = await packageRegistriesIngester(releasesTopicSource)
	expect(firstIngestResult.costDollars).toBe(0)
	expect(firstIngestResult.resources[0]).toEqual({
		url: KETTLE_PAGE_URL,
		title: "kettle 2.0.0",
		kind: "read",
		snippet: toStubReleaseNotes("kettle"),
		fetchedBody: { markdown: `# kettle 2.0.0\n\n${toStubReleaseNotes("kettle")}`, etag: null, lastModified: null },
		packageRelease: { packageKey: "kettle", packageVersion: "2.0.0", relevanceScore: expect.any(Number) },
	})

	// the pages are the Topic's Findings now
	const listedFindings = firstIngestResult.resources.map(({ url, title, packageRelease }) => ({
		url,
		title,
		...packageRelease,
	}))
	stubTopicFindings(listedFindings)
	stubMajorReleases(NPM_MAJOR_RELEASES)
	const secondIngestResult = await packageRegistriesIngester(releasesTopicSource)
	expect(secondIngestResult.resources.map(({ url }) => url)).toEqual(firstIngestResult.resources.map(({ url }) => url))
})

test("a registry that is down keeps its pages, and the Scan's record names the registry", async () => {
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(console, "warn").mockImplementation(() => {})
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	stubTopicFindings([
		{ url: "https://github.com/acme/ladle/releases/tag/v2.0.0", title: "ladle 2.0.0", packageKey: "pypi:ladle" },
	])
	const pypiMajorReleases: StubMajorRelease[] = ["ladle", "spoon", "tray"].map((packageName, i) => ({
		packageRegistry: "pypi",
		packageName,
		repositoryCount: 90 - i,
	}))
	stubMajorReleases([...NPM_MAJOR_RELEASES, ...pypiMajorReleases], {
		toFailureResponse: (url) => (url.startsWith("https://pypi.org/") ? new Response(null, { status: 503 }) : undefined),
	})
	const { resources, fallbackMode } = await packageRegistriesIngester(releasesTopicSource)
	expect(fallbackMode).toBe("the last list for PyPI")
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)

	// the kept page has no notes, so its stored notes stay
	expect(resources.find(({ packageRelease }) => packageRelease?.packageKey === "pypi:ladle")).toEqual({
		url: "https://github.com/acme/ladle/releases/tag/v2.0.0",
		title: "ladle 2.0.0",
		kind: "read",
		packageRelease: { packageKey: "pypi:ladle", packageVersion: "2.0.0", relevanceScore: 0.7, isFromLastScan: true },
	})
	expect(resources).toHaveLength(3)
})

test.each([
	["the sizes of the registries", { registrySizes: null }],
	["the folders of the Skills", { skillFolderNames: null }],
])("without %s the whole list stays as it is", async (_, stubOptions) => {
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(monitoring, "reportError").mockImplementation(() => {})

	// a bookmarked Finding takes no place on the list
	stubTopicFindings([
		{},
		{ url: "https://github.com/acme/teapot/releases/tag/v2.0.0", packageKey: "teapot", isExempt: true },
	])
	stubMajorReleases(NPM_MAJOR_RELEASES, stubOptions)
	const { resources, fallbackMode } = await packageRegistriesIngester(releasesTopicSource)
	expect(resources.map(({ url }) => url)).toEqual([KETTLE_PAGE_URL])
	expect(resources[0]?.packageRelease?.isFromLastScan).toBe(true)
	expect(fallbackMode).toBe("the last list, because the new list could not be read")

	// a Topic without a list has no pages to keep, so its Source fails
	stubTopicFindings()
	await expect(packageRegistriesIngester(releasesTopicSource)).rejects.toThrow()
})

test("a stopped Scan returns no list", async () => {
	stubTopicFindings([{}])
	stubMajorReleases(NPM_MAJOR_RELEASES)
	const stopController = new AbortController()
	stopController.abort(new Error("The Scan was stopped"))
	await expect(
		packageRegistriesIngester(releasesTopicSource, { stopSignal: stopController.signal } as Parameters<
			typeof packageRegistriesIngester
		>[1]),
	).rejects.toThrow("The Scan was stopped")
})
