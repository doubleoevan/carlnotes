// build the dependency rows that the Maven and the Gradle reader share. a package with a known version gets one row. a
// package without one gets one coverage gap
import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import type { MavenCentralReader } from "./mavenCentralReader"
import type { DeclarationLine } from "./mavenPomModel"
import { INEXACT_VERSION_REASON, type VersionDecision } from "./mavenPomVersions"
import type { PackageDependency } from "./packageDependencies"

export type ReadJvmDependenciesOptions = {
	files: Map<string, string>
	packageManifests: SourceReaderPackageManifest[]
	mavenCentralReader: MavenCentralReader
}

/** A workspace with packages that others can use. A workspace that keeps some for itself lists the ones it passes on. */
export type PackageWorkspace = { workspace: string; sharedPackageNames?: Set<string> }

export type JvmDependencies = {
	// each package in the workspace whose build file declares it, by toJvmDependencyKey
	dependencies: Map<string, PackageDependency>
	// the packages that a workspace has at an unknown version, by toJvmDependencyKey. each one is a gap
	unknownVersionKeys: Set<string>
	// the workspaces that pass their packages on to a workspace, nearest first
	inheritedWorkspaces: Map<string, PackageWorkspace[]>
	// the declarations that name no package or no version
	packageCoverageGaps: PackageCoverageGap[]
}

/** What the reader of one build tool collects until it has read every build file. */
export type JvmDependencyRead = JvmDependencies & {
	// the packages that a workspace takes over from the build files above it, as the workspace decides them
	inheritedPackages: AddJvmDependencyOptions[]
}

/** The facts of a Maven module or a Gradle project that each of its dependencies repeats. */
export type JvmWorkspace = Pick<
	PackageDependency,
	"workspace" | "buildRootFolder" | "packageManager" | "workspaceCheckCommands" | "javaRelease" | "hasGradleLock"
>

// how many packages and gaps the build files of one snapshot can add. one line of a build file can name every library
// of a version catalog
const MAX_LISTED_PACKAGES = 500_000

/**
 * Checks whether the build files that were read already add as many packages and gaps as one report can hold.
 */
export function isPackageLimitReached({
	dependencies,
	packageCoverageGaps,
	inheritedPackages,
}: JvmDependencyRead): boolean {
	return dependencies.size + packageCoverageGaps.length + inheritedPackages.length >= MAX_LISTED_PACKAGES
}

// each build tool's wrapper script, its command and the arguments that check a build
const BUILD_CHECKS = {
	maven: { wrapperName: "mvnw", commandName: "mvn", checkArguments: "-q verify" },
	gradle: { wrapperName: "gradlew", commandName: "gradle", checkArguments: "build" },
}

type JvmWorkspaceOptions = {
	files: Map<string, string>
	packageManager: keyof typeof BUILD_CHECKS
	workspace: string
	buildRootFolder: string
	javaRelease?: number
	hasGradleLock?: boolean
}

/**
 * Returns the facts of a workspace with the command that checks its build, through the build's wrapper if it has one.
 */
export function toJvmWorkspace({ files, packageManager, ...workspaceFacts }: JvmWorkspaceOptions): JvmWorkspace {
	const { wrapperName, commandName, checkArguments } = BUILD_CHECKS[packageManager]
	const hasWrapper = files.has(posix.join(workspaceFacts.buildRootFolder, wrapperName))
	const checkCommand = `${hasWrapper ? `./${wrapperName}` : commandName} ${checkArguments}`
	return { ...workspaceFacts, packageManager, workspaceCheckCommands: [checkCommand] }
}

export type AddJvmDependencyOptions = {
	jvmWorkspace: JvmWorkspace
	packageName: string
	// the line that names the package, or the file alone for a package that the workspace inherits. another line can
	// decide the version
	declaredAt: GapLocation
	versionDecision: VersionDecision | undefined
	isDeclaredPackageVersion?: boolean
	isParentOrBom?: boolean
}

/**
 * Adds a package at its decided version, or the gap that says why the version is unknown.
 */
