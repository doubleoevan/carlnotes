// the repository reader over GitHub's REST api. it reads with GITHUB_PUBLIC_TOKEN, a token granted no permission, so a
// private repository reads as not found, as a deleted one does. every api url is built from a checked owner and name,
// and the token is sent to api.github.com alone
import { readGitHubPublicToken } from "@carlnotes/server/githubPublicSettings"
import { retryRemoteRead } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl, readBoundedBody, readLimitedBody } from "@carlnotes/server/publicFetch"
import {
	type RepositoryMetadata,
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryRelease,
	type RepositoryTreeEntry,
	toCommitSubject,
} from "./repositoryReader"

// the fetch each request is sent through. a test passes one that returns recorded responses
type FetchUrl = (url: string, init: RequestInit) => Promise<Response>

// the options a reader is created with
type GitHubRepositoryReaderOptions = { fetchUrl?: FetchUrl; isInstalled?: boolean }

/**
 * Creates the GitHub repository reader, which sends each request through fetchPublicUrl unless given another fetch.
 */
export function createGitHubRepositoryReader({
	fetchUrl: send = fetchPublicUrl,
	isInstalled = false,
}: GitHubRepositoryReaderOptions = {}): RepositoryReader {
	// every read sends its requests through the one fetch
	const fetchUrl: FetchUrl = async (url, init) => {
		if (isInstalled) {
			return send(url, init)
		}
		// require a token for public reads
		const token = readGitHubPublicToken()
		if (!token) {
			throw new RepositoryReadError("missingToken", "GITHUB_PUBLIC_TOKEN is not set")
		}
		// limit the authorization header to the expected origin
		const headers = new Headers(init.headers)
		if (new URL(url).origin === GITHUB_API_ORIGIN) {
			headers.set("Authorization", `Bearer ${token}`)
		}
		return send(url, { ...init, headers })
	}
	// bind the repository methods to the json reader
	const readJson = <Json>(path: string): Promise<Json> => readGitHubJson<Json>({ fetchUrl, path })
	return {
		readRepository: async (url) => {
			// a renamed repository's old path redirects to its id, which the request follows
			const repositoryPath = toRepositoryPath(parseGitHubRepositoryUrl(url))
			return toRepositoryMetadata(await readJson<GitHubRepository>(repositoryPath))
		},
		readRepositoryById: async (githubRepositoryId) => {
			// a repository id is a whole number above zero
			if (!Number.isSafeInteger(githubRepositoryId) || githubRepositoryId < 1) {
				throw new RepositoryReadError("failed", `not a GitHub repository id: ${githubRepositoryId}`)
			}
			return toRepositoryMetadata(await readJson<GitHubRepository>(`/repositories/${githubRepositoryId}`))
		},
		compareCommits: async (repository, base, head) => {
			// This endpoint establishes ancestry only. The complete selected trees determine changed paths.
			const result = await readJson<{ status: string; total_commits: number }>(
				`${toRepositoryPath(repository)}/compare/${toCommitSha(base)}...${toCommitSha(head)}?per_page=1`,
			)
			return {
				isAncestor: result.status === "ahead" || result.status === "identical",
				commitCount: result.total_commits,
			}
		},
		readDefaultBranchCommit: (repository) => readDefaultBranchCommit({ fetchUrl, repository }),
		readCommitSubject: async (repository, commitSha) => {
			// the git commit read returns the message without the diff that the commits read includes
			const commitPath = `${toRepositoryPath(repository)}/git/commits/${toCommitSha(commitSha)}`
			return toCommitSubject((await readJson<{ message: string }>(commitPath)).message)
		},
		listTree: (repository, commitSha) => listTree({ readJson, repository, commitSha }),
		readFiles: (repository, commitSha, paths) => readFiles({ fetchUrl, repository, commitSha, paths }),
		readArchive: (repository, commitSha) => readArchive({ fetchUrl, repository, commitSha }),
		readMaintenanceDate: async (repository) => {
			const [latest] = await readJson<{ commit: { committer?: { date: string } } }[]>(
				`${toRepositoryPath(repository)}/commits?per_page=1`,
			)
			return latest?.commit.committer?.date
		},
		readChangelog: async (repository, tag, path) => {
			// Resolve the public release tag before reading the package changelog at its immutable commit.
			const { sha, commit } = await readJson<{ sha: string; commit: { committer?: { date: string } } }>(
				`${toRepositoryPath(repository)}/commits/${encodeURIComponent(tag)}`,
			)
			const files = await readFiles({ repository, fetchUrl, commitSha: sha, paths: [path] })
			const text = files.get(path)
			return text ? { text, committedAt: commit.committer?.date ?? null } : undefined
		},
		readReleases: async (repository, limit, page = 1) => {
			// GitHub lists at most 100 releases a page
			if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
				throw new RepositoryReadError("failed", `release limit must be 1 to 100: ${limit}`)
			}

			// read the latest releases, newest first
			if (!Number.isSafeInteger(page) || page < 1) {
				throw new RepositoryReadError("failed", "Invalid release page")
			}
			const path = `${toRepositoryPath(repository)}/releases?per_page=${limit}${page === 1 ? "" : `&page=${page}`}`
			return readReleasePage(fetchUrl, path, isInstalled)
		},
	}
}

