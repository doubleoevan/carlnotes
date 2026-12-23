// Resolve declarations within the nearest workspace of the same ecosystem.
import { posix } from "node:path"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { isGoPath } from "./goModules"
import { sharedExclusion } from "./inspectionFileRules"
import type { RepositoryTreeEntry } from "./repositoryReader"

type PackageManifestName = "package.json" | "go.mod" | "pyproject.toml" | "Cargo.toml"

export const pythonLockfileNames = ["uv.lock", "poetry.lock", "Pipfile.lock"]

// The files that name a Rust toolchain. rustup reads the first one if a folder holds both.
export const rustToolchainFileNames = ["rust-toolchain", "rust-toolchain.toml"]

// Keep conventional constraints available for -c includes without treating them as direct dependencies.
export function isPythonConstraints(path: string): boolean {
	return /(?:^|\/)constraints(?:[-_.][^/]+)?\.(?:txt|in)$/.test(path)
}

export function isPythonManifest(path: string): boolean {
	return (
		!isPythonConstraints(path) &&
		/(?:^|\/)(?:pyproject\.toml|Pipfile|requirements(?:[-_.][^/]+)?\.(?:txt|in)|requirements\/[^/]+\.(?:txt|in))$/.test(
			path,
		)
	)
}

// Retain constraint files as evidence even when they declare no direct dependency.
export function isPythonDeclarationFile(path: string): boolean {
	return isPythonConstraints(path) || isPythonManifest(path)
}

export function isPythonPackageFile(path: string): boolean {
	return isPythonDeclarationFile(path) || pythonLockfileNames.includes(posix.basename(path))
}

/** Associate requirements in a requirements directory with the containing project. */
export function pythonProjectDirectory(path: string): string {
	const folder = posix.dirname(path)
	return posix.basename(folder) === "requirements" && /\.(?:txt|in)$/.test(path) ? posix.dirname(folder) : folder
}

/** Index all declarations once so each source file visits only its ancestors. */
export function pythonManifestPathsByProject(paths: Iterable<string>): Map<string, string[]> {
	return Map.groupBy([...paths].filter(isPythonManifest), pythonProjectDirectory)
}

/**
 * Returns the declarations of the closest Python project that contains this file.
 */
export function findPythonManifestPaths(path: string, projects: ReadonlyMap<string, string[]>): string[] {
	if (!/\.py$/i.test(path)) {
		return []
	}
	// Never borrow from siblings or walk past an unreadable manifest.
	for (const folder of listFolderChain(posix.dirname(path))) {
		const declarations = projects.get(folder)
		if (declarations) {
			return declarations
		}
	}
	return []
}

/**
 * Checks whether a path names a manifest that Tech Stack reads packages from.
 */
export function isPackageManifestPath(path: string): boolean {
	return isPythonManifest(path) || /(?:^|\/)(?:package\.json|go\.mod|Cargo\.toml)$/.test(path)
}

/**
 * Checks whether a path names a Cargo manifest.
 */
export function isCargoManifest(path: string): boolean {
	return /(?:^|\/)Cargo\.toml$/.test(path)
}

/**
 * Checks whether a path names a Rust source file.
 */
export function isRustPath(path: string): boolean {
	return /\.rs$/i.test(path)
}

/**
 * Returns the manifest of a source file's language, or undefined for a language that Tech Stack does not read.
 */
export function toPackageManifestName(filePath: string): PackageManifestName | undefined {
	if (/\.[cm]?[jt]sx?$/.test(filePath)) {
		return "package.json"
	}
	// Apply the Python project search to source modules.
	if (/\.py$/i.test(filePath)) {
		return "pyproject.toml"
	}
	if (isRustPath(filePath)) {
		return "Cargo.toml"
	}
	return isGoPath(filePath) ? "go.mod" : undefined
}

/**
 * Finds the manifest that a source file belongs to in the file's own folder or the nearest folder above.
 */
export function findPackageManifestPath(
	filePath: string,
	manifestPaths: ReadonlySet<string>,
	projects = pythonManifestPathsByProject(manifestPaths),
): string | undefined {
	if (/\.py$/i.test(filePath)) {
		return findPythonManifestPaths(filePath, projects)[0]
	}
	const manifestName = toPackageManifestName(filePath)
	if (!manifestName) {
		return undefined
	}

	// use the nearest folder with a manifest of the file's language if any folder has that manifest
	const manifestPath = posix.join(workspaceForFile(manifestPaths, filePath), manifestName)
	return manifestPaths.has(manifestPath) ? manifestPath : undefined
}

/**
 * Finds the folder of the nearest manifest, `go.mod` for a Go file and `Cargo.toml` for a Rust file. An invalid
 * manifest is a boundary too.
 */
export function workspaceForFile(files: ReadonlySet<string> | ReadonlyMap<string, string>, path: string): string {
	const manifestName = isGoPath(path) ? "go.mod" : isRustPath(path) ? "Cargo.toml" : "package.json"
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

// a Cargo member inherits from its workspace root, which can be the Cargo.toml of any folder above the member
function listCargoRootCandidates(selectedPaths: string[]): string[] {
	const rustFolders = new Set(selectedPaths.filter(isRustPath).map((selectedPath) => posix.dirname(selectedPath)))
	return [...rustFolders].flatMap((rustFolder) =>
		listFolderChain(rustFolder).map((folder) => posix.join(folder, "Cargo.toml")),
	)
}

/**
 * Returns the root manifests that the selected files read, so a picked folder keeps the packages that it inherits.
 * A Rust file reads the `Cargo.toml` of each folder above it, because any of them can be its workspace root.
 */
export function findRootManifestPaths(selectedPaths: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	// Keep unread manifests as ownership boundaries without fetching excluded paths.
	const entries = new Map(
		treeEntries.filter((entry) => isPackageManifestPath(entry.path)).map((entry) => [entry.path, entry]),
	)
	const manifestPaths = new Set(entries.keys())
	const rootManifestPaths = new Set(listCargoRootCandidates(selectedPaths))
	const projects = pythonManifestPathsByProject(manifestPaths)
	const rootDeclarations = projects.get(".")
	let hasRootPython = false

	// a script always needs the root package.json. a Go file needs the root go.mod only if that go.mod governs the file
	for (const selectedPath of selectedPaths) {
		const manifestName = toPackageManifestName(selectedPath)
		if (manifestName === "pyproject.toml") {
			hasRootPython ||= !!rootDeclarations && findPythonManifestPaths(selectedPath, projects) === rootDeclarations
		} else if (manifestName === "package.json") {
			// Keep the root manifest for inherited workspaces.
			rootManifestPaths.add(manifestName)
		} else if (manifestName && findPackageManifestPath(selectedPath, manifestPaths, projects) === manifestName) {
			rootManifestPaths.add(manifestName)
		}
	}

	// Include the root declarations once even when many modules share the same project.
	if (hasRootPython) {
		for (const path of rootDeclarations ?? []) {
			rootManifestPaths.add(path)
		}
	}
	// keep the root manifests that the tree holds at a size that an Inspection reads
	return [...rootManifestPaths].filter((name) => {
		const entry = entries.get(name)
		return entry && entry.size <= INSPECTABLE_FILE_SIZE_LIMIT_BYTES && !sharedExclusion(entry)
	})
}
