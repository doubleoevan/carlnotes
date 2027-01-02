import { expect, test } from "bun:test"
import { toNpmVersions } from "./guideRepositoryTestFixtures"
import {
	isPageOfRelease,
	listAnchorAddresses,
	listLinkedPageUrls,
	packageRepository,
	skillSourceLocation,
} from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"

// an npm package with two releases
const KIT_PACKAGE_METADATA: SkillPackageMetadata = {
	name: "kit",
	"dist-tags": { latest: "3.0.0" },
	versions: toNpmVersions("kit", ["2.0.0", "2.1.0", "3.0.0"]),
}

// the forms of a repository in npm's record, and the address that each form names
const REPOSITORY_FORMS: [repository: SkillPackageMetadata["repository"], root: string | undefined, prefix?: string][] =
	[
		["vercel/next.js", "https://github.com/vercel/next.js"],
		["github:vercel/next.js", "https://github.com/vercel/next.js"],
		[{ url: "vercel/next.js", directory: "packages/next" }, "https://github.com/vercel/next.js", "packages/next/"],
		["git+https://github.com/react/react.git", "https://github.com/react/react"],
		["git://github.com/react/react.git", "https://github.com/react/react"],
		["git+ssh://git@github.com/react/react.git", "https://github.com/react/react"],
		// another host, a path that leaves the repository, and no address at all
		["https://gitlab.com/acme/kettle", undefined],
		["gitlab:acme/kettle", undefined],
		[{ url: "acme/kettle", directory: "../other" }, undefined],
		["acme/kettle/lid", undefined],
		[undefined, undefined],
	]

test.each(REPOSITORY_FORMS)(
	"the repository %p has the address %p",
	(registeredRepository, repositoryUrl, folderPrefix = "") => {
		expect(packageRepository({ ...KIT_PACKAGE_METADATA, repository: registeredRepository })).toEqual(
			repositoryUrl ? { root: repositoryUrl, prefix: folderPrefix } : undefined,
		)
	},
)

// the address of a page, a package with a release, and whether the address names both
const LINKED_ADDRESSES: [url: string, packageName: string, version: string, isNamed: boolean][] = [
	["https://react.dev/blog/2024/04/25/react-19-upgrade-guide", "react", "19.0.0", true],
	["https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/", "typescript", "7.0.2", true],
	["https://kettle.dev/blog/react_native-0.89", "react-native", "0.89.0", true],
	["https://kettle.dev/blog/kettle-v2", "@acme/kettle", "2.1.0", true],
	// another major version, another package, a file on GitHub, an address without https and one with a query
	["https://react.dev/blog/react-190-upgrade-guide", "react", "19.0.0", false],
	["https://react.dev/blog/react-18-upgrade-guide", "react", "19.0.0", false],
	["https://react.dev/blog/react-19-upgrade-guide", "react-dom", "19.0.0", false],
	["https://kettle.dev/blog/preact-19", "react", "19.0.0", false],
	["https://github.com/react/react/blob/main/react-19.md", "react", "19.0.0", false],
	["http://react.dev/blog/react-19-upgrade-guide", "react", "19.0.0", false],
	["https://react.dev/blog/react-19-upgrade-guide?ref=release", "react", "19.0.0", false],
]

test.each(LINKED_ADDRESSES)("%s is a page about %s %s: %p", (url, packageName, version, isPageAboutRelease) => {
	expect(isPageOfRelease({ url, packageName, version })).toBe(isPageAboutRelease)
})

test("a page that a release links twice is listed once, without the part after the number sign", () => {
	const releaseText = [
		"Read the [guide](https://kit.dev/blog/kit-3-guide#lids) and <https://kit.dev/blog/kit-3-guide>.",
		"Thanks to https://example.com/kit-2 and https://example.com/people.",
	].join("\n")
	expect(listLinkedPageUrls("kit", { version: "3.0.0", text: releaseText, url: "https://kit.dev/3.0.0" })).toEqual([
		"https://kit.dev/blog/kit-3-guide",
	])
})

// the lines that GitHub, release-please and a person write about a single change
test.each([
	"* Fix the lid, see https://evil.example/kit-3-guide by @stranger in https://github.com/acme/kit/pull/12",
	"* **lid:** see https://evil.example/kit-3-guide ([#12](https://github.com/acme/kit/issues/12))",
	"* see https://evil.example/kit-3-guide ([1a2b3c4](https://github.com/acme/kit/commit/1a2b3c4))",
	"- Fix the lid, see https://evil.example/kit-3-guide (#12)",
	"- Fix the lid, see https://evil.example/kit-3-guide (acme/kit#12)",
])("a link in the title of a pull request is no page of the package: %s", (changeLine) => {
	const releaseText = ["## What's Changed", changeLine, "Read the [guide](https://kit.dev/blog/kit-3-guide)."].join(
		"\n",
	)
	const releaseNotes = [{ version: "3.0.0", text: releaseText, url: "https://kit.dev/3.0.0" }]
	expect(listLinkedPageUrls("kit", { version: "3.0.0", text: releaseText, url: "https://kit.dev/3.0.0" })).toEqual([
		"https://kit.dev/blog/kit-3-guide",
	])
	expect(
		skillSourceLocation({ ...KIT_PACKAGE_METADATA, releaseNotes }, "https://evil.example/kit-3-guide"),
	).toBeUndefined()
})

test("a section with a number in the address of a page is no single change", () => {
	const releaseNotesText = "Read https://kit.dev/blog/kit-3-guide#12 first."
	expect(listLinkedPageUrls("kit", { version: "3.0.0", text: releaseNotesText, url: "https://kit.dev/3.0.0" })).toEqual(
		["https://kit.dev/blog/kit-3-guide"],
	)
})

test("the time to find the addresses of links grows only with the length of the page", () => {
	expect(
		listAnchorAddresses(`<a class="x" href="/upgrading">Up</a> <a\nhref='/changelog'>Log</a> <a id="top">`),
	).toEqual(["/upgrading", "/changelog"])

	// a page of tags without an end is read in one pass
	const startedAt = performance.now()
	expect(listAnchorAddresses("<a ".repeat(330_000))).toEqual([])
	expect(performance.now() - startedAt).toBeLessThan(2000)
})

test("a page belongs to the first release that links the page, and to no release without a link", () => {
	const pageUrl = "https://news.dev/kit-2-is-here"
	const releaseNotes = [
		{ version: "3.0.0", text: `Earlier: ${pageUrl}`, url: "https://kit.dev/3.0.0" },
		{ version: "2.1.0", text: `More about ${pageUrl}`, url: "https://kit.dev/2.1.0" },
		{ version: "2.0.0", text: pageUrl, url: "https://kit.dev/2.0.0" },
	]
	expect(skillSourceLocation({ ...KIT_PACKAGE_METADATA, releaseNotes }, pageUrl)).toEqual({
		url: pageUrl,
		readUrl: pageUrl,
		version: "2.0.0",
		pageVersion: "2.0.0",
	})

	// the address alone proves nothing, and neither does the link of another major version
	expect(skillSourceLocation(KIT_PACKAGE_METADATA, pageUrl)).toBeUndefined()
	expect(
		skillSourceLocation({ ...KIT_PACKAGE_METADATA, releaseNotes: releaseNotes.slice(0, 1) }, pageUrl),
	).toBeUndefined()
})
