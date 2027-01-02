// collects the guide sections of a Skill job over a stubbed registry, GitHub and documentation page
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as githubRepositoryReader from "../inspections/githubRepositoryReader"
import { collectSkillEvidence, type SkillEvidenceRequest, type SkillJobEvidence } from "./collectSkillEvidence"
import { createStubRepositoryReader, toNpmVersions } from "./guideRepositoryTestFixtures"
import * as guidePages from "./readGuidePage"
import * as skillGuideDiscovery from "./skillGuideDiscovery"
import type { SkillPackageMetadata, SkillReleaseNote } from "./skillPackageReleases"
import * as skillPackageReleases from "./skillPackageReleases"

// the package's one guide, and the request of its guide job
const GUIDE_URL = "https://github.com/honojs/hono/blob/main/docs/MIGRATION.md"
const GUIDE_EVIDENCE_REQUEST = {
	kind: "guide",
	packageName: "hono",
	topicSourceUrls: [] as string[],
	isGitHubRequired: true,
} satisfies SkillEvidenceRequest

// the discovery reads nothing without a GitHub token
const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
beforeEach(() => {
	Bun.env.GITHUB_PUBLIC_TOKEN = "test-token"
})
afterEach(() => {
	restoreEnvSettings()
	mock.restore()
})

// create a guide page with a section for each text. the page explains the given releases
function toGuidePage({
	url,
	sectionTexts,
	explainedVersions = [],
}: {
	url: string
	sectionTexts: string[]
	explainedVersions?: string[]
}): guidePages.GuidePage {
	const guideSections = sectionTexts.map((sectionText) => {
		const sectionVersion = /^## v(\S+)/.exec(sectionText)?.[1] ?? "4.1.0"
		return { name: "hono", url, text: sectionText, version: sectionVersion, versions: ["3.0.0", "4.0.0", "4.1.0"] }
	})
	return { guideSections, explainedVersions }
}

// stub the registry's record, the discovered guide and its one section. returns the record, and the spies on the
// discovery and on the read of the page
function stubPackageGuide(sectionText = "## v4.0.0\nThe first API was removed.") {
	const packageMetadata: skillPackageReleases.SkillPackageMetadata = {
		name: "hono",
		repository: "https://github.com/honojs/hono",
		"dist-tags": { latest: "4.1.0" },
		versions: toNpmVersions("hono", ["3.0.0", "4.0.0", "4.1.0"]),
	}
	spyOn(skillPackageReleases, "readSkillPackage").mockResolvedValue(packageMetadata)
	spyOn(skillPackageReleases, "downloadedPackageVersions").mockResolvedValue([])
	const discoverSkillGuidesSpy = spyOn(skillGuideDiscovery, "discoverSkillGuides").mockResolvedValue([GUIDE_URL])
	const readGuidePageSpy = spyOn(guidePages, "readGuidePage").mockImplementation(async ({ url }) =>
		toGuidePage({ url, sectionTexts: [sectionText] }),
	)
	return { discoverSkillGuidesSpy, readGuidePageSpy, packageMetadata }
}

// stub a discovery that asks GitHub for the package's repository and takes a refused request for a missing guide, as the
// real one does. returns the spy on the requests
function stubRefusedGuideDiscovery(githubStatus: number, responseHeaders: Record<string, string> = {}) {
	const { discoverSkillGuidesSpy } = stubPackageGuide()
	discoverSkillGuidesSpy.mockImplementation(async (_packageMetadata, _versions, _signal, _sourceUrls, reader) => {
		await reader?.readRepository("https://github.com/honojs/hono").catch(() => undefined)
		return []
	})
	return spyOn(publicFetch, "fetchPublicUrl").mockImplementation(
		async () => new Response("", { status: githubStatus, headers: responseHeaders }),
	)
}

// GitHub's two responses to a request over its rate limit. the second one names no time to wait
const GITHUB_RATE_LIMIT_RESPONSES: [githubStatus: number, responseHeaders: Record<string, string>][] = [
	[429, { "Retry-After": "3600" }],
	[403, {}],
]

