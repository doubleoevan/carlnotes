import { expect, test } from "bun:test"
import { readPackageMetadata, selectPackageMetadata } from "./pinnedPackageChangeRead"
import { RepositoryReadError } from "./repositoryReader"

test("workspace metadata respects the total read limit and marks omitted locks", () => {
	// Each lock fits alone. Together they exceed the aggregate limit.
	const workspacePaths = Array.from({ length: 28 }, (_, index) => `apps/${index}`)
	const manifests = new Map(workspacePaths.map((workspace) => [`${workspace}/package.json`, "{}"]))
	const entries = workspacePaths.map((workspace) => ({ path: `${workspace}/package-lock.json`, size: 1_900_000 }))
	entries.push({ path: "package.json", size: 120_000 }, { path: ".nvmrc", size: 3 })
	// select files within the metadata budget
	const { paths, packageMetadataGaps } = selectPackageMetadata(entries, manifests, true)
	expect(packageMetadataGaps.length).toBeGreaterThan(0)
	expect(paths[0]).toBe("package.json")
	// check the boundary paths and count
	expect(paths.at(-1)).toBe(".nvmrc")
	expect(paths).toHaveLength(28)
	expect(selectPackageMetadata(entries.slice(0, 1), manifests, false).packageMetadataGaps).toEqual([])
})

test("a temporary failure keeps metadata on both sides, but losing repository access stops the read", async () => {
	// only the middle workspace loses its lockfile
	const repository = { githubOwner: "example", githubName: "demo" }
	const paths = [".bun-version", "app/package-lock.json", "ui/package-lock.json"]
	const reader = {
		readFiles: async (_: unknown, _sha: string, files: string[]) => {
			// simulate a read of the requested path
			const path = files[0] ?? ""
			if (path === "app/package-lock.json") {
				throw new RepositoryReadError("failed", "upstream error", 503)
			}
			// return the available metadata
			return new Map([[path, "ok"]])
		},
	}
	// keep both files surrounding the failure
	const packageCoverageGaps: { packageCoverageReason: string; filePath?: string }[] = []
	expect([...(await readPackageMetadata(reader, repository, "abc", paths, packageCoverageGaps)).keys()]).toEqual([
		".bun-version",
		"ui/package-lock.json",
	])
	expect(packageCoverageGaps).toMatchObject([{ filePath: "app/package-lock.json" }])

	// losing the grant still stops the read
	const revoked = {
		readFiles: async () => {
			throw new RepositoryReadError("notFound", "access lost")
		},
	}
	await expect(readPackageMetadata(revoked, repository, "abc", paths, [])).rejects.toThrow("access lost")
})

test("a dropped connection affects only its file, while cancellation still stops the read", async () => {
	// simulate a transport error with no HTTP response
	const repository = { githubOwner: "example", githubName: "demo" }
	const packageCoverageGaps: { packageCoverageReason: string; filePath?: string }[] = []
	const reader = {
		readFiles: async (_: unknown, _sha: string, files: string[]) => {
			if (files.includes(".nvmrc")) {
				throw new TypeError("fetch failed", {
					cause: Object.assign(new Error("connection lost"), { code: "ECONNRESET" }),
				})
			}
			return new Map([["bun.lock", "ok"]])
		},
	}
	const files = await readPackageMetadata(reader, repository, "abc", [".nvmrc", "bun.lock"], packageCoverageGaps)
	expect(files.get("bun.lock")).toBe("ok")
	expect(packageCoverageGaps).toEqual([
		{ filePath: ".nvmrc", packageCoverageReason: "The connection to GitHub failed while reading this file." },
	])

	// no further requests or partial publication after cancellation
	const cancelled = {
		readFiles: async () => {
			throw new DOMException("cancelled", "AbortError")
		},
	}
	await expect(readPackageMetadata(cancelled, repository, "abc", [".nvmrc"], [])).rejects.toThrow("cancelled")
})

test("a full selected snapshot leaves no additional bytes for a workspace lock", () => {
	const files = Array.from({ length: 250 }, (_, i) => ({ path: `src/${i}.ts`, size: 200_000 }))
	const snapshot = new Map(files.map(({ path }) => [path, "source"]))
	const selection = selectPackageMetadata([...files, { path: "package-lock.json", size: 31 }], snapshot, false)
	expect(selection.paths).toEqual([])
	expect(selection.packageMetadataGaps).toMatchObject([{ filePath: "package-lock.json" }])
})
