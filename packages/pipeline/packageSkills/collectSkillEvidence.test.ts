// collects the guide sections of a Skill job over a stubbed registry, GitHub and documentation page
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { collectSkillEvidence, type SkillEvidenceRequest } from "./collectSkillEvidence"
import * as skillGuideDiscovery from "./skillGuideDiscovery"
import * as skillGuideSources from "./skillGuideSources"
import * as skillPackageReleases from "./skillPackageReleases"

// the package's one guide, and the request of its guide job
const GUIDE_URL = "https://github.com/honojs/hono/blob/main/docs/MIGRATION.md"
const GUIDE_EVIDENCE_REQUEST = {
	kind: "guide",
	packageName: "hono",
	topicSourceUrls: [] as string[],
	isGitHubRequired: true,
} satisfies SkillEvidenceRequest

// a documentation page among the Topic's Sources, and the request of the guide job of a Topic that has it
const PAGE_URL = "https://hono.dev/docs/migration"
const PAGE_EVIDENCE_REQUEST = { ...GUIDE_EVIDENCE_REQUEST, topicSourceUrls: [PAGE_URL] }

// the discovery reads nothing without a GitHub token
const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
beforeEach(() => {
	Bun.env.GITHUB_PUBLIC_TOKEN = "test-token"
})
afterEach(() => {
	restoreEnvSettings()
	mock.restore()
})

// stub the registry's record, the discovered guide and its one section, and return the spies on the last two
function stubPackageGuide(sectionText = "## v4.0.0\nThe first API was removed.") {
	spyOn(skillPackageReleases, "readSkillPackage").mockResolvedValue({
		name: "hono",
		"dist-tags": { latest: "4.0.0" },
		versions: { "4.0.0": { version: "4.0.0" } },
	})
	spyOn(skillPackageReleases, "downloadedPackageVersions").mockResolvedValue([])
	const discoverSkillGuidesSpy = spyOn(skillGuideDiscovery, "discoverSkillGuides").mockResolvedValue([GUIDE_URL])
	const readSkillEvidenceSpy = spyOn(skillGuideSources, "readSkillEvidence").mockImplementation(
		async (_packageMetadata, url) => [{ name: "hono", url, text: sectionText, version: "4.0.0", versions: ["4.0.0"] }],
	)
	return { discoverSkillGuidesSpy, readSkillEvidenceSpy }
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
			gaps: [],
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

test("a guide with no sections and a guide whose read fails are both gaps", async () => {
	const { readSkillEvidenceSpy } = stubPackageGuide()
	readSkillEvidenceSpy.mockResolvedValueOnce([])
	expect(await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).toEqual({ guideSections: [], gaps: ["Missing guide 1"] })
	readSkillEvidenceSpy.mockRejectedValueOnce(new Error("connection reset"))
	expect(await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)).toEqual({ guideSections: [], gaps: ["Missing guide 1"] })
})

test("a Scan's page that is no guide is no gap, and one whose read fails is", async () => {
	// the Scan kept two pages. the first one is no guide of the package
	const { discoverSkillGuidesSpy, readSkillEvidenceSpy } = stubPackageGuide()
	const scanEvidenceRequest: SkillEvidenceRequest = {
		kind: "scan",
		packageName: "hono",
		scanFindingUrls: ["https://example.com/news", GUIDE_URL],
	}
	readSkillEvidenceSpy.mockResolvedValueOnce([])
	const { guideSections, gaps } = await collectSkillEvidence(scanEvidenceRequest)
	expect(guideSections.map(({ url }) => url)).toEqual([GUIDE_URL])
	expect(gaps).toEqual([])
	expect(discoverSkillGuidesSpy).not.toHaveBeenCalled()

	// the connection to the first page is lost
	readSkillEvidenceSpy.mockRejectedValueOnce(new Error("connection reset"))
	expect((await collectSkillEvidence(scanEvidenceRequest)).gaps).toEqual(["Missing guide 1"])
})

