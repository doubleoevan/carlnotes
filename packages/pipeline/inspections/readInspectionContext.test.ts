// an Inspection's context read: the releases come from the repository reader with no Exa request, at most three pages
// are read, a link off the homepage's domain and the repository's GitHub path is never read, each page is trimmed and
// fenced, and a failed read is reported and left out. Exa is a stubbed fetch
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as monitoring from "@carlnotes/server/monitoring"
import { readInspectionContext, toContextUrls, toInspectionContextText } from "./readInspectionContext"
import type { RepositoryMetadata, RepositoryReader, RepositoryRelease } from "./repositoryReader"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"

// the repository the context is read for, at its pinned commit
const REPOSITORY = { githubRepositoryId: 42, githubOwner: "acme", githubName: "shop" }

// the repository's homepage, its README, and its releases as the reader returns them
let metadata: RepositoryMetadata
let readmeText: string
let releases: RepositoryRelease[]
let isReleasesReadFailing: boolean

// the urls Exa was asked to read, the urls it fails, and the Exa key before the test
let exaUrls: string[]
let failedExaUrls: Set<string>
let pageText: (url: string) => string
const savedExaKey = Bun.env.EXA_API_KEY

// a reader of the three reads a context read asks, whose releases read returns as many as it was asked for
function toFakeReader(): RepositoryReader {
	const fakeReader = {
		readRepositoryById: async () => metadata,
		readFiles: async () => new Map([["README.md", readmeText]]),
		readReleases: async (_repository: unknown, limit: number) => {
			if (isReleasesReadFailing) {
				throw new Error("GitHub is down")
			}
			return releases.slice(0, limit)
		},
	}
	return fakeReader as unknown as RepositoryReader
}

// a repository with a homepage, a README with no links, five releases, and an Exa that reads every page
beforeEach(() => {
	metadata = { ...SHOP_REPOSITORY, homepage: "https://shop.example" }
	readmeText = "# Shop\n"
	releases = [5, 4, 3, 2, 1].map((n) => ({ tagName: `v${n}`, name: null, publishedAt: null, body: `release ${n}` }))
	isReleasesReadFailing = false

	// an Exa that reads every page
	exaUrls = []
	failedExaUrls = new Set()
	pageText = (url) => `the page at ${url}`
	Bun.env.EXA_API_KEY = "test-exa-key"

	// Exa's contents endpoint, which reads one url a request
	spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		expect(String(input)).toBe("https://api.exa.ai/contents")
		const [url = ""] = (JSON.parse(String(init?.body)) as { urls: string[] }).urls
		exaUrls.push(url)

		// a failed url's status, or the page's text and its cost
		if (failedExaUrls.has(url)) {
			return new Response("", { status: 500 })
		}
		return Response.json({ results: [{ url, text: pageText(url) }], costDollars: { total: 0.001 } })
	}) as typeof fetch)

	// the error reports
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
})

// put the Exa key and every spy back
afterEach(() => {
	Bun.env.EXA_API_KEY = savedExaKey
	mock.restore()
})

// the context of the test's repository
function readContext(): ReturnType<typeof readInspectionContext> {
	return readInspectionContext({ reader: toFakeReader(), repository: REPOSITORY, commitSha: "abc1234" })
}

test("the latest three releases come from the reader, and Exa is asked for no release", async () => {
	metadata = { ...metadata, homepage: null }
	const context = await readContext()
	expect(context.releases).toEqual(["v5\n\nrelease 5", "v4\n\nrelease 4", "v3\n\nrelease 3"])
	expect(exaUrls).toEqual([])
	expect(context).toMatchObject({ pages: [], costDollars: 0 })
})

test("a README with twenty links reads at most three pages, the homepage, its docs, and its changelog", async () => {
	// twenty links on the homepage's domain, among them two docs links and two changelogs
	const links = Array.from({ length: 16 }, (_, i) => `[Post ${i}](https://shop.example/blog/${i})`)
	links.push("[Docs](https://docs.shop.example/start)", "[Guide](https://shop.example/guide)")
	links.push(
		"[Changelog](https://github.com/acme/shop/blob/main/CHANGELOG.md)",
		"[History](https://shop.example/history)",
	)
	readmeText = links.join("\n")

	// the homepage, the first docs link, and the first changelog link
	const context = await readContext()
	expect(exaUrls.toSorted()).toEqual(
		[
			"https://shop.example/",
			"https://docs.shop.example/start",
			"https://github.com/acme/shop/blob/main/CHANGELOG.md",
		].toSorted(),
	)
	expect(context.pages).toHaveLength(3)
	expect(context.costDollars).toBeCloseTo(0.003)
})

