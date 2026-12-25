// a commit's tree listed through GitHub's api. a recursive listing that GitHub cuts short is read folder by folder, and
// the finished folder walk is stored for a few minutes because the repository picker, its save, and the read each list
// the same commit

import { gunzipSync, gzipSync } from "node:zlib"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { RepositoryReadError, type RepositoryTreeEntry, toGitSha } from "./repositoryReader"

// the fields of a tree listing the reader keeps
type GitHubTree = { truncated: boolean; tree: { path: string; type: string; sha: string; size?: number }[] }

// a folder to read, and the path its entries start with
type UnreadFolder = { treeSha: string; folderPath: string }

// the json reader, the repository's api path, and the checked commit SHA
export type ListGitHubTreeOptions = {
	readJson: <Json>(path: string) => Promise<Json>
	repositoryPath: string
	commitSha: string
}

// A truncated tree can point to the same subtree under thousands of different names.
const MAX_TREE_REQUESTS = 100
const MAX_TREE_ENTRIES = 200_000
const TREE_TIMEOUT_MS = 60_000

// how many folders are read from GitHub at once
const FOLDER_READ_CONCURRENCY = 8

// how long a finished folder walk is stored, and the largest one stored, in its encrypted characters
const STORED_TREE_TTL_MS = 10 * MINUTE_MS
const MAX_STORED_TREE_LENGTH = 4_000_000

/**
 * Lists every blob of a commit's tree.
 */
export async function listGitHubTree({
	readJson,
	repositoryPath,
	commitSha,
}: ListGitHubTreeOptions): Promise<RepositoryTreeEntry[]> {
	// a folder walk stored for this commit needs no request
	const storedTreeKey = `github-tree:${repositoryPath}:${commitSha}`
	const storedTreeEntries = await readStoredTree(storedTreeKey)
	if (storedTreeEntries) {
		return storedTreeEntries
	}

	// a whole listing is the blobs of the recursive read
	const treesPath = `${repositoryPath}/git/trees`
	const recursiveTree = await readJson<GitHubTree>(`${treesPath}/${commitSha}?recursive=1`)
	if (!recursiveTree.truncated) {
		// A complete listing has the same entry limit as a folder walk. The measure checks total blob bytes.
		if (recursiveTree.tree.length > MAX_TREE_ENTRIES) {
			throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection entry limit")
		}
		return toTreeEntries({ githubTree: recursiveTree, folderPath: "" }).treeEntries
	}

	// read a listing cut short folder by folder, and store it for the next read of this commit
	const treeEntries = await walkFolders((treeSha) => readJson<GitHubTree>(`${treesPath}/${treeSha}`), commitSha)
	await storeTree(storedTreeKey, treeEntries)
	return treeEntries
}

// every blob of a tree, read one level of folders at a time without recursion. each folder is one request
async function walkFolders(
	readTree: (treeSha: string) => Promise<GitHubTree>,
	commitSha: string,
): Promise<RepositoryTreeEntry[]> {
	// the reads by tree SHA, so each path that refers to one subtree shares its read
	const folderTreeReads = new Map<string, Promise<GitHubTree>>()
	const deadline = Date.now() + TREE_TIMEOUT_MS
	function readFolder(treeSha: string): Promise<GitHubTree> {
		// return the read under way or finished
		const startedRead = folderTreeReads.get(treeSha)
		if (startedRead) {
			return startedRead
		}

		// limit the requests and the time, then start and remember the read
		if (folderTreeReads.size >= MAX_TREE_REQUESTS || Date.now() >= deadline) {
			throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection request limit")
		}
		const folderTreeRead = readTree(toGitSha(treeSha))
		folderTreeReads.set(treeSha, folderTreeRead)
		return folderTreeRead
	}

	// read each level's folders together, then the folders they hold, until none is left
	const treeEntriesByFolder: RepositoryTreeEntry[][] = []
	let entryCount = 0
	let unreadFolders: UnreadFolder[] = [{ treeSha: commitSha, folderPath: "" }]
	while (unreadFolders.length > 0) {
		const levelFolders = unreadFolders
		const subfoldersByFolder: UnreadFolder[][] = []
		const folderTrees = await runWithConcurrency(levelFolders, FOLDER_READ_CONCURRENCY, async ({ treeSha }) =>
			readFolder(treeSha),
		).catch((error) => {
			// folders that failed together report the first failure, which keeps its reason
			throw error instanceof AggregateError ? error.errors[0] : error
		})

		// keep each folder's blobs and queue the folders it holds
		for (const [i, { folderPath }] of levelFolders.entries()) {
			const folderTree = folderTrees[i] as GitHubTree
			entryCount += folderTree.tree.length
			if (entryCount > MAX_TREE_ENTRIES) {
				throw new RepositoryReadError("failed", "GitHub tree exceeded the inspection entry limit")
			}
			// a folder too large for even its own listing cannot be read whole
			if (folderTree.truncated) {
				throw new RepositoryReadError("failed", `GitHub cut short the listing of ${folderPath || "the root"}`)
			}

			const { treeEntries, subfolders } = toTreeEntries({ githubTree: folderTree, folderPath })
			treeEntriesByFolder.push(treeEntries)
			subfoldersByFolder.push(subfolders)
		}
		unreadFolders = subfoldersByFolder.flat()
	}
	return treeEntriesByFolder.flat()
}

// a listing's blobs with their full paths, and its folders to read next. a submodule is neither, so it is skipped
function toTreeEntries({ githubTree, folderPath }: { githubTree: GitHubTree; folderPath: string }): {
	treeEntries: RepositoryTreeEntry[]
	subfolders: UnreadFolder[]
} {
	// sort the listing's entries into blobs and folders
	const treeEntries: RepositoryTreeEntry[] = []
	const subfolders: UnreadFolder[] = []
	for (const githubTreeEntry of githubTree.tree) {
		// keep a blob with its full path
		const fullPath = `${folderPath}${githubTreeEntry.path}`
		if (githubTreeEntry.type === "blob") {
			treeEntries.push({ path: fullPath, size: githubTreeEntry.size ?? 0 })
		}

		// queue a folder with the path its entries start with
		if (githubTreeEntry.type === "tree") {
			subfolders.push({ treeSha: githubTreeEntry.sha, folderPath: `${fullPath}/` })
		}
	}
	return { treeEntries, subfolders }
}

// the stored folder walk, or null if none is stored or it cannot be opened
async function readStoredTree(storedTreeKey: string): Promise<RepositoryTreeEntry[] | null> {
	const storedTree = await readRedisJson<string>(storedTreeKey)
	if (!storedTree) {
		return null
	}

	// a tree encrypted with a key that is no longer in use is read from GitHub again
	try {
		const compressedTree = decryptPrivateBytes(Buffer.from(storedTree, "base64"))
		return JSON.parse(gunzipSync(compressedTree).toString()) as RepositoryTreeEntry[]
	} catch {
		return null
	}
}

// store a finished folder walk encrypted, because a private repository's paths are private. a failure costs the next
// read its walk alone
async function storeTree(storedTreeKey: string, treeEntries: RepositoryTreeEntry[]): Promise<void> {
	try {
		const encryptedTree = encryptPrivateBytes(gzipSync(JSON.stringify(treeEntries)))
		const storedTree = Buffer.from(encryptedTree).toString("base64")

		// store a walk that is not over the length limit
		if (storedTree.length <= MAX_STORED_TREE_LENGTH) {
			await saveRedisJson({ key: storedTreeKey, value: storedTree, ttlMs: STORED_TREE_TTL_MS })
		}
	} catch (error) {
		reportError(error, "inspection", { step: "store-tree" })
	}
}