export function addJvmDependency(
	{ dependencies, unknownVersionKeys, packageCoverageGaps }: JvmDependencies,
	{ jvmWorkspace, packageName, declaredAt, versionDecision, ...packageFacts }: AddJvmDependencyOptions,
): void {
	const dependencyKey = toJvmDependencyKey(jvmWorkspace.workspace, packageName)
	const packageDecision = versionDecision ?? { packageCoverageReason: INEXACT_VERSION_REASON }
	if ("packageCoverageReason" in packageDecision) {
		unknownVersionKeys.add(dependencyKey)
		packageCoverageGaps.push(
			toDeclarationGap({ packageName, declaredAt, packageCoverageReason: packageDecision.packageCoverageReason }),
		)
		return
	}

	// one workspace has one row for each package
	if (dependencies.has(dependencyKey)) {
		return
	}

	// cite the declaration that decides the version
	const { packageVersion, versionDeclaration } = packageDecision
	dependencies.set(dependencyKey, {
		ecosystem: "maven",
		packageName,
		installedPackageVersion: packageVersion,
		packageCallSites: [],
		declarationPath: versionDeclaration.filePath,
		declarationLine: versionDeclaration.line,
		versionManager: versionDeclaration.versionManager,
		...packageFacts,
		...jvmWorkspace,
		// a Maven package has no Node runtime and no peers. nothing here proves that the package is public
		node: null,
		peers: {},
		hasPublicPackageArchive: false,
	})
}

/**
 * Adds a row for each inherited package that its workspace changes, or a gap if the version stays unknown.
 */
export function addInheritedPackages({ inheritedPackages, ...jvmDependencies }: JvmDependencyRead): JvmDependencies {
	// add the rows from the top down. a module below can take over a row that this step adds
	const listParents = ({ jvmWorkspace }: AddJvmDependencyOptions): PackageWorkspace[] =>
		jvmDependencies.inheritedWorkspaces.get(jvmWorkspace.workspace) ?? []
	const topDownPackages = inheritedPackages.toSorted(
		(firstPackage, secondPackage) => listParents(firstPackage).length - listParents(secondPackage).length,
	)
	for (const inheritedPackage of topDownPackages) {
		// a workspace that changes nothing uses the row or the gap of the nearest build file above it
		const { packageName } = inheritedPackage
		const nearestKey = findNearestDependencyKey(jvmDependencies, listParents(inheritedPackage), packageName)
		if (nearestKey && isSamePackage(jvmDependencies.dependencies.get(nearestKey), inheritedPackage)) {
			continue
		}

		// give the workspace a row or a gap of its own
		addJvmDependency(jvmDependencies, inheritedPackage)
	}
	return jvmDependencies
}

// checks that a workspace has a package as the build file above it does. an unknown version has no dependency
function isSamePackage(
	nearestDependency: PackageDependency | undefined,
	{ jvmWorkspace, versionDecision, isDeclaredPackageVersion }: AddJvmDependencyOptions,
): boolean {
	if (!versionDecision || "packageCoverageReason" in versionDecision) {
		return !nearestDependency
	}

	// an equal version that another line decides stays behind if the version above moves
	const { packageVersion, versionDeclaration } = versionDecision
	const hasSameDeclaration =
		nearestDependency?.declarationPath === versionDeclaration.filePath &&
		nearestDependency.declarationLine === versionDeclaration.line

	// compare the other facts that the workspace can change
	return (
		hasSameDeclaration &&
		nearestDependency?.installedPackageVersion === packageVersion &&
		nearestDependency.isDeclaredPackageVersion === isDeclaredPackageVersion &&
		nearestDependency.javaRelease === jvmWorkspace.javaRelease
	)
}

/**
 * Returns the key of a package in the first of the workspaces that has it. The key has no row if the version is
 * unknown.
 */
export function findNearestDependencyKey(
	{ dependencies, unknownVersionKeys }: JvmDependencies,
	packageWorkspaces: PackageWorkspace[],
	packageName: string,
): string | undefined {
	return packageWorkspaces
		.filter(({ sharedPackageNames }) => sharedPackageNames?.has(packageName) ?? true)
		.map(({ workspace }) => toJvmDependencyKey(workspace, packageName))
		.find((dependencyKey) => dependencies.has(dependencyKey) || unknownVersionKeys.has(dependencyKey))
}

// the prefix keeps a Maven package apart from an npm or Go package of the same folder
function toJvmDependencyKey(workspace: string, packageName: string): string {
	return `maven:${workspace}:${packageName}`
}

// a build file that changes an inherited package has no line that names it
type GapLocation = Pick<DeclarationLine, "filePath"> & { line?: number }

type DeclarationGapOptions = { packageName?: string; declaredAt: GapLocation; packageCoverageReason: string }

/**
 * Returns the gap of one declaration. The reason names the line if there is one.
 */
export function toDeclarationGap({
	packageName,
	declaredAt: { filePath, line },
	packageCoverageReason,
}: DeclarationGapOptions): PackageCoverageGap {
	const lineReason = line ? `Line ${line}: ${packageCoverageReason}` : packageCoverageReason
	return { packageName, filePath, packageCoverageReason: lineReason }
}