test.each(GITHUB_RATE_LIMIT_RESPONSES)(
	"a guide that GitHub refuses with %d fails the collection, unless the job can go on without GitHub",
	async (githubStatus, responseHeaders) => {
		const fetchPublicUrlSpy = stubRefusedGuideDiscovery(githubStatus, responseHeaders)
		await expect(collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).rejects.toThrow("could not be read from GitHub")
		expect(fetchPublicUrlSpy).toHaveBeenCalledTimes(1)
		expect(await collectSkillEvidence({ ...GUIDE_EVIDENCE_REQUEST, isGitHubRequired: false })).toEqual({
			guideSections: [],
			evidenceGaps: [],
		})
	},
)

test("an expired or missing GitHub token fails the collection", async () => {
	// GitHub refuses each request of an expired token
	const fetchPublicUrlSpy = stubRefusedGuideDiscovery(401)
	await expect(collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).rejects.toThrow("could not be read from GitHub")
	expect(fetchPublicUrlSpy).toHaveBeenCalledTimes(1)

	// without a token no request is sent
	delete Bun.env.GITHUB_PUBLIC_TOKEN
	await expect(collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).rejects.toThrow("could not be read from GitHub")
	expect(fetchPublicUrlSpy).toHaveBeenCalledTimes(1)
})

test("a guide whose read fails is a gap, and a guide without a change is no gap", async () => {
	const { readGuidePageSpy } = stubPackageGuide()
	readGuidePageSpy.mockResolvedValueOnce(toGuidePage({ url: GUIDE_URL, sectionTexts: [] }))
	expect(await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).toEqual({ guideSections: [], evidenceGaps: [] })
	readGuidePageSpy.mockRejectedValueOnce(new Error("connection reset"))
	expect(await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).toEqual({
		guideSections: [],
		evidenceGaps: ["Missing guide 1"],
	})
})

test("a Scan's page that is no guide is no gap, and one whose read fails is", async () => {
	// the Scan kept two pages. the first one is no guide of the package
	const { discoverSkillGuidesSpy, readGuidePageSpy } = stubPackageGuide()
	const scanEvidenceRequest: SkillEvidenceRequest = {
		kind: "scan",
		packageName: "hono",
		scanFindingUrls: ["https://example.com/news", GUIDE_URL],
	}
	readGuidePageSpy.mockResolvedValueOnce(toGuidePage({ url: "https://example.com/news", sectionTexts: [] }))
	const { guideSections, evidenceGaps } = await collectSkillEvidence(scanEvidenceRequest)
	expect(guideSections.map(({ url }) => url)).toEqual([GUIDE_URL])
	expect(evidenceGaps).toEqual([])
	expect(discoverSkillGuidesSpy).not.toHaveBeenCalled()

	// the connection to the first page is lost
	readGuidePageSpy.mockRejectedValueOnce(new Error("connection reset"))
	expect((await collectSkillEvidence(scanEvidenceRequest)).evidenceGaps).toEqual(["Missing guide 1"])
})

test("a section keeps no character that Postgres refuses", async () => {
	stubPackageGuide("## v4.0.0\nnull \u0000 and half an emoji \ud83d")
	const { guideSections } = await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ text }) => text)).toEqual(["## v4.0.0\nnull  and half an emoji \ufffd"])
})

// stub the pages that the discovery finds, in their order
function stubGuidePages(foundGuidePages: guidePages.GuidePage[]): SkillPackageMetadata {
	const { discoverSkillGuidesSpy, readGuidePageSpy, packageMetadata } = stubPackageGuide()
	const guidePageByUrl = new Map(
		foundGuidePages.map((foundGuidePage) => [foundGuidePage.guideSections[0]?.url ?? GUIDE_URL, foundGuidePage]),
	)
	discoverSkillGuidesSpy.mockResolvedValue([...guidePageByUrl.keys()])
	readGuidePageSpy.mockImplementation(
		async ({ url }) => guidePageByUrl.get(url) ?? toGuidePage({ url, sectionTexts: [] }),
	)
	return packageMetadata
}

// collect the guide of the package and return the address and the text of each section
async function collectSectionUrlsAndTexts(): Promise<string[][]> {
	const { guideSections, evidenceGaps } = await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)
	expect(evidenceGaps).toEqual([])
	return guideSections.map(({ url, text }) => [url, text])
}

