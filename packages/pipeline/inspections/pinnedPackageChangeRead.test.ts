import { expect, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { listOversizedManifestsAbove, readPackageMetadata, selectPackageMetadata } from "./pinnedPackageChangeRead"
import { RepositoryReadError } from "./repositoryReader"

test("workspace metadata respects the total read limit and marks omitted locks", () => {
	// each lock fits alone. together they exceed the aggregate limit by two locks
	const fittingLockCount = Math.floor((INSPECTION_SIZE_LIMIT_BYTES - 120_000) / 1_900_000)
	const workspacePaths = Array.from({ length: fittingLockCount + 2 }, (_, index) => `apps/${index}`)
	const manifests = new Map(workspacePaths.map((workspace) => [`${workspace}/package.json`, "{}"]))
	const entries = workspacePaths.map((workspace) => ({ path: `${workspace}/package-lock.json`, size: 1_900_000 }))
	entries.push({ path: "package.json", size: 120_000 }, { path: ".nvmrc", size: 3 })
	// select files within the metadata budget
	const { paths, packageMetadataGaps } = selectPackageMetadata(entries, manifests, ["package.json"])
	expect(packageMetadataGaps).toHaveLength(2)
	expect(paths[0]).toBe("package.json")
	// check the boundary paths and count: the root manifest, the locks that fit and the runtime file
	expect(paths.at(-1)).toBe(".nvmrc")
	expect(paths).toHaveLength(fittingLockCount + 2)
	expect(selectPackageMetadata(entries.slice(0, 1), manifests, []).packageMetadataGaps).toEqual([])
})

test("a manifest over the size limit counts only in a selected file's folder or above it", () => {
	const manifestPaths = ["Shop.csproj", "src/Api/Api.csproj", "src/Jobs/Jobs.csproj", "src/Api/Views/Views.csproj"]
	const treeEntries = [
		...manifestPaths.map((path) => ({ path, size: 201_000 })),
		{ path: "src/Api/Models/Models.csproj", size: 200 },
	]
	expect(listOversizedManifestsAbove(["src/Api/Models/Order.cs"], treeEntries)).toEqual([
		"Shop.csproj",
		"src/Api/Api.csproj",
	])

	// ten thousand large manifests beside forty thousand files take no more than one look each
	const manyEntries = Array.from({ length: 10_000 }, (_, i) => ({ path: `old/p${i}/p${i}.csproj`, size: 201_000 }))
	const manyPaths = Array.from({ length: 40_000 }, (_, i) => `src/folder${i % 100}/File${i}.cs`)
	const startedAtMs = performance.now()
	expect(listOversizedManifestsAbove(manyPaths, manyEntries)).toEqual([])
	expect(performance.now() - startedAtMs).toBeLessThan(1_000)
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
	// expect both files around the failure, and an empty text for the unread lockfile
	const packageCoverageGaps: { packageCoverageReason: string; filePath?: string }[] = []
	expect(Object.fromEntries(await readPackageMetadata(reader, repository, "abc", paths, packageCoverageGaps))).toEqual({
		".bun-version": "ok",
		"ui/package-lock.json": "ok",
		"app/package-lock.json": "",
	})
	expect(packageCoverageGaps).toMatchObject([{ filePath: "app/package-lock.json" }])

	// give an unread composer.lock an empty text, so its project takes no version from a lock in a folder above
	const lockPaths = ["composer.lock", "apps/shop/composer.lock"]
	const composerGaps = [{ filePath: "apps/api/composer.lock", packageCoverageReason: "The file exceeds the limit." }]
	const lockReader = {
		readFiles: async (_: unknown, _sha: string, files: string[]) =>
			new Map(files.filter((path) => path === "composer.lock").map((path) => [path, "{}"])),
	}
	expect(Object.fromEntries(await readPackageMetadata(lockReader, repository, "abc", lockPaths, composerGaps))).toEqual(
		{
			"composer.lock": "{}",
			"apps/api/composer.lock": "",
			"apps/shop/composer.lock": "",
		},
	)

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
	// fill the inspection size limit with files of the largest size that a read keeps
	const fileCount = INSPECTION_SIZE_LIMIT_BYTES / 200_000
	const files = Array.from({ length: fileCount }, (_, i) => ({ path: `src/${i}.ts`, size: 200_000 }))
	files[0] = { path: "package.json", size: 200_000 }

	// leave the lock out and record its gap
	const snapshot = new Map(files.map(({ path }) => [path, "source"]))
	const selection = selectPackageMetadata([...files, { path: "package-lock.json", size: 31 }], snapshot, [])
	expect(selection.paths).toEqual([])
	expect(selection.packageMetadataGaps).toMatchObject([{ filePath: "package-lock.json" }])
})

test("each ecosystem reads the metadata beside its own manifests", () => {
	// a Go service beside an npm app. the root has the metadata files of both ecosystems
	const metadataPaths = [
		"go.sum",
		"go.work",
		"go.work.sum",
		"package-lock.json",
		".nvmrc",
		"gateway/go.sum",
		"web/go.sum",
		"web/package-lock.json",
	]
	const entries = metadataPaths.map((path) => ({ path, size: 10 }))
	const toPaths = (selectedPaths: string[], rootManifestPaths: string[] = []): string[] =>
		selectPackageMetadata(entries, new Map(selectedPaths.map((path) => [path, ""])), rootManifestPaths).paths

	// a Go selection reads no npm lockfile. an npm selection reads no go.sum
	expect(toPaths(["gateway/go.mod"])).toEqual(["go.sum", "go.work", "go.work.sum", "gateway/go.sum"])
	expect(toPaths(["web/package.json"])).toEqual(["package-lock.json", ".nvmrc", "web/package-lock.json"])
	expect(toPaths(["go.work", "go.mod"])).toEqual(["go.sum", "go.work.sum"])

	// an inherited go.mod is read before the sums that confirm it
	expect(toPaths(["cmd/main.go"], ["go.mod"])).toEqual(["go.mod", "go.sum", "go.work", "go.work.sum"])
})

test("a Cargo package reads the lock and the toolchain file beside its manifest and beside its workspace root", () => {
	// a Cargo workspace in a folder beside an npm app. a lock also lies in a folder that has no Cargo manifest
	const metadataPaths = [
		"rust-toolchain.toml",
		"services/Cargo.toml",
		"services/Cargo.lock",
		"services/rust-toolchain",
		"web/package-lock.json",
		"web/Cargo.lock",
	]
	const entries = metadataPaths.map((path) => ({ path, size: 10 }))
	const toSelection = (
		selectedPaths: string[],
		rootManifestPaths: string[] = [],
		treeEntries = entries,
	): ReturnType<typeof selectPackageMetadata> =>
		selectPackageMetadata(treeEntries, new Map(selectedPaths.map((path) => [path, ""])), rootManifestPaths)

	// a selected workspace root reads its own lock and toolchain files, and the toolchain file of the repository root
	expect(toSelection(["services/Cargo.toml", "services/api/Cargo.toml"]).paths).toEqual([
		"rust-toolchain.toml",
		"services/Cargo.lock",
		"services/rust-toolchain",
	])

	// a picked member inherits the workspace root, which is read before the lock beside it
	expect(toSelection(["services/api/Cargo.toml", "services/api/src/main.rs"], ["services/Cargo.toml"]).paths).toEqual([
		"services/Cargo.toml",
		"rust-toolchain.toml",
		"services/Cargo.lock",
		"services/rust-toolchain",
	])

	// an npm selection reads no Cargo file, and a lock beside no Cargo manifest is never read
	expect(toSelection(["web/package.json"]).paths).toEqual(["web/package-lock.json"])
	expect(toSelection(["services/Cargo.toml", "web/package.json"]).paths).not.toContain("web/Cargo.lock")

	// a lock at the metadata size limit is left out with a gap, and the toolchain files are still read
	const largeLockEntries = entries.map((entry) =>
		entry.path === "services/Cargo.lock" ? { ...entry, size: 2_000_000 } : entry,
	)
	const largeLockSelection = toSelection(["services/Cargo.toml"], [], largeLockEntries)
	expect(largeLockSelection.paths).toEqual(["rust-toolchain.toml", "services/rust-toolchain"])
	expect(largeLockSelection.packageMetadataGaps).toEqual([
		{ filePath: "services/Cargo.lock", packageCoverageReason: "The file exceeds the metadata size limit." },
	])
})
