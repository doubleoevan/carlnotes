// read the packages that each Gradle project declares, at the versions that its lock confirms or its build asks for
import { posix } from "node:path"
import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { appendItems } from "./appendItems"
import type { GradlePackage } from "./gradleCatalog"
import { findLockedVersion, type LockedVersion, readGradleLock } from "./gradleLockfile"
import { listPlatforms, listRowPackages, listSpringBoms } from "./gradlePackages"
import {
	createGradleProjectReader,
	type GradleDependencyRow,
	type GradleProject,
	isShippedConfiguration,
} from "./gradleProjects"
import { decideGradleVersions } from "./gradleVersions"
import {
	type AddJvmDependencyOptions,
	addInheritedPackages,
	addJvmDependency,
	isPackageLimitReached,
	type JvmDependencies,
	type JvmDependencyRead,
	type JvmWorkspace,
	type ReadJvmDependenciesOptions,
	toJvmWorkspace,
} from "./jvmDependencyRows"
import { type DeclarationLine, toManagementKey } from "./mavenPomModel"
import { createMavenPomReaders, type MavenPomReader } from "./mavenPomReader"
import { decideWrittenVersion, type VersionDecision } from "./mavenPomVersions"
import { toMavenPackageName } from "./mavenRegistry"
import { ROW_LIMIT_REASON, toDeclarationGap } from "./packageCoverage"
import { isGradleScript, isJvmManifest } from "./packageManifestPaths"

/**
 * Reads the direct dependencies of each Gradle project and the BOMs that it names.
 */
export async function readGradleDependencies({
	files,
	packageManifests,
	mavenCentralReader,
}: ReadJvmDependenciesOptions): Promise<JvmDependencies> {
	// report each build file and each dependency that the source reader could not read
	const gradleBuilds = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "gradleBuild")
	const gradleBuildPaths = new Set(gradleBuilds.map(({ path }) => path))
	const packageCoverageGaps: PackageCoverageGap[] = [...files.keys()]
		.filter((path) => isGradleScript(path) && isJvmManifest(path) && !gradleBuildPaths.has(path))
		.map((filePath) => ({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON }))

	// a test dependency is not read, so its line is no gap
	for (const { path: filePath, unreadableDependencies } of gradleBuilds) {
		const shippedRows = unreadableDependencies.filter(({ configuration: configurationName }) =>
			isShippedConfiguration(configurationName),
		)
		appendItems(
			packageCoverageGaps,
			shippedRows.map(({ line }) => toComputedNameGap({ filePath, line })),
		)
	}

	// the projects of one build share its root files and the POMs that they need
	const readGradleProjects = createGradleProjectReader({ files, packageManifests })
	const { toPomReader, isRowLimitReached } = createMavenPomReaders({ packageManifests, mavenCentralReader })
	const gradleDependencies: JvmDependencyRead = {
		dependencies: new Map(),
		unknownVersionKeys: new Set(),
		inheritedWorkspaces: new Map(),
		packageCoverageGaps,
		inheritedPackages: [],
	}
	for (const gradleBuild of gradleBuilds) {
		// report each file past a row limit
		if (isRowLimitReached() || isPackageLimitReached(gradleDependencies)) {
			packageCoverageGaps.push({ filePath: gradleBuild.path, packageCoverageReason: ROW_LIMIT_REASON })
			continue
		}

		// let the worker's other jobs run. a large build takes seconds
		await waitForOtherJobs()
		for (const gradleProject of readGradleProjects(gradleBuild)) {
			const pomReader = toPomReader(gradleProject.buildRootFolder)
			await addProjectDependencies(gradleDependencies, { files, gradleProject, pomReader })
		}
	}
	return addInheritedPackages(gradleDependencies)
}

type AddProjectDependenciesOptions = {
	files: Map<string, string>
	gradleProject: GradleProject
	pomReader: MavenPomReader
}

// a package of a project with the version that its build asks for
type DeclaredPackage = {
	gradlePackage: GradlePackage
	workspace: string
	declaredVersion?: VersionDecision
	isParentOrBom?: true
}

async function addProjectDependencies(
	gradleDependencies: JvmDependencyRead,
	{ files, gradleProject, pomReader }: AddProjectDependenciesOptions,
): Promise<void> {
	// every row of a package can decide its version. the root project reports the gaps of the root file's rows
	const { workspace, buildRootFolder, dependencyRows, rootDependencies, rootRowCount } = gradleProject
	const { inheritedWorkspaces, packageCoverageGaps } = gradleDependencies
	const projectRead = { gradleProject, pomReader }
	pomReader.addInheritedRows(rootRowCount)
	const ownPackages = listPackages({ ...projectRead, dependencyRows, packageCoverageGaps })
	const rootPackages = listPackages({ ...projectRead, dependencyRows: rootDependencies, packageCoverageGaps: [] })

	// a block of the root build file passes its packages on. the root project keeps the other ones for itself
	const sharedPackageNames = new Set(rootPackages.map(toMavenPackageName))
	inheritedWorkspaces.set(
		workspace,
		sharedPackageNames.size ? [{ workspace: buildRootFolder, sharedPackageNames }] : [],
	)

	// decide the version of each package
	const gradlePackages = [...ownPackages, ...rootPackages]
	const versionDecisions = await decideGradleVersions({ ...projectRead, gradlePackages })
	const toDeclaredPackage = (gradlePackage: GradlePackage): DeclaredPackage => ({
		gradlePackage,
		workspace,
		declaredVersion: versionDecisions.get(toManagementKey(gradlePackage)),
	})

	// add the packages and then the BOMs, which hold no class
	const toDependencyOptions = toDependencyOptionsReader(files, gradleProject)
	const ownDependencies = listFirstRows(ownPackages).map(toDeclaredPackage)
	for (const declaredPackage of [...ownDependencies, ...listBomPackages(gradleDependencies, gradleProject)]) {
		addJvmDependency(gradleDependencies, toDependencyOptions(declaredPackage))
	}

	// keep the packages of the root file until its own row of each one is read. every row counts toward the package
	// limit, and a gap names the project's own file
	for (const rootPackage of rootPackages) {
		const declaredAt = { filePath: gradleProject.buildFilePath }
		gradleDependencies.inheritedPackages.push({ ...toDependencyOptions(toDeclaredPackage(rootPackage)), declaredAt })
	}
}

