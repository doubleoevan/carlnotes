// order a selection's files by what an Inspection needs first, and keep the ones that fit the size limit
import { toSourceRootPath } from "@carlnotes/contracts/inspectionPackageChanges"
import { isDotnetBuildFile } from "./dotnetManifestPaths"
import {
	isDotnetTest,
	isJvmTest,
	isPhpTest,
	isProjectManifest,
	isPythonTest,
	isReadmePath,
	isRustTest,
} from "./inspectionFileRules"
import { isRulebookPath } from "./inspectionRulebook"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { isRubyTest } from "./rubyFilePaths"
import { isSwiftTest } from "./swiftPaths"

// the whole files that fit the limit, their total size, and the paths that did not fit
type InspectionFileSelection = { files: RepositoryTreeEntry[]; inspectableBytes: number; omittedPaths: string[] }

/**
 * Fits whole files under the same limit for quotes, reservations and snapshots.
 */
export function selectInspectionFiles(candidates: RepositoryTreeEntry[], limit: number): InspectionFileSelection {
	// sort bytewise independently of the host locale and tree traversal
	const ordered = candidates.map((file) => ({
		file,
		priority: selectionPriority(file.path),
		path: Buffer.from(file.path),
	}))
	ordered.sort((left, right) => left.priority - right.priority || Buffer.compare(left.path, right.path))
	const files: RepositoryTreeEntry[] = []
	const omittedPaths: string[] = []
	let inspectableBytes = 0

	// keep looking after an entry that misses the remaining space
	for (const { file } of ordered) {
		if (inspectableBytes + file.size > limit) {
			omittedPaths.push(file.path)
			continue
		}
		// Charge the byte allowance only for selected whole files.
		files.push(file)
		inspectableBytes += file.size
	}
	return { files, inspectableBytes, omittedPaths }
}

// Keep governing files and production code ahead of supporting material.
function selectionPriority(path: string): number {
	if (isRulebookPath(path) || isProjectManifest(path) || isDotnetBuildFile(path)) {
		return 0
	}
	// Rank generated and documentation files last. A source root's package or a namespace is no such folder.
	const sourceRootPath = toSourceRootPath(path)
	if (/(^|\/)(generated|gen|dist)\/|\.(generated|gen|pb)\./i.test(sourceRootPath)) {
		return 6
	}
	if (isReadmePath(path) || /(^|\/)docs?\/|\.(mdx?|rst|txt)$/i.test(sourceRootPath)) {
		return 5
	}
	// Rank every other file by its support group.
	return supportGroup(path)
}

// Keep applicability independent of a manifest's or rulebook's sorting priority.
function supportGroup(filePath: string): number {
	// Read a package below a Java or Kotlin source root and a PHP, .NET or Ruby namespace as production code and never as
	// a category.
	const sourceRootPath = toSourceRootPath(filePath)
	if (/(^|\/)(examples?|samples?|demos?)\//i.test(sourceRootPath)) {
		return 4
	}
	if (/(^|\/)(__)?(fixtures?|mocks?|evals?)(__)?\/|[._-](fixture|mock|eval)\./i.test(sourceRootPath)) {
		return 3
	}
	// Keep unit and integration tests behind production code.
	const isLanguageTest =
		isDotnetTest(filePath) ||
		[isPythonTest, isRustTest, isJvmTest, isPhpTest, isRubyTest, isSwiftTest].some((isTestPath) =>
			isTestPath(sourceRootPath),
		)
	// Count a story as a test, except a page below a route folder that is named stories.
	if (
		isLanguageTest ||
		(/(?:^|\/)(?:__stories__|stories)\/.*\.(?:vue|svelte|[jt]sx?)$/i.test(sourceRootPath) &&
			!/(?:^|\/)(?:routes|pages)\/stories\//.test(sourceRootPath)) ||
		/(^|\/)(__)?(tests?|specs?)(__)?\/|[._-](test|spec|e2e|stories|story)\./i.test(sourceRootPath)
	) {
		// Group stories with tests after production code.
		return 2
	}
	// Read every other file as production code.
	return 1
}

export function isInspectionTestPath(filePath: string): boolean {
	return (
		supportGroup(filePath) === 2 &&
		!/(?:[._-]stor(?:y|ies)\.|(?:^|\/)(?:__stories__|stories)\/)/i.test(toSourceRootPath(filePath))
	)
}

export function isInspectionSupportPath(filePath: string): boolean {
	return supportGroup(filePath) !== 1
}
