// GitHub repository reader tests, against responses recorded from GitHub's REST api and trimmed. no test reaches the
// network: each read goes through a stand-in fetch that returns the recorded response for its url
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { parseGitHubRepositoryUrl, toHttpsRepositoryUrl } from "./githubRepositoryUrl"
import { RepositoryReadError, type RepositoryReadFailure } from "./repositoryReader"

// the token every test reads with, unless it removes it
const RECORDED_TOKEN = "github_pat_recorded"

// the commit SHAs and tree SHAs the recorded responses name
const COMMIT_SHA = "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b"
const BASE_COMMIT_SHA = "0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b"
const SRC_TREE_SHA = "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d"
const LIB_TREE_SHA = "1d2c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d0c"

// the repository object GitHub returned for acme/store, trimmed to the fields the reader keeps and a few it ignores
const recordedStoreRepository = {
	id: 482913374,
	node_id: "R_kgDOHMjxXg",
	name: "store",
	full_name: "acme/store",
	private: false,
	owner: { login: "acme", id: 1001, type: "Organization" },
	html_url: "https://github.com/acme/store",
	description: "The acme storefront",
	homepage: "",
	default_branch: "main",
	visibility: "public",
	archived: false,
}

// GitHub's body for a repository its token does not find, the same for a private and a deleted one
const recordedNotFound = {
	message: "Not Found",
	documentation_url: "https://docs.github.com/rest/repos/repos#get-a-repository",
	status: "404",
}

// every test reads with a token, and puts the setting back after
let restoreEnvSettings: () => void
beforeEach(() => {
	restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
	Bun.env.GITHUB_PUBLIC_TOKEN = RECORDED_TOKEN
})
afterEach(() => restoreEnvSettings())

test("parseGitHubRepositoryUrl reads one owner and name on github.com", async () => {
	// a trailing slash, a .git ending, later path segments, and a query all name the same repository
	for (const url of [
		"https://github.com/acme/shop",
		"https://github.com/acme/shop/",
		"https://github.com/acme/shop.git",
		"https://github.com/acme/shop/tree/main/src",
		" https://github.com/acme/shop?tab=readme-ov-file ",
	]) {
		expect(parseGitHubRepositoryUrl(url)).toEqual({ githubOwner: "acme", githubName: "shop" })
	}

	// another host, no name, http, a port, credentials, or a name GitHub does not allow is refused
	for (const url of [
		"https://gitlab.com/acme/shop",
		"https://github.com/acme",
		"http://github.com/acme/shop",
		"https://github.com:8443/acme/shop",
		"https://reader@github.com/acme/shop",
		"https://github.com/-acme/shop",
		"https://github.com/acme--shop/shop",
		`https://github.com/${"a".repeat(40)}/shop`,
		"https://github.com/acme/..",
		"https://github.com/acme/sh%20op",
		"not a url",
	]) {
		expect(await readFailure(() => parseGitHubRepositoryUrl(url))).toBe("notGitHubRepositoryUrl")
	}
})

test("toHttpsRepositoryUrl returns the web address of each way that a package lists its repository", () => {
	for (const listedUrl of [
		"git+https://github.com/acme/shop.git",
		"git://github.com/acme/shop.git",
		"http://github.com/acme/shop",
		" https://github.com/acme/shop ",
	]) {
		expect(toHttpsRepositoryUrl(listedUrl)).toBe("https://github.com/acme/shop")
	}
})

test("a url on another host sends no request", async () => {
	// a reader whose fetch has no recorded response
	const { fetchUrl, requests } = createRecordedFetch({})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// the url is refused before any request
	expect(await readFailure(() => reader.readRepository("https://gitlab.com/acme/shop"))).toBe("notGitHubRepositoryUrl")
	expect(requests).toEqual([])
})

