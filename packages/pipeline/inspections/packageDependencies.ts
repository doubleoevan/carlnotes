import type {
	InspectionPackageChange,
	PackageCoverageGap,
	PackageEcosystem,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { readGoDependencies } from "./goDependencies"
import { readNpmDependencies } from "./npmDependencies"
import { bindPackageCallSites, type PackageUsage, toWorkspacePackageKey } from "./packageCallSites"
import type { PackageReplacementReview } from "./packageReplacementReviews"
import { readPythonDependencies } from "./pythonDependencies"
import { readRustDependencies } from "./rustDependencies"
import { countCandidates } from "./staticCheckCounts"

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
	// the Rust version that a release of the crate needs, read from the crate's registry metadata
	readRequiredRustVersion?: (packageVersion: string) => string | undefined
	declarationPath?: string
	declarationLine?: number
	// each line that declares the crate at this version. an inherited declaration is cited in the workspace root
	cargoDeclarations?: { filePath: string; line: number; requirement?: string }[]
	// the sha256 that Cargo.lock records for the crate file of the installed version
	lockChecksum?: string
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
	const dependencies = readNpmDependencies(files, packageCoverageGaps)
	// add the Go dependencies. a Go module is a workspace of its own
	const goDependencies = readGoDependencies({ files, packageManifests: packageUsage.packageManifests })
	packageCoverageGaps.push(...goDependencies.packageCoverageGaps)
	for (const dependency of goDependencies.dependencies) {
		dependencies.set(`${dependency.workspace}:${dependency.packageName}`, dependency)
	}

	// add the crates. a Cargo package is a workspace of its own
	const rustDependencies = readRustDependencies({ files, sourceRead: packageUsage })
	packageCoverageGaps.push(...rustDependencies.packageCoverageGaps)
	for (const dependency of rustDependencies.dependencies) {
		// a crate that one package uses at more than one version has a row for each, and its calls join no row
		const versionKey = dependency.isPackageCallCoverageIncomplete ? `:${dependency.installedPackageVersion}` : ""
		dependencies.set(`${toWorkspacePackageKey(dependency)}${versionKey}`, dependency)
	}

	// Bind each Python project’s uses once across its runtime-specific pins.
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
	const workspacesWithUnreadableFiles = bindPackageCallSites({
		files,
		packageUsage,
		dependencies,
		onUnreadableFile: (filePath) =>
			packageCoverageGaps.push({ filePath, packageCoverageReason: "Couldn’t parse this file to check package usage." }),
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
