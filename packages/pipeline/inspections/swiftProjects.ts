import { posix } from "node:path"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { sharedExclusion, toFileSizeLimitBytes } from "./inspectionFileRules"
import { readSnapshotSource } from "./readAvailableSource"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { swiftProjectPattern } from "./swiftPaths"

type SwiftTarget = {
	test: boolean
	files: Set<string>
	folders: { path: string; excludedPaths: string[] }[]
	sources: string[]
}
const atOrBelow = (file: string, root: string) =>
	root === "." || root === "" || file === root || file.startsWith(root + "/")

// Interpret only the paths the isolated reader returned for this revision.
function projectTargets(manifest: SourceReaderPackageManifest, folders: Set<string>): SwiftTarget[] {
	if (manifest.manifestKind === "xcode") {
		return manifest.project.targets.map((target) => ({
			test: /\.(?:unit-test|ui-testing|ui-test)$/.test(target.productType ?? ""),
			files: new Set(target.swiftFiles),
			folders: target.sourceFolders,
			sources: [],
		}))
	}
	if (manifest.manifestKind !== "swift") {
		return []
	}
	// Resolve target paths from the directory containing Package.swift.
	const root = posix.dirname(manifest.path)
	const targets = manifest.package.targets
	const targetRoot = (kind: string) => (kind === "testTarget" ? "Tests" : kind === "plugin" ? "Plugins" : "")
	const targetsByRoot = Map.groupBy(targets, (target) => targetRoot(target.kind))
	return targets.flatMap((target) => {
		if (target.kind === "binaryTarget" || target.kind === "systemLibrary") {
			return []
		}
		// Search the default roots for the target kind.
		const test = target.kind === "testTarget"
		const preferredRoot = targetRoot(target.kind)
		const sourceRoots = ["Sources", "Source", "src", "srcs"]
		const roots = preferredRoot ? [preferredRoot, ...sourceRoots] : sourceRoots
		// Match the reader's folder order, including unnamed folders for a single target.
		const paths = roots.map((folder) => posix.join(root, folder, target.name))
		if (targetsByRoot.get(preferredRoot)?.length === 1) {
			paths.push(...(preferredRoot ? [preferredRoot] : sourceRoots).map((folder) => posix.join(root, folder)))
		}
		const path = target.path === null ? paths.find((path) => folders.has(path)) : posix.join(root, target.path)
		if (!path) {
			return []
		}
		// Resolve sources and exclusions from the chosen target folder.
		const resolve = (item: string) => posix.join(path, item)
		return {
			test,
			files: new Set<string>(),
			folders: [{ path, excludedPaths: target.exclude.map(resolve) }],
			sources: target.sources.map(resolve),
		}
	})
}

// Exclude a file only when all of its memberships are tests.
function takesFile(target: SwiftTarget, path: string): boolean {
	if (target.files.has(path)) {
		return true
	}
	if (target.sources.length && !target.sources.some((source) => atOrBelow(path, source))) {
		return false
	}
	return target.folders.some(
		(folder) => atOrBelow(path, folder.path) && !folder.excludedPaths.some((excluded) => atOrBelow(path, excluded)),
	)
}

// Bound both the number and combined size of metadata requests before quoting a selection.
function projectPaths(entries: RepositoryTreeEntry[]): string[] {
	const paths: string[] = []
	let bytes = 0
	for (const entry of entries) {
		if (
			// Apply the same exclusions and byte limits as the final selection.
			!swiftProjectPattern.test(entry.path) ||
			sharedExclusion(entry) ||
			entry.size > toFileSizeLimitBytes(entry.path)
		) {
			continue
		}
		bytes += entry.size
		// Bound the combined size and count before fetching project text.
		if (bytes > 16_000_000 || paths.length === 128) {
			return []
		}
		paths.push(entry.path)
	}
	return paths
}

// Use the same commit and reader as the Inspection. Preserve unknown files on an incomplete read.
export async function markSwiftTestProjects(
	entries: RepositoryTreeEntry[],
	readFiles: (paths: string[]) => Promise<Map<string, string>>,
): Promise<RepositoryTreeEntry[]> {
	const paths = projectPaths(entries)
	if (!paths.length) {
		return entries
	}
	try {
		// Retry a transient project read without running project code.
		const snapshotFiles = await runWithRetries({ attempts: 2, delayMs: 200, runAttempt: () => readFiles(paths) })
		const { packageManifests } = await readSnapshotSource({ snapshotFiles, inspectionKind: "upgrades" })
		if (packageManifests.length !== paths.length) {
			return entries
		}
		// Do not let large projects exhaust the quote time budget.
		const folders = new Set<string>()
		for (const { path } of entries) {
			if (!path.endsWith(".swift")) {
				continue
			}
			// Index every ancestor once, including the package root.
			let folder = posix.dirname(path)
			while (!folders.has(folder)) {
				folders.add(folder)
				folder = posix.dirname(folder)
			}
		}
		// Treat an unusually large target list as incomplete metadata.
		const targets = packageManifests.flatMap((manifest) => projectTargets(manifest, folders))
		if (!targets.some((target) => target.test) || entries.length * targets.length > 8_000_000) {
			return entries
		}
		return entries.map((entry) => markSwiftFile(entry, targets))
	} catch (error) {
		// Report the failed read without exposing the project text.
		reportError(error, "inspection", { step: "testProjects" })
		return entries
	}
}

function markSwiftFile(entry: RepositoryTreeEntry, targets: SwiftTarget[]): RepositoryTreeEntry {
	if (!entry.path.endsWith(".swift")) {
		return entry
	}
	const memberships = targets.filter((target) => takesFile(target, entry.path))
	if (!memberships.length) {
		// Keep the folder fallback when no target claims this path.
		return entry
	}
	return { ...entry, isTestProject: memberships.every((target) => target.test) }
}
