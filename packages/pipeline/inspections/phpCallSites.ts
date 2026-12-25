// bind each package use in PHP code to the Composer package whose autoload rules cover the class or the function
import { posix } from "node:path"
import { appendItems } from "./appendItems"
import { findPackageNameOfClass } from "./composerLock"
import { isPhpPath } from "./inspectionFileRules"
import { type PackageUsage, toWorkspacePackageKey } from "./packageCallSites"
import { UNREAD_FILE_REASON } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { listComposerManifestPaths } from "./packageManifestPaths"
import type { PhpDependencies } from "./phpDependencies"

// a name of letters, digits and underscores, with its namespace. PHP also allows wide spaces in a name, and a report
// would repeat the words between them
const PLAIN_NAME_PATTERN = /^[\p{L}\p{N}_\\]+$/u

type BindPhpCallSitesOptions = {
	snapshotFiles: Map<string, string>
	packageUsage: PackageUsage
	// bindPhpCallSites fills the call sites of each dependency and adds a gap for each unread file
	phpDependencies: PhpDependencies
}

/**
 * Attaches each use to a dependency if the lock maps the used name to one package and the file's project requires it.
 */
export function bindPhpCallSites({ snapshotFiles, packageUsage, phpDependencies }: BindPhpCallSitesOptions): void {
	const listFileWorkspaces = toFileWorkspaceReader(snapshotFiles)
	for (const {
		ecosystem: packageEcosystem,
		packageName: usedPhpName,
		filePath,
		symbolName,
		line: callSiteLine,
		api: apiName,
	} of packageUsage.packageCallSites) {
		if (packageEcosystem !== "composer" || !snapshotFiles.has(filePath)) {
			continue
		}

		// find the package that declares the used name
		const usedDependency = findUsedDependency(usedPhpName, listFileWorkspaces(filePath), phpDependencies)
		if (!usedDependency) {
			continue
		}

		// leave out a use that no report can name
		if (![usedPhpName, symbolName, apiName].every((callSitePart) => PLAIN_NAME_PATTERN.test(callSitePart))) {
			usedDependency.isPackageCallCoverageIncomplete = true
			continue
		}

		// name a member with its class, as release notes do
		const isMember = usedPhpName !== apiName && !usedPhpName.endsWith(`\\${apiName}`)
		usedDependency.packageCallSites.push({
			filePath,
			symbolName: isMember ? `${symbolName}::${apiName}` : symbolName,
			line: callSiteLine,
			api: isMember ? `${usedPhpName}::${apiName}` : usedPhpName,
		})
	}
	markUnreadFiles(packageUsage.unreadPaths.filter(isPhpPath), listFileWorkspaces, phpDependencies)
}

// find the package of a class or a function. the nearest composer.json that requires the package has the use
function findUsedDependency(
	usedPhpName: string,
	fileWorkspaces: string[],
	{ dependenciesByPackageKey, composerLocksByFolder }: PhpDependencies,
): PackageDependency | undefined {
	// read the lock beside the project's topmost composer.json
	const composerLock = composerLocksByFolder.get(fileWorkspaces.at(-1) ?? "")
	const packageName = composerLock && findPackageNameOfClass(composerLock, usedPhpName)
	return packageName
		? fileWorkspaces
				.map((fileWorkspace) =>
					dependenciesByPackageKey.get(
						toWorkspacePackageKey({ ecosystem: "composer", workspace: fileWorkspace, packageName }),
					),
				)
				.find((workspaceDependency) => !!workspaceDependency)
		: undefined
}

// an unread file can use any package of its project
function markUnreadFiles(
	unreadPaths: string[],
	listFileWorkspaces: (filePath: string) => string[],
	{ dependenciesByPackageKey, packageCoverageGaps }: PhpDependencies,
): void {
	const unreadWorkspaces = new Set(unreadPaths.flatMap(listFileWorkspaces))
	for (const phpDependency of dependenciesByPackageKey.values()) {
		phpDependency.isPackageCallCoverageIncomplete ||= unreadWorkspaces.has(phpDependency.workspace)
	}

	// report each unread file
	appendItems(
		packageCoverageGaps,
		unreadPaths.map((filePath) => ({ filePath, packageCoverageReason: UNREAD_FILE_REASON })),
	)
}

// list the folders of the composer.json files whose packages a file can use, nearest first. the last one has the lock
function toFileWorkspaceReader(snapshotFiles: Map<string, string>): (filePath: string) => string[] {
	const workspacesByFolder = new Map<string, string[]>()
	return (filePath) => {
		const fileFolder = posix.dirname(filePath)
		return workspacesByFolder.getOrInsertComputed(fileFolder, () =>
			listComposerManifestPaths(fileFolder, snapshotFiles).map((manifestPath) => posix.dirname(manifestPath)),
		)
	}
}
