// the folder walk of a tree GitHub cuts short: how many folders it reads at once, its failure, and its stored copy
import { afterEach, beforeEach, expect, test } from "bun:test"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { listGitHubTree } from "./githubRepositoryTree"
import { RepositoryReadError } from "./repositoryReader"

// put back the keys and the Redis client after each test
const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS"])
beforeEach(() => {
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 9).toString("base64")}`
})
afterEach(() => {
	restoreEnvSettings()
	restoreRedisClient()
})

// a tree SHA from a number, and a tree of twenty folders with one file each, which GitHub cuts short
const toSha = (treeNumber: number): string => treeNumber.toString(16).padStart(40, "0")
const FOLDER_COUNT = 20
function toTree(path: string): unknown {
	// the recursive listing is cut short, the root holds the folders, and each folder holds one file
	if (path.endsWith("?recursive=1")) {
		return { truncated: true, tree: [] }
	}
	return path.endsWith(toSha(1))
		? {
				truncated: false,
				tree: Array.from({ length: FOLDER_COUNT }, (_, i) => ({ path: `folder${i}`, type: "tree", sha: toSha(i + 2) })),
			}
		: { truncated: false, tree: [{ path: "index.ts", type: "blob", sha: toSha(99), size: 7 }] }
}

test("a walk reads eight folders at once in order, and its stored copy is encrypted and needs no request", async () => {
	// count the requests, and the ones under way at once
	const storedValueByKey = stubRedisClient()
	let requestCount = 0
	let runningCount = 0
	let peakRunningCount = 0

	// read one folder, and count it while it runs
	const readJson = async <Json>(path: string): Promise<Json> => {
		requestCount++
		peakRunningCount = Math.max(peakRunningCount, ++runningCount)
		await Bun.sleep(1)
		runningCount--
		return toTree(path) as Json
	}

	// the walk lists every folder's file in the folders' order
	const listTreeOptions = { readJson, repositoryPath: "/repos/acme/shop", commitSha: toSha(1) }
	const treeEntries = await listGitHubTree(listTreeOptions)
	expect(treeEntries).toEqual(
		Array.from({ length: FOLDER_COUNT }, (_, i) => ({ path: `folder${i}/index.ts`, size: 7 })),
	)
	expect({ requestCount, peakRunningCount }).toEqual({ requestCount: FOLDER_COUNT + 2, peakRunningCount: 8 })

	// a second list returns the same entries with no request, and the stored copy shows no path
	expect(await listGitHubTree(listTreeOptions)).toEqual(treeEntries)
	expect(requestCount).toBe(FOLDER_COUNT + 2)
	expect([...storedValueByKey.values()].join()).not.toContain("folder1")
})

test("folders that fail together throw the first failure with its reason", async () => {
	stubRedisClient()
	const readJson = async <Json>(path: string): Promise<Json> => {
		// the root lists its folders, and every folder's own read fails
		if (path.endsWith("?recursive=1") || path.endsWith(toSha(1))) {
			return toTree(path) as Json
		}
		throw new RepositoryReadError("failed", `failed ${path}`)
	}
	const listing = listGitHubTree({ readJson, repositoryPath: "/repos/acme/shop", commitSha: toSha(1) })
	await expect(listing).rejects.toThrow(/^failed \/repos\/acme\/shop\/git\/trees\//)
})
