// the one boundary to a repository's bytes. the GitHub reader reads a public repository through GitHub's REST api, the
// fixture reader reads a folder with no network, and nothing outside a reader knows where the bytes come from

// a repository as a read names it: its GitHub owner and name as last read
export type RepositoryName = { githubOwner: string; githubName: string }

// a repository's metadata as GitHub returns it, after any rename's redirect
export type RepositoryMetadata = RepositoryName & {
	githubRepositoryId: number
	defaultBranch: string
	// "public", "private", or "internal" as GitHub names it
	visibility: string
	isArchived: boolean
	homepage: string | null
	description: string | null
}

// one blob of a tree: its repository-relative path and its size in bytes
export type RepositoryTreeEntry = {
	path: string
	size: number
	linguistExcluded?: boolean
	isAttributeScopeMissing?: boolean
	// set for a file of a .NET project that only its project file shows to be a test
	isTestProject?: boolean
}

// one release, with its body as text
export type RepositoryRelease = { tagName: string; name: string | null; publishedAt: string | null; body: string }

// why a read failed: the url names no repository on github.com, the repository is not found to the reader, which
// reads a private one as a deleted one, the reader has no token, a redirect names a host the reader does not follow,
// or any other failure
export type RepositoryReadFailure =
	| "notGitHubRepositoryUrl"
	| "notFound"
	| "missingToken"
	| "redirectRefused"
	| "failed"

// the longest commit subject kept. GitHub's own lists cut a subject at 72 characters
const MAX_COMMIT_SUBJECT_CHARS = 200

/**
 * Returns the first line of a commit's message, limited to 200 characters, or null for an empty message.
 */
export function toCommitSubject(commitMessage: string): string | null {
	const [firstLine = ""] = commitMessage.trim().split("\n")
	const commitSubject = firstLine.trim()
	return commitSubject ? commitSubject.slice(0, MAX_COMMIT_SUBJECT_CHARS) : null
}

/**
 * Checks that a path that an upstream author wrote stays inside the author's repository.
 */
export function isRepositoryPath(writtenPath: string): boolean {
	return writtenPath.split("/").every((pathPart) => /^[\w.-]+$/.test(pathPart) && pathPart !== "." && pathPart !== "..")
}

/**
 * Reads a commit's subject, or returns null if the read fails, because a commit without its subject only shows
 * no tooltip.
 */
export async function readCommitSubjectOrNull({
	reader,
	repository,
	commitSha,
}: {
	reader: RepositoryReader
	repository: RepositoryName
	commitSha: string
}): Promise<string | null> {
	// a failed read returns no subject instead of failing the pin
	try {
		return await reader.readCommitSubject(repository, commitSha)
	} catch {
		return null
	}
}

// a failed read, with its reason
export class RepositoryReadError extends Error {
	readonly failure: RepositoryReadFailure

	constructor(
		failure: RepositoryReadFailure,
		message: string,
		readonly httpStatus?: number,
	) {
		super(message)
		this.name = "RepositoryReadError"
		this.failure = failure
	}
}

// the reads every repository reader serves
export type RepositoryReader = {
	installedRepositoryId?: number
	compareCommits?(
		repository: RepositoryName,
		base: string,
		head: string,
	): Promise<{ isAncestor: boolean; commitCount: number }>
	// the repository's metadata by a url on github.com, following a rename's redirect
	readRepository(url: string): Promise<RepositoryMetadata>
	// the repository's metadata by GitHub's repository id, which a rename or a transfer keeps
	readRepositoryById(githubRepositoryId: number): Promise<RepositoryMetadata>
	// the default branch's commit SHA
	readDefaultBranchCommit(repository: RepositoryName & { defaultBranch: string }): Promise<string>
	// the first line of a commit's message, git's subject, or null for a reader that keeps no messages
	readCommitSubject(repository: RepositoryName, commitSha: string): Promise<string | null>
	// every blob's path and size at a commit, read folder by folder if GitHub cuts the listing short
	listTree(repository: RepositoryName, commitSha: string): Promise<RepositoryTreeEntry[]>
	// a few small files at a commit by path, such as the workspace manifests. a missing file is left out
	readFiles(repository: RepositoryName, commitSha: string, paths: string[]): Promise<Map<string, string>>
	// the archive at a commit as a gzipped tar stream
	readArchive(repository: RepositoryName, commitSha: string): Promise<ReadableStream<Uint8Array>>
	// the latest releases, newest first
	readMaintenanceDate?(repository: RepositoryName): Promise<string | undefined>
	readChangelog?(
		repository: RepositoryName,
		tag: string,
		path: string,
	): Promise<{ text: string; committedAt: string | null } | undefined>
	// a file's text at a tag, in one request. a missing tag and a missing file both return nothing
	readFileAtTag?(repository: RepositoryName, tag: string, path: string): Promise<string | undefined>
	// the commit that a tag names, or undefined if the repository has no such tag
	readTagCommit?(repository: RepositoryName, tag: string): Promise<string | undefined>
	readTags?(repository: RepositoryName, page: number): Promise<{ name: string; commit: { sha: string } }[]>
	readReleases(repository: RepositoryName, limit: number, page?: number): Promise<RepositoryRelease[]>
}

// a commit's or a tree's SHA is 40 hex characters
const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i

/**
 * Returns the SHA of a commit or a tree, checked before it enters a request path.
 */
export function toGitSha(gitSha: string): string {
	if (!GIT_SHA_PATTERN.test(gitSha)) {
		throw new RepositoryReadError("failed", `not a Git SHA: ${gitSha}`)
	}
	return gitSha
}