// a version is installed only if the project's own lock confirms it. the lock decides over what the build asks for
function toDependencyOptionsReader(
	files: Map<string, string>,
	{ workspace: projectWorkspace, buildRootFolder, javaRelease }: GradleProject,
): (declaredPackage: DeclaredPackage) => AddJvmDependencyOptions {
	const lockText = files.get(posix.join(projectWorkspace, "gradle.lockfile"))
	const gradleLock = readGradleLock(lockText)
	const workspaceFacts = { files, buildRootFolder, javaRelease, hasGradleLock: lockText !== undefined }
	const jvmWorkspaces = new Map<string, JvmWorkspace>()

	// cite the line that asks for the package
	return ({ gradlePackage, workspace, declaredVersion, isParentOrBom }) => {
		const { declaredAt } = gradlePackage
		const packageName = toMavenPackageName(gradlePackage)
		const lockedVersion = findLockedVersion(gradleLock, packageName)
		return {
			// the packages of one workspace share its facts
			jvmWorkspace: jvmWorkspaces.getOrInsertComputed(workspace, () =>
				toJvmWorkspace({ ...workspaceFacts, packageManager: "gradle", workspace }),
			),
			packageName,
			declaredAt,
			versionDecision: lockedVersion ? toInstalledVersion(lockedVersion, declaredVersion, declaredAt) : declaredVersion,
			isDeclaredPackageVersion: !lockedVersion,
			isParentOrBom,
		}
	}
}

function listBomPackages({ packageCoverageGaps }: JvmDependencies, gradleProject: GradleProject): DeclaredPackage[] {
	const bomRows = [...listSpringBoms(gradleProject), ...listPlatforms(gradleProject)]
	return bomRows.flatMap(({ bomPackage, declaredAt }): DeclaredPackage[] => {
		if (!bomPackage) {
			packageCoverageGaps.push(toComputedNameGap(declaredAt))
			return []
		}

		// a BOM that a block of the root build file names belongs to the root project
		const { filePath } = bomPackage.declaredAt
		const workspace = isGradleScript(filePath) ? posix.dirname(filePath) : gradleProject.workspace
		const declaredVersion = decideWrittenVersion(gradleProject.propertyModel, bomPackage)
		return [{ gradlePackage: bomPackage, workspace, declaredVersion, isParentOrBom: true }]
	})
}

// the lock names the version. the line that asks for a version stays the line to cite
function toInstalledVersion(
	lockedVersion: LockedVersion,
	declaredVersion: VersionDecision | undefined,
	declaredAt: DeclarationLine,
): VersionDecision {
	if ("packageCoverageReason" in lockedVersion) {
		return lockedVersion
	}
	const versionDeclaration =
		declaredVersion && "versionDeclaration" in declaredVersion ? declaredVersion.versionDeclaration : declaredAt
	return { packageVersion: lockedVersion.packageVersion, versionDeclaration }
}

type ListPackagesOptions = Omit<AddProjectDependenciesOptions, "files"> & {
	dependencyRows: GradleDependencyRow[]
	packageCoverageGaps: PackageCoverageGap[]
}

// list the packages that each row names. two rows can name one package at different versions, and a row that names a
// project of the repository names no package
function listPackages({
	gradleProject,
	pomReader,
	dependencyRows,
	packageCoverageGaps,
}: ListPackagesOptions): GradlePackage[] {
	const gradlePackages: GradlePackage[] = []
	const readAccessors = new Set<string>()
	for (const dependencyRow of dependencyRows.filter(({ projectPath }) => !projectPath)) {
		// a second row for one accessor adds nothing. a bundle can name every library of the catalog
		const { catalogAccessor } = dependencyRow
		if (catalogAccessor && readAccessors.has(catalogAccessor)) {
			continue
		}
		if (catalogAccessor) {
			readAccessors.add(catalogAccessor)
		}

		// a name that the build computes cannot be looked up
		const rowPackages = listRowPackages(gradleProject, dependencyRow)
		if (!rowPackages) {
			packageCoverageGaps.push(toComputedNameGap(dependencyRow))
			continue
		}

		// a module of the repository is no package
		for (const rowPackage of rowPackages.filter((mavenArtifact) => !pomReader.isRepositoryArtifact(mavenArtifact))) {
			gradlePackages.push(rowPackage)
		}
	}
	return gradlePackages
}

// the first row of a package is the declaration to cite if no other one decides its version
function listFirstRows(gradlePackages: GradlePackage[]): GradlePackage[] {
	return [...Map.groupBy(gradlePackages, toMavenPackageName).values()].flatMap(([firstRow]) => firstRow ?? [])
}

function toComputedNameGap(declaredAt: DeclarationLine): PackageCoverageGap {
	return toDeclarationGap({ declaredAt, packageCoverageReason: "Couldn’t resolve the name of this dependency." })
}