test("a missing GITHUB_PUBLIC_TOKEN sends no request", async () => {
	// a reader whose fetch has no recorded response
	const { fetchUrl, requests } = createRecordedFetch({})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// an unset token fails every read
	delete Bun.env.GITHUB_PUBLIC_TOKEN
	const repository = { githubOwner: "acme", githubName: "shop" }
	expect(await readFailure(() => reader.readRepository("https://github.com/acme/shop"))).toBe("missingToken")
	expect(await readFailure(() => reader.readArchive(repository, COMMIT_SHA))).toBe("missingToken")

	// a blank token reads as unset, and no read sent a request
	Bun.env.GITHUB_PUBLIC_TOKEN = "  "
	expect(await readFailure(() => reader.readRepositoryById(482913374))).toBe("missingToken")
	expect(requests).toEqual([])
})

test("a renamed repository is followed to its id with the token", async () => {
	// GitHub moves the old name's read to the repository's id, and the id's read returns the new name
	const { fetchUrl, requests } = createRecordedFetch({
		"https://api.github.com/repos/acme/shop": () =>
			Response.json(
				{
					message: "Moved Permanently",
					url: "https://api.github.com/repositories/482913374",
					documentation_url: "https://docs.github.com/v3/#http-redirects",
				},
				{ status: 301, headers: { location: "https://api.github.com/repositories/482913374" } },
			),
		"https://api.github.com/repositories/482913374": () => Response.json(recordedStoreRepository),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// the metadata is the repository's current name, and an empty homepage reads as none
	expect(await reader.readRepository("https://github.com/acme/shop")).toEqual({
		githubRepositoryId: 482913374,
		githubOwner: "acme",
		githubName: "store",
		defaultBranch: "main",
		visibility: "public",
		isArchived: false,
		homepage: null,
		description: "The acme storefront",
	})

	// both hops are on api.github.com, so both get the token, and the reader follows every redirect itself
	expect(requests).toEqual([
		{ url: "https://api.github.com/repos/acme/shop", authorization: `Bearer ${RECORDED_TOKEN}`, redirect: "manual" },
		{
			url: "https://api.github.com/repositories/482913374",
			authorization: `Bearer ${RECORDED_TOKEN}`,
			redirect: "manual",
		},
	])

	// the read by id returns the same repository
	expect((await reader.readRepositoryById(482913374)).githubName).toBe("store")
})

test("an archived repository reads as archived", async () => {
	// the recorded response of an archived repository with a homepage
	const { fetchUrl } = createRecordedFetch({
		"https://api.github.com/repos/acme/legacy": () =>
			Response.json({
				...recordedStoreRepository,
				id: 120334,
				name: "legacy",
				full_name: "acme/legacy",
				homepage: "https://legacy.acme.example",
				archived: true,
			}),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// the archived flag and the homepage are kept
	const repositoryMetadata = await reader.readRepository("https://github.com/acme/legacy")
	expect(repositoryMetadata.isArchived).toBe(true)
	expect(repositoryMetadata.homepage).toBe("https://legacy.acme.example")
})

test("a private repository and a deleted one both read as not found", async () => {
	// GitHub returns the same 404 to the token for a private repository's name and a deleted repository's id
	const { fetchUrl } = createRecordedFetch({
		"https://api.github.com/repos/acme/private-shop": () => Response.json(recordedNotFound, { status: 404 }),
		"https://api.github.com/repositories/99887766": () => Response.json(recordedNotFound, { status: 404 }),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// both are not found, with no way to tell them apart
	expect(await readFailure(() => reader.readRepository("https://github.com/acme/private-shop"))).toBe("notFound")
	expect(await readFailure(() => reader.readRepositoryById(99887766))).toBe("notFound")
})

test("a redirect to another host is not followed", async () => {
	// the archive read redirects off GitHub
	const archiveUrl = `https://api.github.com/repos/acme/shop/tarball/${COMMIT_SHA}`
	const { fetchUrl, requests } = createRecordedFetch({
		[archiveUrl]: () =>
			new Response(null, { status: 302, headers: { location: "https://downloads.acme.example/shop.tar.gz" } }),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// the read fails, and the other host is sent no request
	const repository = { githubOwner: "acme", githubName: "shop" }
	expect(await readFailure(() => reader.readArchive(repository, COMMIT_SHA))).toBe("redirectRefused")
	expect(requests.map((request) => request.url)).toEqual([archiveUrl])
})

test("the archive's redirect to codeload.github.com is sent no Authorization", async () => {
	// GitHub redirects the tarball to codeload.github.com, which returns the gzipped bytes
	const archiveUrl = `https://api.github.com/repos/acme/shop/tarball/${COMMIT_SHA}`
	const codeloadUrl = `https://codeload.github.com/acme/shop/legacy.tar.gz/${COMMIT_SHA}`
	const archiveBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00])
	const { fetchUrl, requests } = createRecordedFetch({
		[archiveUrl]: () => new Response(null, { status: 302, headers: { location: codeloadUrl } }),
		[codeloadUrl]: () => new Response(archiveBytes, { headers: { "content-type": "application/x-gzip" } }),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// the stream is the archive's bytes
	const archiveStream = await reader.readArchive({ githubOwner: "acme", githubName: "shop" }, COMMIT_SHA)
	expect(new Uint8Array(await new Response(archiveStream).arrayBuffer())).toEqual(archiveBytes)

	// the token went to api.github.com and not to codeload.github.com
	expect(requests).toEqual([
		{ url: archiveUrl, authorization: `Bearer ${RECORDED_TOKEN}`, redirect: "manual" },
		{ url: codeloadUrl, authorization: null, redirect: "manual" },
	])
})

test("a tree GitHub cuts short is read folder by folder", async () => {
	// the recursive listing is truncated, so each folder is listed on its own. a submodule is skipped
	const treesUrl = "https://api.github.com/repos/acme/shop/git/trees"
	const { fetchUrl } = createRecordedFetch({
		[`${treesUrl}/${COMMIT_SHA}?recursive=1`]: () =>
			Response.json({ sha: COMMIT_SHA, truncated: true, tree: [{ path: "package.json", type: "blob", size: 512 }] }),
		[`${treesUrl}/${COMMIT_SHA}`]: () =>
			Response.json({
				sha: COMMIT_SHA,
				truncated: false,
				tree: [
					{ path: "package.json", mode: "100644", type: "blob", sha: BASE_COMMIT_SHA, size: 512 },
					{ path: "src", mode: "040000", type: "tree", sha: SRC_TREE_SHA },
					{ path: "vendor", mode: "160000", type: "commit", sha: BASE_COMMIT_SHA },
				],
			}),
		[`${treesUrl}/${SRC_TREE_SHA}`]: () =>
			Response.json({
				sha: SRC_TREE_SHA,
				truncated: false,
				tree: [
					{ path: "index.ts", mode: "100644", type: "blob", sha: BASE_COMMIT_SHA, size: 2048 },
					{ path: "lib", mode: "040000", type: "tree", sha: LIB_TREE_SHA },
				],
			}),
		[`${treesUrl}/${LIB_TREE_SHA}`]: () =>
			Response.json({
				sha: LIB_TREE_SHA,
				truncated: false,
				tree: [{ path: "cart.ts", mode: "100644", type: "blob", sha: BASE_COMMIT_SHA, size: 4096 }],
			}),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })

	// every blob is listed with its full path
	expect(await reader.listTree({ githubOwner: "acme", githubName: "shop" }, COMMIT_SHA)).toEqual([
		{ path: "package.json", size: 512 },
		{ path: "src/index.ts", size: 2048 },
		{ path: "src/lib/cart.ts", size: 4096 },
	])
})

test("the commit, the files, the releases, the commit count, and a commit's subject", async () => {
	// the recorded responses of each read on acme/shop
	const repositoryUrl = "https://api.github.com/repos/acme/shop"
	const { fetchUrl, requests } = createRecordedFetch({
		[`${repositoryUrl}/commits/release%2F2026`]: () => new Response(COMMIT_SHA),
		[`${repositoryUrl}/contents/package.json?ref=${COMMIT_SHA}`]: () => new Response('{ "name": "shop" }'),
		[`${repositoryUrl}/contents/apps/web/package.json?ref=${COMMIT_SHA}`]: () =>
			Response.json(recordedNotFound, { status: 404 }),
		[`${repositoryUrl}/contents/Cargo.toml?ref=kettle%2Fv1.2.0`]: () => new Response('[package]\nname = "kettle"\n'),
		[`${repositoryUrl}/contents/Cargo.toml?ref=v9.9.9`]: () => Response.json(recordedNotFound, { status: 404 }),
		[`${repositoryUrl}/releases?per_page=3`]: () =>
			Response.json([
				{
					tag_name: "v2.1.0",
					name: "Faster checkout",
					published_at: "2026-11-30T17:02:11Z",
					body: "- cart loads once",
				},
				{ tag_name: "v2.0.0", name: "", published_at: "2026-10-02T09:15:40Z", body: null },
			]),
		[`${repositoryUrl}/git/commits/${COMMIT_SHA}`]: () =>
			Response.json({ sha: COMMIT_SHA, message: "  Load the cart once\n\nThe cart read ran per item." }),
		[`${repositoryUrl}/git/commits/${BASE_COMMIT_SHA}`]: () => Response.json({ sha: BASE_COMMIT_SHA, message: "\n" }),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })
	const repository = { githubOwner: "acme", githubName: "shop" }

	// a branch name with a slash is encoded whole
	expect(await reader.readDefaultBranchCommit({ ...repository, defaultBranch: "release/2026" })).toBe(COMMIT_SHA)

	// a file missing at the commit is left out
	const files = await reader.readFiles(repository, COMMIT_SHA, ["package.json", "apps/web/package.json"])
	expect([...files]).toEqual([["package.json", '{ "name": "shop" }']])

	// a release with no body reads as empty text, and an empty name as none
	expect(await reader.readReleases(repository, 3)).toEqual([
		{ tagName: "v2.1.0", name: "Faster checkout", publishedAt: "2026-11-30T17:02:11Z", body: "- cart loads once" },
		{ tagName: "v2.0.0", name: null, publishedAt: "2026-10-02T09:15:40Z", body: "" },
	])

	// a commit's subject is its message's first line, and an empty message has none
	expect(await reader.readCommitSubject(repository, COMMIT_SHA)).toBe("Load the cart once")
	expect(await reader.readCommitSubject(repository, BASE_COMMIT_SHA)).toBeNull()

	// a file at a tag costs one request, with the tag encoded whole. a tag or a file that GitHub does not find is missing
	const requestCountBeforeTagReads = requests.length
	expect(await reader.readFileAtTag?.(repository, "kettle/v1.2.0", "Cargo.toml")).toBe('[package]\nname = "kettle"\n')
	expect(await reader.readFileAtTag?.(repository, "v9.9.9", "Cargo.toml")).toBeUndefined()
	expect(requests.length).toBe(requestCountBeforeTagReads + 2)

	// a path that climbs out of the contents path, or a SHA that is not one, is refused before a request
	const requestCount = requests.length
	expect(await readFailure(() => reader.readFiles(repository, COMMIT_SHA, ["../../user"]))).toBe("failed")
	expect(await readFailure(() => reader.listTree(repository, "main"))).toBe("failed")
	expect(requests.length).toBe(requestCount)
})

// one request the stand-in fetch received
type RecordedRequest = { url: string; authorization: string | null; redirect: RequestRedirect | undefined }

// a stand-in for fetchPublicUrl that returns the recorded response for each url and records every request
function createRecordedFetch(recordedResponses: Record<string, () => Response>): {
	fetchUrl: (url: string, init: RequestInit) => Promise<Response>
	requests: RecordedRequest[]
} {
	// the requests the reader sent, in order
	const requests: RecordedRequest[] = []
	const fetchUrl = async (url: string, init: RequestInit): Promise<Response> => {
		requests.push({ url, authorization: new Headers(init.headers).get("authorization"), redirect: init.redirect })

		// return the url's recorded response, failing on a url with none
		const recordedResponse = recordedResponses[url]
		if (!recordedResponse) {
			throw new Error(`no recorded response for ${url}`)
		}
		return recordedResponse()
	}
	return { fetchUrl, requests }
}

// the failure a read threw, or null if it did not throw. any other error is thrown again
async function readFailure(read: () => unknown): Promise<RepositoryReadFailure | null> {
	try {
		// a read that returns has no failure
		await read()
		return null
	} catch (error) {
		// a read error returns its failure
		if (error instanceof RepositoryReadError) {
			return error.failure
		}
		throw error
	}
}

test("a public release page needs fresh confirmation and cannot cross into an installation", async () => {
	// only a matching 304 authorizes reuse, even after a caller edits its result
	const repo = { githubOwner: "fixture", githubName: "corrections" }
	const tags: (string | null)[] = []
	const page = (body: string): Response =>
		Response.json([{ tag_name: "v1.0.0", name: null, published_at: null, body }], { headers: { etag: body } })
	const responses = [
		page("first"),
		new Response(null, { status: 304 }),
		page("corrected"),
		new Response(null, { status: 403 }),
		page("installed"),
		new Response(null, { status: 304 }),
	]
	// capture conditional requests
	const fetchUrl = async (_url: string, init: RequestInit): Promise<Response> => {
		tags.push(new Headers(init.headers).get("if-none-match"))
		return responses.shift() ?? Response.error()
	}
	// create separate public and installed readers
	const reader = createGitHubRepositoryReader({ fetchUrl })
	const installed = createGitHubRepositoryReader({ fetchUrl, isInstalled: true })
	const first = await reader.readReleases(repo, 100)
	// test whether mutations affect subsequent reads
	first.length = 0
	expect((await reader.readReleases(repo, 100))[0]?.body).toBe("first")
	expect((await reader.readReleases(repo, 100))[0]?.body).toBe("corrected")
	await expect(reader.readReleases(repo, 100)).rejects.toThrow()
	// compare installed requests and cached tags
	expect((await installed.readReleases(repo, 100))[0]?.body).toBe("installed")
	expect((await reader.readReleases(repo, 100))[0]?.body).toBe("corrected")
	expect(tags).toEqual([null, "first", "first", "corrected", null, "corrected"])
})

test("a tag's commit is read by the tag's full name, and a tag that is gone has none", async () => {
	const toCommitUrl = (encodedTag: string): string =>
		`https://api.github.com/repos/acme/shop/commits/refs%2Ftags%2F${encodedTag}`
	const { fetchUrl, requests } = createRecordedFetch({
		[toCommitUrl("Acme.Shop%2Fv2.0.0")]: () => new Response(COMMIT_SHA),
		// GitHub's reply for a name that no commit has
		[toCommitUrl("v1.0.0")]: () =>
			Response.json({ message: "No commit found for SHA: refs/tags/v1.0.0", status: "422" }, { status: 422 }),
		[toCommitUrl("v3.0.0")]: () => Response.json(recordedNotFound, { status: 404 }),
	})
	const reader = createGitHubRepositoryReader({ fetchUrl })
	const repository = { githubOwner: "acme", githubName: "shop" }
	expect(await reader.readTagCommit?.(repository, "Acme.Shop/v2.0.0")).toBe(COMMIT_SHA)
	expect(await reader.readTagCommit?.(repository, "v1.0.0")).toBeUndefined()
	expect(requests).toHaveLength(2)

	// a repository that is gone is a failed read
	expect(await readFailure(async () => reader.readTagCommit?.(repository, "v3.0.0"))).toBe("notFound")
})

test("exhausted GitHub service failures keep the status for a package coverage gap", async () => {
	const sleep = spyOn(Bun, "sleep").mockResolvedValue(undefined)
	try {
		const { fetchUrl, requests } = createRecordedFetch({
			[`https://api.github.com/repos/acme/shop/contents/package.json?ref=${COMMIT_SHA}`]: () =>
				new Response(null, { status: 503 }),
		})
		// preserve the final response status when the retry budget runs out
		const reader = createGitHubRepositoryReader({ fetchUrl })
		const read = reader.readFiles({ githubOwner: "acme", githubName: "shop" }, COMMIT_SHA, ["package.json"])
		await expect(read).rejects.toMatchObject({ failure: "failed", httpStatus: 503 })
		expect(requests).toHaveLength(5)
	} finally {
		sleep.mockRestore()
	}
})
