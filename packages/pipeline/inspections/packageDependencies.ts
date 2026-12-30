import type {
	InspectionPackageChange,
	PackageCoverageGap,
	PackageEcosystem,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { appendItems } from "./appendItems"
import { bindDotnetCallSites } from "./dotnetCallSites"
import { readDotnetDependencies } from "./dotnetDependencies"
import { readGoDependencies } from "./goDependencies"
import type { VersionManager } from "./mavenPomVersions"
import { readNpmDependencies } from "./npmDependencies"
import { bindPackageCallSites, type PackageUsage, toWorkspacePackageKey } from "./packageCallSites"
import { UNREAD_FILE_REASON } from "./packageCoverage"
import type { ReleaseEnginesReader } from "./packageReleaseEvidence"
import type { PackageReplacementReview } from "./packageReplacementReviews"
import { bindPhpCallSites } from "./phpCallSites"
import { readPhpDependencies } from "./phpDependencies"
import { readPythonDependencies } from "./pythonDependencies"
import { bindRubyCallSites } from "./rubyCallSites"
import { readRubyDependencies } from "./rubyDependencies"
import type { RubyProjectGroup } from "./rubyProjects"
import { readRustDependencies } from "./rustDependencies"
import { countCandidates } from "./staticCheckCounts"
import { readSwiftDependencies } from "./swiftDependencies"

export type PackageDependency = {
	// describe the review and its coverage limits
	review?: PackageReplacementReview
	isPackageCallCoverageIncomplete?: boolean
	isBenchmarkCallSiteAmbiguous?: boolean

	// the installed package and its call sites. a dependency with no ecosystem is an npm package
	ecosystem?: PackageEcosystem
	packageName: string
	declaredPackageName?: string
	installedPackageVersion: string
	workspace: string
	packageCallSites: InspectionPackageChange["packageCallSites"]

	// record workspace runtime and verification commands
	bun?: string
	goVersion?: string
	pythonVersion?: string
	coversPythonRuntimes?: (requiresPython: string) => boolean
	hasPythonLock?: boolean
	// the Rust version that a Cargo package promises to build on, or undefined if the project names none
	rustVersion?: string
	// returns the runtimes that the new version of one of the workspace's own changes supports. set for a crate, a gem and
	// a Composer, NuGet or Maven package
	readReleaseEngines?: ReleaseEnginesReader
	declarationPath?: string
	declarationLine?: number
	// each line that declares the crate at this version. an inherited declaration is cited in the workspace root
	cargoDeclarations?: { filePath: string; line: number; requirement?: string }[]
	// the sha256 that Cargo.lock or Gemfile.lock records for the file of the installed version
	lockChecksum?: string

	// describe a Composer package by its requirement and by the commit that composer.lock records for the release
	composerRequirement?: { versionConstraint: string; isForDevelopment: boolean }
	lockCommit?: string
	// the lowest PHP version that the project runs on, or undefined if the project names none
	phpVersion?: string

	// the Ruby projects that share the lock of a gem. their lines and the lock show what holds a release back
	rubyProjectGroup?: RubyProjectGroup
	// the Ruby version that the project names, or undefined if it names none
	rubyVersion?: string

	// describe the .NET project of a NuGet package. targetFrameworks are the frameworks that use the package at this
	// version, and sdkVersion is the SDK that global.json names. a solution that pins every version hides a package that
	// is too old for another one
	dotnetProject?: {
		targetFrameworks: string[]
		hasNugetLock: boolean
		areVersionsPinned?: boolean
		sdkVersion?: string
	}
	// finds a package by its name in every .NET project that is built with this one
	findSolutionPackages?: (packageName: string) => PackageDependency[]

	// describe a Maven package's declaration by the parent or BOM that manages its version, by whether the package is one
	// itself, and by whether the version is only what a Gradle build asks for
	versionManager?: VersionManager
	isParentOrBom?: boolean
	isDeclaredPackageVersion?: boolean
	// record the Java release that the workspace builds for
	javaRelease?: number
	hasGradleLock?: boolean
	// the folder that a Maven, Gradle, Composer, dotnet or Bundler command runs in, if it is not the workspace
	buildRootFolder?: string

	// record the runtime and the checks of the workspace
	node: string | null
	packageManager: string
	workspaceCheckCommands: string[]

	// track peer resolution and archive availability
	peers: Record<string, string>
	unresolvedPeers?: Set<string>
	readInstalledPeer?: (name: string) => string | undefined | null
	hasPublicPackageArchive: boolean
}

/**
 * Reads direct declarations and binds each use that the source reader found to its nearest selected manifest.
 */
export function readDependencies(
	files: Map<string, string>,
	packageUsage: PackageUsage,
): {
	dependencies: PackageDependency[]
	incomplete: boolean
	packageCoverageGaps: PackageCoverageGap[]
} {
	const staticChecksStartedAtMs = performance.now()
	const packageCoverageGaps: PackageCoverageGap[] = []

	// each reader below visits every path. collect one reader's garbage before the next reader starts
	const collectMemory = createMemoryCollection()
	const dependencies = readNpmDependencies(files, packageCoverageGaps)
	collectMemory()

	// add the Go dependencies. a Go module is a workspace of its own
	const goDependencies = readGoDependencies({ files, packageManifests: packageUsage.packageManifests })
	appendItems(packageCoverageGaps, goDependencies.packageCoverageGaps)
	for (const dependency of goDependencies.dependencies) {
		dependencies.set(`${dependency.workspace}:${dependency.packageName}`, dependency)
	}
	collectMemory()

	// add the crates. a Cargo package is a workspace of its own
	const rustDependencies = readRustDependencies({ files, sourceRead: packageUsage })
	appendItems(packageCoverageGaps, rustDependencies.packageCoverageGaps)
	for (const dependency of rustDependencies.dependencies) {
		// a crate that one package uses at more than one version has a row for each, and its calls join no row
		const versionKey = dependency.isPackageCallCoverageIncomplete ? `:${dependency.installedPackageVersion}` : ""
		dependencies.set(`${toWorkspacePackageKey(dependency)}${versionKey}`, dependency)
	}
	collectMemory()

	// add the Composer packages with the uses that their autoload rules bind
	const phpDependencies = readPhpDependencies({ snapshotFiles: files, packageManifests: packageUsage.packageManifests })
	bindPhpCallSites({ snapshotFiles: files, packageUsage, phpDependencies })
	appendItems(packageCoverageGaps, phpDependencies.packageCoverageGaps)
	for (const [dependencyKey, dependency] of phpDependencies.dependenciesByPackageKey) {
		dependencies.set(dependencyKey, dependency)
	}
	collectMemory()

	// add the NuGet packages with the uses that their types and extension methods bind
	const dotnetDependencies = readDotnetDependencies({ files, packageManifests: packageUsage.packageManifests })
	bindDotnetCallSites({ files, packageUsage, dotnetDependencies })
	appendItems(packageCoverageGaps, dotnetDependencies.packageCoverageGaps)
	for (const [dependencyKey, dependency] of dotnetDependencies.dependencies) {
		dependencies.set(dependencyKey, dependency)
	}
	collectMemory()

	// add the gems with the uses that their constants, paths and methods bind
	const rubyDependencies = readRubyDependencies({
		snapshotFiles: files,
		packageManifests: packageUsage.packageManifests,
	})
	bindRubyCallSites({ snapshotFiles: files, packageUsage, rubyDependencies })
	appendItems(packageCoverageGaps, rubyDependencies.packageCoverageGaps)
	for (const [dependencyKey, rubyDependency] of rubyDependencies.dependenciesByPackageKey) {
		dependencies.set(dependencyKey, rubyDependency)
	}
	collectMemory()

	// Preserve each Swift declaration even when a workspace shares the same package.
	for (const swift of readSwiftDependencies(files, packageUsage, packageCoverageGaps)) {
		dependencies.set(toWorkspacePackageKey(swift) + ":" + swift.declarationPath + ":" + swift.declarationLine, swift)
	}
	// Group Python requirements by environment.
	const distributions = readPythonDependencies(files, packageUsage.packageManifests, packageCoverageGaps)
	const environments = Map.groupBy(
		distributions,
		(dependency) => `pypi:${dependency.workspace}:${dependency.packageName}`,
	)
	for (const [name, group] of environments) {
		const first = group[0]
		if (first) {
			dependencies.set(name, first)
		}
	}
	collectMemory()

	// attach each use to the dependency that its workspace declares
	const workspacesWithUnreadableFiles = bindPackageCallSites({
		files,
		packageUsage,
		dependencies,
		onUnreadableFile: (filePath) => packageCoverageGaps.push({ filePath, packageCoverageReason: UNREAD_FILE_REASON }),
	})

	attachPythonEnvironments(dependencies, environments)
	// mark coverage gaps on affected dependencies
	for (const dependency of dependencies.values()) {
		if (workspacesWithUnreadableFiles.has(dependency.workspace)) {
			dependency.isPackageCallCoverageIncomplete = true
		}
	}

	// count candidates before further review
	countCandidates(dependencies.size, staticChecksStartedAtMs)
	return { dependencies: [...dependencies.values()], incomplete: packageCoverageGaps.length > 0, packageCoverageGaps }
}

function attachPythonEnvironments(
	dependencies: Map<string, PackageDependency>,
	environments: Map<string, PackageDependency[]>,
): void {
	// Share the verified call sites without duplicating per-call allocations.
	for (const [name, group] of environments) {
		const first = group[0]
		if (!first) {
			continue
		}
		// Bind each installed version to its own release evidence.
		for (const other of group.slice(1)) {
			other.packageCallSites = first.packageCallSites
			other.isPackageCallCoverageIncomplete = first.isPackageCallCoverageIncomplete
			dependencies.set(`${name}:${other.installedPackageVersion}`, other)
		}
	}
}

/**
 * Identifies a package at one installed version across workspaces.
 */
export function toPackageVersionKey({
	ecosystem,
	packageName,
	installedPackageVersion,
}: Pick<PackageDependency, "packageName" | "installedPackageVersion" | "ecosystem">): string {
	return JSON.stringify([ecosystem ?? "npm", packageName, installedPackageVersion])
}
