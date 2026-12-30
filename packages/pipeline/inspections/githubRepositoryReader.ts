// the repository reader over GitHub's REST api. it reads with GITHUB_PUBLIC_TOKEN, a token granted no permission, so a
// private repository reads as not found, as a deleted one does. every api url is built from a checked owner and name,
// and the token is sent to api.github.com alone
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { readGitHubPublicToken } from "@carlnotes/server/githubPublicSettings"
import { fetchPublicUrl, readBoundedBody, readLimitedBody } from "@carlnotes/server/publicFetch"
import { listGitHubTree } from "./githubRepositoryTree"
import { isGitHubRepositoryName, parseGitHubRepositoryUrl } from "./githubRepositoryUrl"
import { checkGitHubStatus, type FetchUrl, GITHUB_API_ORIGIN, readGitHubJson, requestGitHub } from "./githubRequests"
import {
	type RepositoryMetadata,
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryRelease,
	toCommitSubject,
	toGitSha,
} from "./repositoryReader"
import { setNewestEntry } from "./setNewestEntry"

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
				`${toRepositoryPath(repository)}/compare/${toGitSha(base)}...${toGitSha(head)}?per_page=1`,
			)
			return {
				isAncestor: result.status === "ahead" || result.status === "identical",
				commitCount: result.total_commits,
			}
		},
		readDefaultBranchCommit: (repository) => readDefaultBranchCommit({ fetchUrl, repository }),
		readTagCommit: (repository, tag) =>
			// GitHub refuses the name of a tag that a release still has and the repository does not
			readRefCommit({ fetchUrl, repository, ref: `refs/tags/${tag}` }).catch((error: unknown) => {
				if (error instanceof RepositoryReadError && error.httpStatus === 422) {
					return undefined
				}
				throw error
			}),
		readCommitSubject: async (repository, commitSha) => {
			// the git commit read returns the message without the diff that the commits read includes
			const commitPath = `${toRepositoryPath(repository)}/git/commits/${toGitSha(commitSha)}`
			return toCommitSubject((await readJson<{ message: string }>(commitPath)).message)
		},
		listTree: (repository, commitSha) =>
			listGitHubTree({ readJson, repositoryPath: toRepositoryPath(repository), commitSha: toGitSha(commitSha) }),
		readFiles: (repository, commitSha, paths) => readFiles({ fetchUrl, repository, ref: toGitSha(commitSha), paths }),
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
			const textByPath = await readFiles({ repository, fetchUrl, ref: toGitSha(sha), paths: [path] })
			const text = textByPath.get(path)
			return text ? { text, committedAt: commit.committer?.date ?? null } : undefined
		},
		readFileAtTag: async (repository, tag, path) => {
			// GitHub resolves the tag in the request for the file
			const textByPath = await readFiles({ fetchUrl, repository, ref: tag, paths: [path] })
			return textByPath.get(path)
		},
		readTags: async (repository, page) => {
			if (!Number.isSafeInteger(page) || page < 1) {
				throw new RepositoryReadError("failed", "Invalid tag page")
			}
			return readJson(`${toRepositoryPath(repository)}/tags?per_page=100&page=${page}`)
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

// the api path of a repository, from an owner and a name checked before they enter it
function toRepositoryPath(repository: RepositoryName): string {
	if (!isGitHubRepositoryName(repository)) {
		const repositoryLabel = `${repository.githubOwner}/${repository.githubName}`
		throw new RepositoryReadError("notGitHubRepositoryUrl", `not a GitHub repository: ${repositoryLabel}`)
	}
	return `/repos/${repository.githubOwner}/${repository.githubName}`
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

	return readRefCommit({ fetchUrl, repository, ref: repository.defaultBranch })
}

type ReadRefCommitOptions = { fetchUrl: FetchUrl; repository: RepositoryName; ref: string }

// read the SHA of a branch or a tag as text and check it. a name may hold a slash, so it is encoded whole
async function readRefCommit({ fetchUrl, repository, ref }: ReadRefCommitOptions): Promise<string> {
	const commitPath = `${toRepositoryPath(repository)}/commits/${encodeURIComponent(ref)}`
	const response = await requestGitHub({ fetchUrl, path: commitPath, accept: "application/vnd.github.sha" })
	await checkGitHubStatus(response, commitPath)
	return toGitSha((await response.text()).trim())
}

// a few small files at a commit or a tag by path, each read raw. a path or a tag GitHub does not find is left out
async function readFiles({
	fetchUrl,
	repository,
	ref,
	paths,
}: {
	fetchUrl: FetchUrl
	repository: RepositoryName
	// a commit SHA that the caller checked, or a tag's name
	ref: string
	paths: string[]
}): Promise<Map<string, string>> {
	// check the repository once before any request. a tag's name may hold a slash, so the ref is encoded whole
	const contentsPath = `${toRepositoryPath(repository)}/contents`
	const refQuery = `ref=${encodeURIComponent(ref)}`
	const filePaths = paths.map((path) => ({ path, filePath: `${contentsPath}/${toEncodedFilePath(path)}?${refQuery}` }))
	const fileTexts = await runWithConcurrency(filePaths, MAX_CONCURRENT_FILE_READS, async ({ filePath }) => {
		// read the file, skipping one that is missing at this commit or tag
		const response = await requestGitHub({ fetchUrl, path: filePath, accept: "application/vnd.github.raw" })
		if (response.status === 404) {
			await response.body?.cancel()
			return undefined
		}

		// any other failure stops the read, and a found file is read up to the byte limit
		await checkGitHubStatus(response, filePath)
		return readLimitedBody(response, filePath)
	})

	// collect each file found, in the order asked for
	return new Map(
		filePaths.flatMap(({ path }, index) => {
			const fileText = fileTexts[index]
			return fileText === undefined ? [] : [[path, fileText]]
		}),
	)
}

// how many of the requested files are read from GitHub at once
const MAX_CONCURRENT_FILE_READS = 4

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
	const archivePath = `${toRepositoryPath(repository)}/tarball/${toGitSha(commitSha)}`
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
			// store the tagged page
			setNewestEntry({ entries: publicPages, maxEntries: 32, key: path, value: { tag, rows: structuredClone(rows) } })
		}
	}
	return rows
}
