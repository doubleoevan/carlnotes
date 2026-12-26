// read the packages that each composer.json requires at the versions that composer.lock installs
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import {
	type ComposerLock,
	findInstalledPackage,
	isComposerPackageName,
	isInstalledFromPackagist,
	readComposerLock,
} from "./composerLock"
import { toLowestComposerVersion } from "./composerVersions"
import { toWorkspacePackageKey } from "./packageCallSites"
import { ROW_LIMIT_REASON } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { isComposerManifest, listComposerManifestPaths } from "./packageManifestPaths"
import { spendSteps, type WorkBudget } from "./workBudget"

type ComposerManifest = Extract<SourceReaderPackageManifest, { manifestKind: "composer" }>

type ReadPhpDependenciesOptions = {
	snapshotFiles: Map<string, string>
	packageManifests: SourceReaderPackageManifest[]
}

export type PhpDependencies = {
	// each package that a composer.json requires at a known version, by toWorkspacePackageKey
	dependenciesByPackageKey: Map<string, PackageDependency>
	// the lock of each folder that installs packages, or undefined if the lock could not be read
	composerLocksByFolder: Map<string, ComposerLock | undefined>
	packageCoverageGaps: PackageCoverageGap[]
}

// a release of PHP, such as 8.2 or 8.2.14. the version reaches a Fix Prompt, so no other text is accepted
const PHP_VERSION_PATTERN = /^v?\d{1,9}(?:\.\d{1,9}){0,3}$/i

// PHP, its extensions, the libraries it was built with and Composer itself. none of them is a package
const PLATFORM_NAME_PATTERN = /^(?:php|hhvm|ext|lib|composer)(?:-[^/]*)?$/

// the test runner that a project with no test script of its own runs
const TEST_RUNNER_COMMANDS = [
	{ packageName: "pestphp/pest", runnerCommand: "vendor/bin/pest" },
	{ packageName: "phpunit/phpunit", runnerCommand: "vendor/bin/phpunit" },
]

const INVALID_NAME_REASON = "Packagist can’t list a package with this name."

// how many characters the locks of one snapshot can have together, which take a second and 300 MB at most. the lock of a
// large app has 1,000,000
const MAX_LOCK_CHARACTERS = 60_000_000

/**
 * Why the uses of a package are unknown: no class name prefix belongs to this package alone.
 */
export const UNKNOWN_CLASSES_REASON =
	"Couldn’t tell which code uses this package, because its classes have no prefix of their own."

/**
 * Reads each project's direct requirements. A platform requirement is left out, and so is a package of this repository
 * that the lock does not take from Packagist. A package with no single installed release leaves a gap.
 */
export function readPhpDependencies({ snapshotFiles, packageManifests }: ReadPhpDependenciesOptions): PhpDependencies {
	// keep the later entry of a manifest that two reads list
	const composerManifests = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "composer")
	const composerManifestsByPath = new Map(
		composerManifests.map((composerManifest) => [composerManifest.path, composerManifest]),
	)
	const localPackageNames = new Set(composerManifests.map(({ packageName }) => packageName?.toLowerCase()))
	const phpDependencies: PhpDependencies = {
		dependenciesByPackageKey: new Map(),
		composerLocksByFolder: new Map(),
		packageCoverageGaps: [],
	}

	// report each composer.json that does not parse, because the source reader lists no manifest for it
	for (const [filePath, fileText] of snapshotFiles) {
		if (fileText && isComposerManifest(filePath) && !composerManifestsByPath.has(filePath)) {
			phpDependencies.packageCoverageGaps.push({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON })
		}
	}

	// limit the text of the locks together
	const lockBudget: WorkBudget = { remainingSteps: MAX_LOCK_CHARACTERS }
	const readInstallLock = (installFolder: string): ComposerLock | undefined => {
		// leave a gap for a lock past the limit
		const lockPath = posix.join(installFolder, "composer.lock")
		const lockText = snapshotFiles.get(lockPath)
		if (lockText && !spendSteps(lockBudget, lockText.length)) {
			phpDependencies.packageCoverageGaps.push({ filePath: lockPath, packageCoverageReason: ROW_LIMIT_REASON })
			return undefined
		}
		return readComposerLock(snapshotFiles, lockPath, phpDependencies.packageCoverageGaps)
	}

	// read each project against the lock that installs its packages. a lock is read once for the projects that share it
	for (const composerManifest of composerManifestsByPath.values()) {
		const manifestPaths = listComposerManifestPaths(posix.dirname(composerManifest.path), snapshotFiles)
		const installManifestPath = manifestPaths.at(-1) ?? composerManifest.path
		const installFolder = posix.dirname(installManifestPath)
		addProjectDependencies(phpDependencies, {
			composerManifest,
			installManifest: composerManifestsByPath.get(installManifestPath) ?? composerManifest,
			installFolder,
			composerLock: phpDependencies.composerLocksByFolder.getOrInsertComputed(installFolder, readInstallLock),
			localPackageNames,
		})
	}
	return phpDependencies
}