// GitHub's rules for an owner: letters, digits, and single hyphens between them, up to 39 characters
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
const MAX_GITHUB_OWNER_LENGTH = 39

// GitHub's rules for a repository name: letters, digits, dots, hyphens, and underscores, up to 100 characters
const GITHUB_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/

/**
 * Parses a url on github.com into the repository's owner and name, throwing notGitHubRepositoryUrl for any other url.
 */
export function parseGitHubRepositoryUrl(url: string): RepositoryName {
	// a url that does not parse names no repository
	let parsedUrl: URL
	try {
		parsedUrl = new URL(url.trim())
	} catch {
		throw toNotGitHubRepositoryUrlError(url)
	}

	// accept https on github.com alone, with no port and no credentials
	const isGitHubUrl = parsedUrl.protocol === "https:" && parsedUrl.host === "github.com"
	if (!isGitHubUrl || parsedUrl.username || parsedUrl.password) {
		throw toNotGitHubRepositoryUrlError(url)
	}

	// the first two path segments are the owner and the name. a .git ending and any later segments are dropped
	const [githubOwner = "", githubNameSegment = ""] = parsedUrl.pathname.split("/").filter(Boolean)
	const repositoryName = { githubOwner, githubName: githubNameSegment.replace(/\.git$/, "") }
	if (!isGitHubRepositoryName(repositoryName)) {
		throw toNotGitHubRepositoryUrlError(url)
	}
	return repositoryName
}

// the error for a url that names no repository on github.com
function toNotGitHubRepositoryUrlError(url: string): RepositoryReadError {
	return new RepositoryReadError("notGitHubRepositoryUrl", `not a GitHub repository url: ${url}`)
}

// whether an owner and a name both follow GitHub's naming rules
function isGitHubRepositoryName({ githubOwner, githubName }: RepositoryName): boolean {
	const isGitHubOwner = GITHUB_OWNER_PATTERN.test(githubOwner) && githubOwner.length <= MAX_GITHUB_OWNER_LENGTH
	const isGitHubName = GITHUB_NAME_PATTERN.test(githubName) && githubName !== "." && githubName !== ".."
	return isGitHubOwner && isGitHubName
}

// the api path of a repository, from an owner and a name checked before they enter it
function toRepositoryPath(repository: RepositoryName): string {
	if (!isGitHubRepositoryName(repository)) {
		const repositoryLabel = `${repository.githubOwner}/${repository.githubName}`
		throw new RepositoryReadError("notGitHubRepositoryUrl", `not a GitHub repository: ${repositoryLabel}`)
	}
	return `/repos/${repository.githubOwner}/${repository.githubName}`
}

// a commit SHA is 40 hex characters
const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i

// a commit SHA checked before it enters a request path
function toCommitSha(commitSha: string): string {
	if (!COMMIT_SHA_PATTERN.test(commitSha)) {
		throw new RepositoryReadError("failed", `not a commit SHA: ${commitSha}`)
	}
	return commitSha
}

