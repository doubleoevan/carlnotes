import { afterEach, expect, type Mock, mock, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { toNpmVersions } from "./guideRepositoryTestFixtures"
import { readGuidePage } from "./readGuidePage"
import type { SkillPackageMetadata } from "./skillPackageReleases"

afterEach(() => {
	mock.restore()
})

// a package with a documentation site
const GUIDE_URL = "https://kit.dev/docs/migration-2"
const KIT_PACKAGE_METADATA: SkillPackageMetadata = {
	name: "kit",
	homepage: "https://kit.dev/docs",
	repository: "https://github.com/demo/kit",
	"dist-tags": { latest: "2.1.0" },
	versions: toNpmVersions("kit", ["1.0.0", "2.0.0", "2.1.0"]),
}

type StubbedGuidePage = {
	fetchPublicUrlSpy: Mock<typeof publicFetch.fetchPublicUrl>
	guidePage: ReturnType<typeof readGuidePage>
}

// read a page of the package with the given response
function readStubbedGuidePage(
	pageResponse: Response,
	{
		url = GUIDE_URL,
		packageMetadata = KIT_PACKAGE_METADATA,
	}: { url?: string; packageMetadata?: typeof KIT_PACKAGE_METADATA } = {},
): StubbedGuidePage {
	const fetchPublicUrlSpy = spyOn(publicFetch, "fetchPublicUrl").mockResolvedValue(pageResponse)
	const guidePagePromise = readGuidePage({ packageMetadata, url, signal: new AbortController().signal })
	return { fetchPublicUrlSpy, guidePage: guidePagePromise }
}

test("a page is read as text without its menus", async () => {
	const pageHtml = [
		"<nav>Removed menu</nav>",
		"<main><h2>Kit 2</h2><h3>Lids</h3><p>The old lid is <b>gone</b>.</p><pre><code>lid()\nnewLid()</code></pre></main>",
	].join("")
	const { guidePage } = readStubbedGuidePage(
		new Response(pageHtml, { headers: { "content-type": "text/html; charset=utf-8" } }),
	)
	const { guideSections, explainedVersions } = await guidePage
	expect(explainedVersions).toEqual(["2.0.0"])

	// the section has the text of the page and no text of the menu
	expect(guideSections).toHaveLength(1)
	expect(guideSections[0]).toMatchObject({ name: "kit", registry: "npm", url: GUIDE_URL, version: "2.0.0" })
	expect(guideSections[0]!.text).toStartWith("## v2.0.0\n## Kit 2\n### Lids\nThe old lid is gone.")
	expect(guideSections[0]!.text).toContain("newLid()")
	expect(guideSections[0]!.text).not.toContain("menu")
})

test("a page that names no release keeps its headings and explains no release", async () => {
	const pageText = "## Lids\nThe old lid is gone. Use the new lid of the second kit instead."
	const { guidePage } = readStubbedGuidePage(new Response(pageText), { url: "https://kit.dev/docs/migration" })
	const { guideSections, explainedVersions } = await guidePage
	expect(guideSections.map(({ version, text }) => [version, text])).toEqual([["2.1.0", pageText]])
	expect(explainedVersions).toEqual([])
})

test.each([429, 503])("a page whose host responds with %d throws an error", async (responseStatus) => {
	await expect(readStubbedGuidePage(new Response("", { status: responseStatus })).guidePage).rejects.toThrow(
		String(responseStatus),
	)
})

test.each([301, 404])("a page with the response status %d has no sections", async (responseStatus) => {
	const { guidePage } = readStubbedGuidePage(new Response("Moved", { status: responseStatus }))
	expect(await guidePage).toEqual({ guideSections: [], explainedVersions: [] })
})

test("an address that does not belong to the package is never requested", async () => {
	const { guidePage, fetchPublicUrlSpy } = readStubbedGuidePage(new Response("## 2.0.0\nGone."), {
		url: "https://other.dev/docs/migration",
	})
	expect(await guidePage).toEqual({ guideSections: [], explainedVersions: [] })
	expect(fetchPublicUrlSpy).not.toHaveBeenCalled()
})

test("a release page is read from the registry record, and explains its release only if the page names a change", async () => {
	const releaseNotes = [
		{ version: "2.1.0", text: "## What's new\n- A new color.", url: "https://github.com/demo/kit/releases/tag/v2.1.0" },
		{ version: "2.0.0", text: "- The old lid is removed.", url: "https://github.com/demo/kit/releases/tag/v2.0.0" },
	]
	const readStubbedReleasePage = (url: string): StubbedGuidePage =>
		readStubbedGuidePage(new Response(""), { url, packageMetadata: { ...KIT_PACKAGE_METADATA, releaseNotes } })
	expect(await readStubbedReleasePage(releaseNotes[0]!.url).guidePage).toEqual({
		guideSections: [],
		explainedVersions: [],
	})
	const { guidePage, fetchPublicUrlSpy } = readStubbedReleasePage(releaseNotes[1]!.url)
	expect(await guidePage).toMatchObject({
		guideSections: [{ version: "2.0.0", text: "## v2.0.0\n- The old lid is removed." }],
		explainedVersions: ["2.0.0"],
	})
	expect(fetchPublicUrlSpy).not.toHaveBeenCalled()
})