test("a section keeps no character that Postgres refuses", async () => {
	stubPackageGuide("## v4.0.0\nnull \u0000 and half an emoji \ud83d")
	const { guideSections } = await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ text }) => text)).toEqual(["## v4.0.0\nnull  and half an emoji \ufffd"])
})

// stub a discovery that finds the Topic's page in place of the package's changelog. both have the given sections. returns
// the spies on the discovery and on the read of a guide
function stubPageBeforeChangelog(pageTexts: string[], changelogTexts = ["## v4.0.0\nThe first API was removed."]) {
	const { discoverSkillGuidesSpy, readSkillEvidenceSpy } = stubPackageGuide()
	discoverSkillGuidesSpy.mockImplementation(async (_packageMetadata, _versions, _signal, topicSourceUrls = []) =>
		topicSourceUrls.length ? topicSourceUrls : [GUIDE_URL],
	)

	// give each section the package's versions
	readSkillEvidenceSpy.mockImplementation(async (_packageMetadata, url) =>
		(url === PAGE_URL ? pageTexts : changelogTexts).map((text) => ({
			name: "hono",
			url,
			text,
			version: "4.0.0",
			versions: ["3.0.0", "4.0.0"],
		})),
	)
	return { discoverSkillGuidesSpy, readSkillEvidenceSpy }
}

test("the package's changelog is read too if the page among the Topic's Sources names no releases", async () => {
	// one section of the page names a release by chance, and the others name none
	const pageTexts = ["## Before you start\nRead the v4 docs first.", "## Removed APIs", "## Changed defaults"]
	const { discoverSkillGuidesSpy } = stubPageBeforeChangelog(pageTexts)
	const { guideSections, gaps } = await collectSkillEvidence(PAGE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ url }) => url)).toEqual([PAGE_URL, GUIDE_URL])
	expect(gaps).toEqual([])
	expect(discoverSkillGuidesSpy.mock.calls.map(([, , , topicSourceUrls]) => topicSourceUrls)).toEqual([[PAGE_URL], []])
})

test("a page that could not be read is a gap beside the changelog's sections", async () => {
	stubPageBeforeChangelog([]).readSkillEvidenceSpy.mockRejectedValueOnce(new Error("connection reset"))
	const { guideSections, gaps } = await collectSkillEvidence(PAGE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ url }) => url)).toEqual([GUIDE_URL])
	expect(gaps).toEqual(["Missing guide 1"])
})

test("a changelog that has no sections is a gap too", async () => {
	stubPageBeforeChangelog(["## Removed APIs"], [])
	expect(await collectSkillEvidence(PAGE_EVIDENCE_REQUEST)).toEqual({ guideSections: [], gaps: ["Missing guide 1"] })
})

test("a page that names its releases is read without the changelog, and only its sections with a release", async () => {
	const pageTexts = ["Hono\nSkip to content", "## v4.0.0\nThe second API was removed.", "## v3.0.0\nThe third one."]
	const { discoverSkillGuidesSpy } = stubPageBeforeChangelog(pageTexts)
	const { guideSections } = await collectSkillEvidence(PAGE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ text }) => text)).toEqual(pageTexts.slice(1))
	expect(discoverSkillGuidesSpy).toHaveBeenCalledTimes(1)
})

test("a changelog among the Topic's Sources is read once, whatever the other pages name", async () => {
	const { discoverSkillGuidesSpy } = stubPageBeforeChangelog(["## Removed APIs"])
	const topicSourceUrls = [GUIDE_URL, PAGE_URL]
	const { guideSections } = await collectSkillEvidence({ ...PAGE_EVIDENCE_REQUEST, topicSourceUrls })
	expect(guideSections.map(({ url }) => url)).toEqual([GUIDE_URL])
	expect(discoverSkillGuidesSpy).toHaveBeenCalledTimes(1)
})