// the default branch's commit SHA, which GitHub returns as text for the sha media type
async function readDefaultBranchCommit({
	fetchUrl,
	repository,
}: {
	fetchUrl: FetchUrl
	repository: RepositoryName & { defaultBranch: string }
}): Promise<string> {
	// a default branch with no name names no commit
	if (!repository.defaultBranch) {
		throw new RepositoryReadError("failed", "the default branch has no name")
	}

	// read the branch's SHA as text and check it. a branch name may hold a slash, so it is encoded whole
	const commitPath = `${toRepositoryPath(repository)}/commits/${encodeURIComponent(repository.defaultBranch)}`
	const response = await requestGitHub({ fetchUrl, path: commitPath, accept: "application/vnd.github.sha" })
	await checkGitHubStatus(response, commitPath)
	return toCommitSha((await response.text()).trim())
}

// the fields of a tree listing the reader keeps
type GitHubTree = { truncated: boolean; tree: { path: string; type: string; sha: string; size?: number }[] }

// A truncated tree can point to the same subtree under thousands of different names.
const MAX_TREE_REQUESTS = 100
const MAX_TREE_ENTRIES = 200_000
const TREE_TIMEOUT_MS = 60_000

// every blob of a commit's tree. GitHub cuts a large recursive listing short, so that one is read folder by folder
async function listTree({
	readJson,
	repository,
	commitSha,
}: {
	readJson: <Json>(path: string) => Promise<Json>
	repository: RepositoryName
	commitSha: string
}): Promise<RepositoryTreeEntry[]> {
	// a whole listing is the blobs of the recursive read
	const treesPath = `${toRepositoryPath(repository)}/git/trees`
	const recursiveTree = await readJson<GitHubTree>(`${treesPath}/${toCommitSha(commitSha)}?recursive=1`)
	if (!recursiveTree.truncated) {
		// A complete listing has the same entry limit as a folder walk. The measure checks total blob bytes.
		if (recursiveTree.tree.length > MAX_TREE_ENTRIES) {
			throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection entry limit")
		}
		return toTreeEntries({ githubTree: recursiveTree, folderPath: "" }).treeEntries
	}

	// read each folder without recursion, queueing the folders it holds, until none is left. each folder is one request
	const treeEntries: RepositoryTreeEntry[] = []
	const folderTrees = new Map<string, GitHubTree>()
	let entryCount = 0
	const deadline = Date.now() + TREE_TIMEOUT_MS
	// Reuse a subtree's bytes under each path that refers to it.
	async function readFolder(treeSha: string): Promise<GitHubTree> {
		let folderTree = folderTrees.get(treeSha)
		if (!folderTree) {
			// bound the folder cache
			if (folderTrees.size >= MAX_TREE_REQUESTS || Date.now() >= deadline) {
				throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection request limit")
			}
			// fetch and remember the missing tree
			folderTree = await readJson<GitHubTree>(`${treesPath}/${toCommitSha(treeSha)}`)
			folderTrees.set(treeSha, folderTree)
		}
		return folderTree
	}

	const unreadFolders = [{ treeSha: commitSha, folderPath: "" }]
	for (let folder = unreadFolders.pop(); folder; folder = unreadFolders.pop()) {
		// a folder too large for even its own listing cannot be read whole
		const folderTree = await readFolder(folder.treeSha)
		entryCount += folderTree.tree.length
		if (entryCount > MAX_TREE_ENTRIES) {
			throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection entry limit")
		}
		if (folderTree.truncated) {
			throw new RepositoryReadError("failed", `GitHub cut short the listing of ${folder.folderPath || "the root"}`)
		}

		// keep the folder's blobs and queue the folders it holds
		const folderEntries = toTreeEntries({ githubTree: folderTree, folderPath: folder.folderPath })
		for (const entry of folderEntries.treeEntries) {
			// collect entries under the entry count and request limits
			treeEntries.push(entry)
		}
		unreadFolders.push(...folderEntries.subfolders)
	}
	return treeEntries
}

// a listing's blobs with their full paths, and its folders to read next. a submodule is neither, so it is skipped
function toTreeEntries({ githubTree, folderPath }: { githubTree: GitHubTree; folderPath: string }): {
	treeEntries: RepositoryTreeEntry[]
	subfolders: { treeSha: string; folderPath: string }[]
} {
	// sort the listing's entries into blobs and folders
	const treeEntries: RepositoryTreeEntry[] = []
	const subfolders: { treeSha: string; folderPath: string }[] = []
	for (const githubTreeEntry of githubTree.tree) {
		// keep a blob with its full path
		const path = `${folderPath}${githubTreeEntry.path}`
		if (githubTreeEntry.type === "blob") {
			treeEntries.push({ path, size: githubTreeEntry.size ?? 0 })
		}

		// queue a folder with the path its entries start with
		if (githubTreeEntry.type === "tree") {
			subfolders.push({ treeSha: githubTreeEntry.sha, folderPath: `${path}/` })
		}
	}
	return { treeEntries, subfolders }
}