const UPGRADE_PAGE_URL = "https://hono.dev/docs/migration"
const CHANGELOG_URL = "https://github.com/honojs/hono/blob/main/CHANGELOG.md"

test("a changelog adds only the releases that no earlier page explains", async () => {
	stubGuidePages([
		toGuidePage({
			url: UPGRADE_PAGE_URL,
			sectionTexts: ["## v4.0.0\nThe old router is removed."],
			explainedVersions: ["4.0.0"],
		}),
		toGuidePage({
			url: CHANGELOG_URL,
			sectionTexts: ["## v4.1.0\n- Removed `lid`.", "## v4.0.0\n- Removed `router`."],
			explainedVersions: ["4.1.0", "4.0.0"],
		}),
	])
	expect(await collectSectionUrlsAndTexts()).toEqual([
		[UPGRADE_PAGE_URL, "## v4.0.0\nThe old router is removed."],
		[CHANGELOG_URL, "## v4.1.0\n- Removed `lid`."],
	])
})

test("every page about an upgrade is read, even if an earlier page explains the same release", async () => {
	stubGuidePages([
		toGuidePage({
			url: UPGRADE_PAGE_URL,
			sectionTexts: ["## v4.0.0\nThe old router is removed."],
			explainedVersions: ["4.0.0"],
		}),
		toGuidePage({
			url: GUIDE_URL,
			sectionTexts: ["## v4.0.0\nThe old helper is removed."],
			explainedVersions: ["4.0.0"],
		}),
	])
	expect(await collectSectionUrlsAndTexts()).toEqual([
		[UPGRADE_PAGE_URL, "## v4.0.0\nThe old router is removed."],
		[GUIDE_URL, "## v4.0.0\nThe old helper is removed."],
	])
})

test("a section has the peers that its release declares", async () => {
	const { readGuidePageSpy, packageMetadata } = stubPackageGuide()
	packageMetadata.versions["4.0.0"]!.peerDependencies = { postgres: "^3.4.0" }
	packageMetadata.versions["4.1.0"]!.peerDependencies = { postgres: "^3.4.0", pg: "^8.0.0" }
	readGuidePageSpy.mockImplementation(async ({ url }) =>
		toGuidePage({ url, sectionTexts: ["## v4.1.0\nRemoved c.", "## v4.0.0\nRemoved b.", "## v3.0.0\nRemoved a."] }),
	)

	// the section of a release without peers has no list of peers
	const { guideSections } = await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)
	const peerPackagesByVersion = Object.fromEntries(
		guideSections.map(({ version, peerPackages }) => [version, peerPackages]),
	)
	expect(peerPackagesByVersion).toEqual({ "4.1.0": ["postgres", "pg"], "4.0.0": ["postgres"], "3.0.0": undefined })
})

test("a section that names no release is left out", async () => {
	const sectionTexts = ["Hono\nSkip to content", "## Removed APIs\n- `lid`", "## v4.0.0\nThe old router is removed."]
	stubGuidePages([toGuidePage({ url: UPGRADE_PAGE_URL, sectionTexts })])
	expect(await collectSectionUrlsAndTexts()).toEqual([[UPGRADE_PAGE_URL, sectionTexts[2]!]])
})

test("the sections with a breaking change are read first and the fixes last", async () => {
	const fixSectionText = "## v4.1.0\n### Fixes\n- Fixed `lid`."
	const changeSectionText = "## v4.1.0\n- `lid` now closes."
	const breakingSectionText = "## v4.0.0\n- `router` takes no name."
	stubGuidePages([
		toGuidePage({
			url: CHANGELOG_URL,
			sectionTexts: [fixSectionText, changeSectionText, breakingSectionText],
			explainedVersions: ["4.1.0", "4.0.0"],
		}),
	])
	expect((await collectSectionUrlsAndTexts()).map(([, sectionText]) => sectionText)).toEqual([
		breakingSectionText,
		changeSectionText,
		fixSectionText,
	])
})