test("a README link off the homepage's domain and the repository's GitHub path is never read", () => {
	// docs on another site, a look-alike domain, another repository's changelog, and a link with no web scheme
	const offDomainReadme = [
		"[Docs](https://docs.attacker.example/shop)",
		"[Docs](https://shop.example.attacker.example/docs)",
		"[Changelog](https://github.com/acme/other/blob/main/CHANGELOG.md)",
		"[Changelog](https://github.com.attacker.example/acme/shop/CHANGELOG.md)",
		"[Docs](javascript:alert(1))",
	].join("\n")
	expect(
		toContextUrls({ homepage: "https://shop.example", readmeText: offDomainReadme, repository: REPOSITORY }),
	).toEqual(["https://shop.example/"])

	// with no homepage, only the repository's own GitHub path is read
	const githubReadme = "[Docs](https://shop.example/docs) [Release notes](https://github.com/acme/shop/releases)"
	expect(toContextUrls({ homepage: null, readmeText: githubReadme, repository: REPOSITORY })).toEqual([
		"https://github.com/acme/shop/releases",
	])
})

test("malformed labels, credentials and long links leave only the bounded docs URL", () => {
	const homepage = "https://shop.example"
	const links = [
		"[".repeat(64_000),
		"[Guide](https://name:secret@shop.example/docs)",
		`[Manual](https://shop.example/${"x".repeat(2050)})`,
		"[Docs](https://shop.example/start)",
	]
	expect(toContextUrls({ homepage, readmeText: links.join(" "), repository: REPOSITORY })).toEqual([
		"https://shop.example/",
		"https://shop.example/start",
	])
})

test("a long page is trimmed to 8,000 characters inside the untrusted data fence", async () => {
	pageText = () => `${"a".repeat(8000)}${"b".repeat(22_000)}`
	const context = await readContext()
	expect(context.pages[0]?.text).toBe("a".repeat(8000))

	// the page's text is fenced under the pass's nonce
	const contextText = toInspectionContextText(context, "nonce-1")
	expect(contextText).toContain(`-nonce-1>\n${"a".repeat(8000)}\n</`)
	expect(contextText).toContain("-nonce-1>\nhttps://shop.example/\n</")
	expect(contextText).not.toContain("bbb")
})

test("a page Exa cannot read is reported, and the other pages and the releases stay", async () => {
	readmeText = "[Docs](https://shop.example/docs)\n[Changelog](https://shop.example/changelog)"
	failedExaUrls = new Set(["https://shop.example/docs"])
	const context = await readContext()
	expect(context.pages.map((page) => page.url)).toEqual(["https://shop.example/", "https://shop.example/changelog"])
	expect(context.releases).toHaveLength(3)
	expect(monitoring.reportError).toHaveBeenCalledTimes(1)
})

test("an Inspection whose every context read fails still gets a context for its finding pass", async () => {
	// the releases read and the read of each of the three pages fail, and each failure is reported
	readmeText = "[Docs](https://shop.example/docs)\n[Changelog](https://shop.example/changelog)"
	isReleasesReadFailing = true
	failedExaUrls = new Set(["https://shop.example/", "https://shop.example/docs", "https://shop.example/changelog"])
	const context = await readContext()
	expect(context).toEqual({ releases: [], pages: [], costDollars: 0 })
	expect(monitoring.reportError).toHaveBeenCalledTimes(4)

	// the finding pass's prompt says each part is empty
	expect(toInspectionContextText(context, "nonce-1")).toBe("Releases, newest first:\n\nnone\n\nPages:\n\nnone")
})

test("a missing README keeps the homepage and missing metadata keeps only repository links", async () => {
	// a failed file lookup leaves the homepage available
	const onGap = mock(() => {})
	const noReadme = toFakeReader()
	noReadme.readFiles = async () => {
		throw new Error("README unavailable")
	}
	const first = await readInspectionContext({ reader: noReadme, onGap, repository: REPOSITORY, commitSha: "abcdef1" })
	expect(onGap).toHaveBeenCalledTimes(1)
	expect(first.pages.map((page) => page.url)).toEqual(["https://shop.example/"])

	// the README alone cannot establish an external homepage domain
	const noMetadata = toFakeReader()
	noMetadata.readRepositoryById = async () => {
		throw new Error("metadata unavailable")
	}
	readmeText = "[Docs](https://github.com/acme/shop/docs) [Changelog](https://shop.example/changelog)"
	const second = await readInspectionContext({
		reader: noMetadata,
		onGap,
		repository: REPOSITORY,
		commitSha: "abcdef1",
	})
	expect(onGap).toHaveBeenCalledTimes(2)
	expect(second.pages.map((page) => page.url)).toEqual(["https://github.com/acme/shop/docs"])
})