// a few small files at a commit by path, each read raw. a path GitHub does not find is left out
async function readFiles({
	fetchUrl,
	repository,
	commitSha,
	paths,
}: {
	fetchUrl: FetchUrl
	repository: RepositoryName
	commitSha: string
	paths: string[]
}): Promise<Map<string, string>> {
	// check the repository and the commit once, before any request, and collect each file found
	const contentsPath = `${toRepositoryPath(repository)}/contents`
	const ref = toCommitSha(commitSha)
	const files = new Map<string, string>()
	for (const path of paths) {
		// read the file, skipping one that is missing at this commit
		const filePath = `${contentsPath}/${toEncodedFilePath(path)}?ref=${ref}`
		const response = await requestGitHub({ fetchUrl, path: filePath, accept: "application/vnd.github.raw" })
		if (response.status === 404) {
			await response.body?.cancel()
			continue
		}

		// any other failure stops the read, and a found file is read up to the byte limit
		await checkGitHubStatus(response, filePath)
		files.set(path, await readLimitedBody(response, filePath))
	}
	return files
}

// a repository file path with each segment encoded
function toEncodedFilePath(path: string): string {
	// refuse an empty, a dot, or a dot-dot segment, which would leave the contents path
	const pathSegments = path.split("/")
	if (pathSegments.some((pathSegment) => pathSegment === "" || pathSegment === "." || pathSegment === "..")) {
		throw new RepositoryReadError("failed", `not a repository file path: ${path}`)
	}
	return pathSegments.map(encodeURIComponent).join("/")
}

// the archive at a commit as a gzipped tar stream. GitHub redirects it to codeload.github.com, which gets no token
async function readArchive({
	fetchUrl,
	repository,
	commitSha,
}: {
	fetchUrl: FetchUrl
	repository: RepositoryName
	commitSha: string
}): Promise<ReadableStream<Uint8Array>> {
	// read the archive and return its body unread
	const archivePath = `${toRepositoryPath(repository)}/tarball/${toCommitSha(commitSha)}`
	const response = await requestGitHub({ fetchUrl, path: archivePath, accept: "application/vnd.github+json" })
	await checkGitHubStatus(response, archivePath)
	if (!response.body) {
		throw new RepositoryReadError("failed", `GitHub returned no archive for ${archivePath}`)
	}
	return response.body
}

// the fields of GitHub's repository object the reader keeps
type GitHubRepository = {
	id: number
	owner: { login: string }
	name: string
	default_branch: string

	// the visibility. a response without it is read from the private flag
	visibility?: string
	private: boolean
	archived: boolean
	homepage: string | null
	description: string | null
}

// a repository's metadata from GitHub's repository object. an empty homepage or description reads as none
function toRepositoryMetadata(githubRepository: GitHubRepository): RepositoryMetadata {
	return {
		githubRepositoryId: githubRepository.id,
		githubOwner: githubRepository.owner.login,
		githubName: githubRepository.name,
		defaultBranch: githubRepository.default_branch,
		visibility: githubRepository.visibility ?? (githubRepository.private ? "private" : "public"),
		isArchived: githubRepository.archived,
		homepage: githubRepository.homepage || null,
		description: githubRepository.description || null,
	}
}

// the fields of GitHub's release object the reader keeps
type GitHubRelease = { tag_name: string; name: string | null; published_at: string | null; body: string | null }

// a release from GitHub's release object. a release with no body reads as empty text
function toRepositoryRelease(githubRelease: GitHubRelease): RepositoryRelease {
	return {
		tagName: githubRelease.tag_name,
		name: githubRelease.name || null,
		publishedAt: githubRelease.published_at,
		body: githubRelease.body ?? "",
	}
}

