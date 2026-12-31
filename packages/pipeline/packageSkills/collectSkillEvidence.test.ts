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
const GUIDE_EVIDENCE_REQUEST: SkillEvidenceRequest = {
	kind: "guide",
	packageName: "hono",
	topicSourceUrls: [],
	isGitHubRequired: true,
}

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
function stubPackageGuide(sectionText = "The first API was removed.") {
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
	stubPackageGuide("null \u0000 and half an emoji \ud83d")
	const { guideSections } = await collectSkillEvidence(GUIDE_EVIDENCE_REQUEST)
	expect(guideSections.map(({ text }) => text)).toEqual(["null  and half an emoji \ufffd"])
})