// the address of a release page of the package
const toReleasePageUrl = (releaseVersion: string): string =>
	`https://github.com/honojs/hono/releases/tag/v${releaseVersion}`

test("the release pages add only the releases that no guide explains", async () => {
	const packageMetadata = stubGuidePages([
		toGuidePage({
			url: GUIDE_URL,
			sectionTexts: ["## v4.0.0\nThe old router is removed."],
			explainedVersions: ["4.0.0"],
		}),
	])
	packageMetadata.releaseNotes = [
		{ version: "4.1.0", text: "- Removed `lid`.", url: toReleasePageUrl("4.1.0") },
		{ version: "4.0.0", text: "- Removed `router`.", url: toReleasePageUrl("4.0.0") },
		{ version: "3.0.0", text: "- Removed `cup`.", url: toReleasePageUrl("3.0.0") },
	]
	expect(await collectSectionUrlsAndTexts()).toEqual([
		[GUIDE_URL, "## v4.0.0\nThe old router is removed."],
		[toReleasePageUrl("4.1.0"), "## v4.1.0\n- Removed `lid`."],
	])
})

test("an announcement that every release links is read once, and a job reads at most twelve announcements", async () => {
	const packageMetadata = stubGuidePages([])
	const readGuidePageSpy = spyOn(guidePages, "readGuidePage").mockImplementation(async ({ url }) =>
		toGuidePage({ url, sectionTexts: [], explainedVersions: [] }),
	)

	// the page of each release has only the address of its announcement
	const toLinkOnlyReleaseNote = ({
		version,
		linkedUrl: linkedUrlText,
	}: {
		version: string
		linkedUrl: string
	}): SkillReleaseNote => ({
		version,
		text: `Read ${linkedUrlText}`,
		url: toReleasePageUrl(version),
	})
	const sharedAnnouncementUrl = "https://hono.news/hono-4-is-here"
	packageMetadata.releaseNotes = ["4.1.0", "4.0.0"].map((version) =>
		toLinkOnlyReleaseNote({ version, linkedUrl: sharedAnnouncementUrl }),
	)
	await collectSectionUrlsAndTexts()
	expect(readGuidePageSpy.mock.calls.map(([{ url }]) => url)).toEqual([sharedAnnouncementUrl])

	// each of five releases links four announcements, and the job reads three of each release
	readGuidePageSpy.mockClear()
	const packageVersions = ["4.0.4", "4.0.3", "4.0.2", "4.0.1", "4.0.0"]
	packageMetadata.versions = toNpmVersions("hono", packageVersions)
	packageMetadata["dist-tags"] = { latest: "4.0.4" }
	packageMetadata.releaseNotes = packageVersions.map((version) =>
		toLinkOnlyReleaseNote({
			version,
			linkedUrl: [1, 2, 3, 4].map((partNumber) => `https://hono.news/hono-4/${version}/part-${partNumber}`).join(" "),
		}),
	)

	// the first release of the major version comes first. twelve announcements leave no place for 4.0.1
	await collectSectionUrlsAndTexts()
	expect(readGuidePageSpy.mock.calls.map(([{ url }]) => url)).toEqual(
		["4.0.0", "4.0.4", "4.0.3", "4.0.2"].flatMap((releaseVersion) =>
			[1, 2, 3].map((partNumber) => `https://hono.news/hono-4/${releaseVersion}/part-${partNumber}`),
		),
	)
})

test("an announcement is read only if the page of its release names no change", async () => {
	const announcementUrl = "https://hono.news/hono-4-is-here"
	const packageMetadata = stubGuidePages([])
	const readGuidePageSpy = spyOn(guidePages, "readGuidePage").mockImplementation(async ({ url }) =>
		toGuidePage({ url, sectionTexts: ["## v4.0.0\nThe old router is removed."], explainedVersions: ["4.0.0"] }),
	)
	packageMetadata.releaseNotes = [{ version: "4.0.0", text: `Read ${announcementUrl}`, url: toReleasePageUrl("4.0.0") }]
	expect(await collectSectionUrlsAndTexts()).toEqual([[announcementUrl, "## v4.0.0\nThe old router is removed."]])

	// an announcement whose read fails is a gap
	readGuidePageSpy.mockRejectedValueOnce(new Error("connection reset"))
	expect(await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).toEqual({
		guideSections: [],
		evidenceGaps: ["Missing guide 1"],
	})

	// the release page tells of a change itself
	readGuidePageSpy.mockClear()
	packageMetadata.releaseNotes = [
		{ version: "4.0.0", text: `- Removed \`router\`. Read ${announcementUrl}`, url: toReleasePageUrl("4.0.0") },
	]
	expect(await collectSectionUrlsAndTexts()).toEqual([
		[toReleasePageUrl("4.0.0"), `## v4.0.0\n- Removed \`router\`. Read ${announcementUrl}`],
	])
	expect(readGuidePageSpy).not.toHaveBeenCalled()
})