type ProjectOptions = {
	composerManifest: ComposerManifest
	// the project whose lock installs the packages. it is the project itself, or one above it if it has no lock
	installManifest: ComposerManifest
	installFolder: string
	// the lock of the install folder, or undefined if no lock could be read
	composerLock: ComposerLock | undefined
	localPackageNames: Set<string | undefined>
}

function addProjectDependencies(phpDependencies: PhpDependencies, projectOptions: ProjectOptions): void {
	const { composerManifest, installManifest, installFolder, composerLock, localPackageNames } = projectOptions
	const projectFields = {
		workspace: posix.dirname(composerManifest.path),
		buildRootFolder: installFolder,
		declarationPath: composerManifest.path,
		phpVersion: findPhpVersion(projectOptions),
		workspaceCheckCommands: listCheckCommands(installManifest),
	}

	// compare package names in lower case, as Composer does
	const requiresByPackageName = Map.groupBy(composerManifest.requires, ({ packageName }) => packageName.toLowerCase())
	for (const [packageName, composerRequires] of requiresByPackageName) {
		// count a package that both groups list as a production requirement
		const composerRequire =
			composerRequires.find((listedRequire) => listedRequire.group === "require") ?? composerRequires[0]
		if (!composerRequire || hasNoRelease(packageName, projectOptions)) {
			continue
		}
		const addCoverageGap = (packageCoverageReason: string): void => {
			phpDependencies.packageCoverageGaps.push({ packageName, filePath: composerManifest.path, packageCoverageReason })
		}

		// leave a gap for a package that is never looked up
		const { versionConstraint, line: declarationLine } = composerRequire
		const installedPackage = isComposerPackageName(packageName)
			? findInstalledPackage({
					composerLock,
					packageName,
					versionConstraint,
					hasRepositories: installManifest.hasRepositories,
				})
			: INVALID_NAME_REASON
		if (typeof installedPackage === "string") {
			addCoverageGap(installedPackage)
			continue
		}

		// test code is not read, so a package for development leaves no gap about its uses
		const isForDevelopment = composerRequire.group === "require-dev"
		if (!installedPackage.areClassesKnown && !isForDevelopment) {
			addCoverageGap(toUnknownClassesReason(composerLock))
		}
		const phpDependency: PackageDependency = {
			// identify the package and the release that the lock installs
			ecosystem: "composer",
			packageName,
			declaredPackageName: composerRequire.packageName,
			installedPackageVersion: installedPackage.packageVersion,
			lockCommit: installedPackage.sourceCommit,
			packageCallSites: [],
			// a copy in this repository has the same class names, so a use of the package looks like a use of the copy
			isPackageCallCoverageIncomplete: !installedPackage.areClassesKnown || localPackageNames.has(packageName),
			// cite the requirement and name the project's PHP version and check commands
			composerRequirement: { versionConstraint, isForDevelopment },
			declarationLine,
			...projectFields,
			node: null,
			packageManager: "composer",
			// Composer has no peers. the repository writes its own lock, so the lock proves no package public
			peers: {},
			hasPublicPackageArchive: false,
		}
		phpDependencies.dependenciesByPackageKey.set(toWorkspacePackageKey(phpDependency), phpDependency)
	}
}

// the lock alone names the class name prefixes of each package
function toUnknownClassesReason(composerLock: ComposerLock | undefined): string {
	return composerLock
		? UNKNOWN_CLASSES_REASON
		: "Couldn’t tell which code uses this package, because this project has no composer.lock that could be read."
}

// PHP and its extensions are no packages, and Packagist has no release of a package that only this repository holds. a
// project can also keep a copy of a package that the lock takes from Packagist
function hasNoRelease(packageName: string, { composerLock, localPackageNames }: ProjectOptions): boolean {
	return (
		PLATFORM_NAME_PATTERN.test(packageName) ||
		(localPackageNames.has(packageName) && !isInstalledFromPackagist(composerLock, packageName))
	)
}

// the PHP version that a release has to run on: the one that Composer installs for, or the lowest one that the project
// allows
function findPhpVersion({ composerManifest, installManifest, composerLock }: ProjectOptions): string | undefined {
	const phpRequire = [composerManifest, installManifest]
		.flatMap((projectManifest) => projectManifest.requires)
		.find(({ packageName }) => packageName.toLowerCase() === "php")
	const phpVersions = [
		installManifest.platformPhpVersion,
		composerLock?.platformPhpVersion,
		phpRequire && toLowestComposerVersion(phpRequire.versionConstraint),
	]
	return phpVersions.find((phpVersion) => !!phpVersion && PHP_VERSION_PATTERN.test(phpVersion))
}

// `composer validate` alone fails for an application with no description, which only a published package needs
function listCheckCommands(composerManifest: ComposerManifest): string[] {
	const requiredNames = new Set(composerManifest.requires.map(({ packageName }) => packageName.toLowerCase()))
	const testRunner = TEST_RUNNER_COMMANDS.find(({ packageName }) => requiredNames.has(packageName))
	const testCommand = composerManifest.hasTestScript ? "composer test" : testRunner?.runnerCommand
	return ["composer validate --no-check-publish", ...(testCommand ? [testCommand] : [])]
}
