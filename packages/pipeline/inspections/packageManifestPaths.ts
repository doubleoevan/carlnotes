// the manifests that declare a source file's packages: package.json for JavaScript and TypeScript, and go.mod for Go
import { posix } from "node:path"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { isGoPath } from "./goModules"

type PackageManifestName = "package.json" | "go.mod"

/**
 * Checks whether a path names a manifest that Tech Stack reads packages from.
 */
export function isPackageManifestPath(path: string): boolean {
	return /(?:^|\/)(?:package\.json|go\.mod)$/.test(path)
}

/**
 * Returns the manifest of a source file's language, or undefined for a language that Tech Stack does not read.
 */
export function toPackageManifestName(filePath: string): PackageManifestName | undefined {
	if (/\.[cm]?[jt]sx?$/.test(filePath)) {
		return "package.json"
	}
	return isGoPath(filePath) ? "go.mod" : undefined
}

/**
 * Finds the manifest that a source file belongs to in the file's own folder or the nearest folder above.
 */
export function findPackageManifestPath(filePath: string, manifestPaths: ReadonlySet<string>): string | undefined {
	const manifestName = toPackageManifestName(filePath)
	if (!manifestName) {
		return undefined
	}

	// use the nearest folder with a manifest of the file's language if any folder has that manifest
	const manifestPath = posix.join(workspaceForFile(manifestPaths, filePath), manifestName)
	return manifestPaths.has(manifestPath) ? manifestPath : undefined
}

/**
 * Finds the folder of the nearest manifest, `go.mod` for a Go file. An invalid manifest is a boundary too.
 */
export function workspaceForFile(files: ReadonlySet<string> | ReadonlyMap<string, string>, path: string): string {
	const manifestName = isGoPath(path) ? "go.mod" : "package.json"
	const folderChain = listFolderChain(posix.dirname(path))
	return folderChain.find((folder) => files.has(posix.join(folder, manifestName))) ?? "."
}

/**
 * Lists a folder and each folder above it, the folder itself first and the repository root last.
 */
export function listFolderChain(folder: string): string[] {
	const folderChain = [folder]
	while (folder !== ".") {
		folder = posix.dirname(folder)
		folderChain.push(folder)
	}
	return folderChain
}

/**
 * Returns the root manifests that the selected files read, so a picked folder keeps the packages that it inherits.
 */
export function findRootManifestPaths(
	selectedPaths: string[],
	treeEntries: { path: string; size: number }[],
): PackageManifestName[] {
	const manifestPaths = new Set(treeEntries.map(({ path }) => path).filter(isPackageManifestPath))
	const rootManifestNames = new Set<PackageManifestName>()

	// a script always needs the root package.json. a Go file needs the root go.mod only if that go.mod governs the file
	for (const selectedPath of selectedPaths) {
		const manifestName = toPackageManifestName(selectedPath)
		if (manifestName === "package.json") {
			rootManifestNames.add(manifestName)
		} else if (manifestName && findPackageManifestPath(selectedPath, manifestPaths) === manifestName) {
			rootManifestNames.add(manifestName)
		}
	}

	// keep the root manifests that the tree holds at a size that an Inspection reads
	return [...rootManifestNames].filter((manifestName) =>
		treeEntries.some(({ path, size }) => path === manifestName && size <= INSPECTABLE_FILE_SIZE_LIMIT_BYTES),
	)
}