test("at most 24 release pages with a change are read", async () => {
	const packageMetadata = stubGuidePages([])
	const packageVersions = Array.from({ length: 60 }, (_, index) => `4.${index + 1}.0`)
	packageMetadata.versions = toNpmVersions("hono", packageVersions)
	packageMetadata["dist-tags"].latest = "4.60.0"

	// every second release tells of a change
	packageMetadata.releaseNotes = packageVersions.map((version, index) => ({
		version,
		text: index % 2 ? "- `lid` now closes." : "- Added a color.",
		url: toReleasePageUrl(version),
	}))
	const sectionUrls = (await collectSectionUrlsAndTexts()).map(([url]) => url)
	expect(sectionUrls).toHaveLength(24)
	expect(sectionUrls[0]).toBe(toReleasePageUrl("4.60.0"))
	expect(sectionUrls.at(-1)).toBe(toReleasePageUrl("4.14.0"))
})

// a Scan's job for a package that npm places in a folder of its repository
const SCAN_RELEASE_PAGE_URL = "https://github.com/acme/kettle/releases/tag/lid@2.0.0"
function collectScanEvidence(scanFindingUrl: string): Promise<SkillJobEvidence> {
	spyOn(skillPackageReleases, "readSkillPackage").mockResolvedValue({
		name: "lid",
		repository: { url: "git+https://github.com/acme/kettle.git", directory: "packages/lid" },
		"dist-tags": { latest: "2.0.0" },
		versions: { "2.0.0": { name: "lid", version: "2.0.0", dist: { integrity: "sha512-test" } } },
	})
	return collectSkillEvidence({ kind: "scan", packageName: "lid", scanFindingUrls: [scanFindingUrl] })
}

test("a Scan's job reads the release page of a package in a folder", async () => {
	const repositoryReader = createStubRepositoryReader({
		githubOwner: "acme",
		githubName: "kettle",
		repositoryReleases: [{ tagName: "lid@2.0.0", body: "- Removed `oldLid`." }],
	})
	const createGitHubRepositoryReaderSpy = spyOn(githubRepositoryReader, "createGitHubRepositoryReader")
	createGitHubRepositoryReaderSpy.mockReturnValue(repositoryReader)

	// the Finding's address can spell the tag as GitHub's feed does
	for (const scanFindingUrl of [SCAN_RELEASE_PAGE_URL, SCAN_RELEASE_PAGE_URL.replace("@", "%40")]) {
		const { guideSections, evidenceGaps } = await collectScanEvidence(scanFindingUrl)
		expect(guideSections.map(({ url, text }) => [url, text])).toEqual([
			[SCAN_RELEASE_PAGE_URL, "## v2.0.0\n- Removed `oldLid`."],
		])
		expect(evidenceGaps).toEqual([])
	}

	// a Scan without a release page of the repository asks GitHub for nothing
	createGitHubRepositoryReaderSpy.mockClear()
	expect(await collectScanEvidence("https://example.com/news")).toEqual({ guideSections: [], evidenceGaps: [] })
	expect(createGitHubRepositoryReaderSpy).not.toHaveBeenCalled()
})

test("a Scan's release page that GitHub does not send is a gap", async () => {
	spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async () => new Response("", { status: 403 }))
	expect(await collectScanEvidence(SCAN_RELEASE_PAGE_URL)).toEqual({
		guideSections: [],
		evidenceGaps: ["GitHub releases unavailable"],
	})
})
