import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { sharedExclusion, toFileSizeLimitBytes } from "./inspectionFileRules"
import { findRootManifestPaths, isPackageManifestPath } from "./packageManifestPaths"
import { selectPackageMetadata } from "./pinnedPackageChangeRead"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { swiftMetadataPattern, swiftProjectPattern } from "./swiftPaths"

// Store extra metadata inside the encrypted snapshot, outside the file list used by every finder.
const metadataPrefix = ".carlnotes-internal/inspection-skill/"
export function separateSkillFiles(files: Map<string, string>, metadata?: Map<string, string>) {
	for (const [path, text] of files) {
		if (!path.startsWith(metadataPrefix)) {
			continue
		}
		// Keep lockfiles out of the ordinary snapshot.
		const metadataPath = path.slice(metadataPrefix.length)
		if (
			!files.has(metadataPath) &&
			!metadataPath.startsWith(metadataPrefix) &&
			!metadataPath.split("/").some((part) => !part || part === "." || part === "..")
		) {
			metadata?.set(metadataPath, text)
		}
		// Hide the internal entry even if its name is invalid.
		files.delete(path)
	}
	return files
}

export function withSkillFiles(files: Map<string, string>, metadata: Map<string, string>) {
	const packed = new Map([...files].filter(([path]) => !path.startsWith(metadataPrefix)))
	for (const [path, text] of metadata) {
		packed.set(metadataPrefix + path, text)
	}
	return packed
}

export function skillMetadataPaths(tree: RepositoryTreeEntry[], paths: string[]) {
	const selectedPaths = new Set(paths)
	const manifests = findRootManifestPaths(paths, tree).filter((path) => !selectedPaths.has(path))
	const inputs = new Map(paths.map((path) => [path, ""]))
	const { paths: metadata } = selectPackageMetadata(tree, inputs, manifests)
	const metadataPaths = new Set(metadata)
	// Reserve room for every file the original finder needs.
	let remainingBytes = INSPECTION_SIZE_LIMIT_BYTES
	for (const file of tree) {
		if (selectedPaths.has(file.path)) {
			remainingBytes -= file.size
		}
	}
	// Include runtime evidence and workspace declarations inside the same selection and archive ceiling.
	const extraPaths: string[] = []
	for (const { path, size, linguistExcluded, isAttributeScopeMissing } of tree) {
		// Check existing archive exclusions before adding evidence.
		if (
			path.startsWith(metadataPrefix) ||
			selectedPaths.has(path) ||
			linguistExcluded ||
			isAttributeScopeMissing ||
			// Enforce the same per-file ceiling.
			sharedExclusion({ path, size }) ||
			size > Math.min(remainingBytes, toFileSizeLimitBytes(path))
		) {
			continue
		}
		// Admit only metadata and runtime settings.
		if (
			!metadataPaths.has(path) &&
			!isPackageManifestPath(path) &&
			!/(^|\/)(Dockerfile(\..*)?|\.nvmrc|tsconfig(\..*)?\.json|\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci.yml)$/.test(
				path,
			)
		) {
			continue
		}
		// Respect module selection while allowing root CI configuration.
		// A selected Swift project can store its lock inside a sibling Xcode workspace.
		const swiftMetadata = metadataPaths.has(path) && (swiftProjectPattern.test(path) || swiftMetadataPattern.test(path))
		// Require all other project files to share a folder with selected source.
		const folder = path.slice(0, path.lastIndexOf("/") + 1)
		if (
			folder &&
			!swiftMetadata &&
			!path.startsWith(".github/workflows/") &&
			// Restrict inherited evidence to the selected module.
			!paths.some((selectedPath) => selectedPath.startsWith(folder))
		) {
			continue
		}
		// Charge the remaining space for this file.
		extraPaths.push(path)
		remainingBytes -= size
	}
	return extraPaths
}