// keep only public release pages. an installation must always read through its own grant
const publicPages = new Map<string, { tag: string; rows: RepositoryRelease[] }>()
async function readReleasePage(fetchUrl: FetchUrl, path: string, installed: boolean): Promise<RepositoryRelease[]> {
	// a cached public page is usable only after GitHub confirms it on this request
	const cached = installed ? undefined : publicPages.get(path)
	const response = await requestGitHub({ fetchUrl, path, accept: "application/vnd.github+json", tag: cached?.tag })
	if (response.status === 304 && cached) {
		return structuredClone(cached.rows)
	}
	await checkGitHubStatus(response, path)

	// replace corrected notes and discard an old validator on an untagged response
	// Asset-heavy release pages can exceed the default even when the notes are short.
	const releasePageText = await readBoundedBody({ response, label: path, maxBytes: 16_000_000 })
	const githubReleases: GitHubRelease[] = JSON.parse(releasePageText)
	const rows = githubReleases.map(toRepositoryRelease)
	// refresh the public cache entry
	if (!installed) {
		publicPages.delete(path)
		const tag = response.headers.get("etag")
		if (tag) {
			// evict an older page at capacity
			if (publicPages.size >= 32) {
				publicPages.delete(publicPages.keys().next().value ?? "")
			}
			// store the tagged page
			publicPages.set(path, { tag, rows: structuredClone(rows) })
		}
	}
	return rows
}

// read one api path as json, after checking its status
async function readGitHubJson<Json>({ fetchUrl, path }: { fetchUrl: FetchUrl; path: string }): Promise<Json> {
	const response = await requestGitHub({ fetchUrl, path, accept: "application/vnd.github+json" })
	await checkGitHubStatus(response, path)
	return (await response.json()) as Json
}

// throw for a status that is not ok. GitHub returns 404 for a private repository as for a deleted one
async function checkGitHubStatus(response: Response, path: string): Promise<void> {
	if (response.ok) {
		return
	}

	// drop the error's body, which holds the connection open until something reads it
	await response.body?.cancel()
	if (response.status === 404) {
		throw new RepositoryReadError("notFound", `GitHub found nothing at ${path}`)
	}
	throw new RepositoryReadError("failed", `GitHub returned ${response.status} for ${path}`, response.status)
}

// the api host, which alone is sent the token, and the archive host a tarball redirects to
const GITHUB_API_ORIGIN = "https://api.github.com"
const GITHUB_ARCHIVE_ORIGIN = "https://codeload.github.com"

// how many redirects one read follows. a renamed repository's archive read follows two
const MAX_REDIRECTS = 3

// the redirect statuses that come with a Location worth following
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

// send one GET to an api path, following a redirect by hand to api.github.com with the token or to
// codeload.github.com without it. a redirect to any other host is refused before a request is sent
async function requestGitHub({
	fetchUrl,
	path,
	accept,
	tag,
}: {
	tag?: string
	fetchUrl: FetchUrl
	path: string
	accept: string
}): Promise<Response> {
	// send each hop, starting from the api path on api.github.com
	const signal = AbortSignal.timeout(path.includes("/tarball/") ? 300_000 : 30_000)
	let requestUrl = new URL(path, GITHUB_API_ORIGIN)
	for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
		// send the token to api.github.com alone
		const headers = new Headers({ Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "CarlNotes" })

		if (tag && !redirectCount) {
			headers.set("If-None-Match", tag)
		}
		const response = await retryRemoteRead(
			"github",
			(requestSignal) => fetchUrl(requestUrl.toString(), { headers, redirect: "manual", signal: requestSignal }),
			signal,
		).catch((error: unknown) => {
			// Preserve a final HTTP rejection for per-file coverage without wrapping cancellation.
			const status = (error as { status?: unknown } | null)?.status
			if (typeof status === "number") {
				throw new RepositoryReadError("failed", `GitHub returned ${status}`, status)
			}
			throw error
		})

		// anything that is not a redirect is the response, and so is a redirect that names nowhere to go
		const location = response.headers.get("location")
		if (!REDIRECT_STATUSES.has(response.status) || !location) {
			return response
		}

		// drop the redirect's body, then follow it only to one of the two GitHub hosts
		await response.body?.cancel()
		requestUrl = new URL(location, requestUrl)
		if (requestUrl.origin !== GITHUB_API_ORIGIN && requestUrl.origin !== GITHUB_ARCHIVE_ORIGIN) {
			throw new RepositoryReadError("redirectRefused", `GitHub redirected ${path} to ${requestUrl.host}`)
		}
	}
	throw new RepositoryReadError("failed", `GitHub redirected ${path} more than ${MAX_REDIRECTS} times`)
}
