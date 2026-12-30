// find the package changes of Maven and Gradle builds with one lookup for each version of a package
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { readGradleDependencies } from "./gradleDependencies"
import { bindJvmCallSites } from "./jvmCallSites"
import type { JvmDependencies } from "./jvmDependencyRows"
import { createMavenCentralReader, type MavenCentralReader } from "./mavenCentralReader"
import { readMavenDependencies } from "./mavenDependencies"
import { createMavenEvidenceReader } from "./mavenPackageEvidence"
import { type MavenCoordinate, toMavenCoordinate, toMavenPackageName } from "./mavenRegistry"
import type { PackageUsage } from "./packageCallSites"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { addPackageChanges, createPackageChangeList, type PackageChangeList } from "./packageChangeList"
import { recordReleaseGaps } from "./packageCoverage"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import { createReleaseEnginesReader, type PackageReleaseEvidence } from "./packageReleaseEvidence"

type LoadMavenPackageChangesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}

type MavenPackageChanges = {
	// the packages of every Maven module and Gradle project
	dependencies: PackageDependency[]
	packageChanges: InspectionPackageChange[]
	// Maven Central listed the installed version of at least one package
	hasEvidence: boolean
	// a build file left a package or its version unknown
	hasUnknownPackages: boolean
}

/**
 * Reads the packages of every Maven module and Gradle project and collects their changes.
 */
export async function loadMavenPackageChanges({
	files,
	packageUsage,
	packageChangeRead,
	packageCoverageGaps,
	signal,
}: LoadMavenPackageChangesOptions): Promise<MavenPackageChanges> {
	// every step shares one reader of Maven Central, so a registry that stays down is asked once
	const { isPrivate, asOf } = packageChangeRead
	const mavenCentralReader =
		packageChangeRead.mavenCentralReader ?? createMavenCentralReader({ isRepositoryPublic: !isPrivate, signal })
	const jvmDependencies = await readJvmDependencies({ files, packageUsage, mavenCentralReader })
	const hasUnknownPackages = jvmDependencies.packageCoverageGaps.length > 0

	// read every build before binding the uses. a use can belong to a package of another folder
	bindJvmCallSites({ files, packageUsage, jvmDependencies })
	for (const packageCoverageGap of jvmDependencies.packageCoverageGaps) {
		packageCoverageGaps.push(packageCoverageGap)
	}

	// look each version of a package up once no matter how many workspaces use it
	const loadReleaseEvidence = toReleaseEvidenceLoader({ packageChangeRead, mavenCentralReader, packageCoverageGaps })
	const dependencies = [...jvmDependencies.dependencies.values()]
	const packageChangeList = createPackageChangeList(packageCoverageGaps)
	let hasEvidence = false
	for (const versionDependencies of Map.groupBy(dependencies, toPackageVersionKey).values()) {
		// a full list takes no change of another version
		if (packageChangeList.remainingSteps <= 0) {
			break
		}
		const hasListedChanges = await addVersionChanges({
			packageChangeList,
			versionDependencies,
			loadReleaseEvidence,
			asOf,
		})
		hasEvidence ||= hasListedChanges
	}
	return { dependencies, packageChanges: packageChangeList.packageChanges, hasEvidence, hasUnknownPackages }
}

type ReadBuildsOptions = Pick<LoadMavenPackageChangesOptions, "files" | "packageUsage"> & {
	mavenCentralReader: MavenCentralReader
}

// read the builds of both tools
export async function readJvmDependencies({
	files,
	packageUsage,
	mavenCentralReader,
}: ReadBuildsOptions): Promise<JvmDependencies> {
	const buildRead = { files, packageManifests: packageUsage.packageManifests, mavenCentralReader }
	const mavenModules = await readMavenDependencies(buildRead)
	const gradleProjects = await readGradleDependencies(buildRead)

	// a folder can hold a build of each tool for the same code. its pom.xml decides a package whose version both know
	return {
		dependencies: new Map([...gradleProjects.dependencies, ...mavenModules.dependencies]),
		unknownVersionKeys: gradleProjects.unknownVersionKeys.union(mavenModules.unknownVersionKeys),
		inheritedWorkspaces: new Map([...gradleProjects.inheritedWorkspaces, ...mavenModules.inheritedWorkspaces]),
		packageCoverageGaps: [...mavenModules.packageCoverageGaps, ...gradleProjects.packageCoverageGaps],
	}
}

// reads the releases of a package, or returns null after recording why nothing is known about them
type ReleaseEvidenceLoader = (installedCoordinate: MavenCoordinate) => Promise<PackageReleaseEvidence | null>

function toReleaseEvidenceLoader({
	packageChangeRead: { asOf, loadMavenEvidence },
	mavenCentralReader,
	packageCoverageGaps,
}: Pick<LoadMavenPackageChangesOptions, "packageChangeRead" | "packageCoverageGaps"> & {
	mavenCentralReader: MavenCentralReader
}): ReleaseEvidenceLoader {
	const readMavenEvidence = loadMavenEvidence ?? createMavenEvidenceReader({ mavenCentralReader, asOf })
	return async (installedCoordinate) => {
		// return the releases if Maven Central lists the version
		const evidenceRead = await readMavenEvidence(installedCoordinate)
		if ("releaseEvidence" in evidenceRead) {
			return evidenceRead.releaseEvidence
		}

		// record why nothing is known about the package
		const { packageCoverageReason } = evidenceRead
		packageCoverageGaps.push({ packageName: toMavenPackageName(installedCoordinate), packageCoverageReason })
		return null
	}
}

type AddVersionChangesOptions = {
	packageChangeList: PackageChangeList
	// one package at one version in each workspace that uses it
	versionDependencies: PackageDependency[]
	loadReleaseEvidence: ReleaseEvidenceLoader
	asOf?: Date
}

// add the changes in every workspace, and return whether Maven Central lists the installed version
async function addVersionChanges({
	packageChangeList,
	versionDependencies,
	loadReleaseEvidence,
	asOf,
}: AddVersionChangesOptions): Promise<boolean> {
	// every workspace shares the package and its version
	const [firstDependency] = versionDependencies
	if (!firstDependency) {
		return false
	}
	const { packageName, installedPackageVersion } = firstDependency

	// read the releases once
	const installedCoordinate = toMavenCoordinate({ packageName, packageVersion: installedPackageVersion })
	const releaseEvidence = await loadReleaseEvidence(installedCoordinate)
	if (!releaseEvidence) {
		return false
	}

	// record the gaps once. they are the same in every workspace
	const { packageCoverageGaps } = packageChangeList
	await recordReleaseGaps({ packageCoverageGaps, dependencies: [firstDependency], releaseEvidence, asOf })
	const { packageMetadataByVersion, packageRepositoryUrl } = releaseEvidence
	const installedMetadata = packageMetadataByVersion[installedPackageVersion]
	if (!installedMetadata) {
		return false
	}

	// read the artifact that the author moved the package to
	// ponytail: a successor that moved again gives a review with no name. follow the chain if builds hit one
	const { replacementPackageName, replacementPackageVersion: replacementVersion = "" } = installedMetadata
	const replacementEvidence = replacementPackageName
		? await loadReleaseEvidence(
				toMavenCoordinate({ packageName: replacementPackageName, packageVersion: replacementVersion }),
			)
		: null

	// each workspace's own uses decide which changes matter to it
	for (const dependency of versionDependencies) {
		const packageChanges = packageChangeCandidates(
			dependency,
			releaseEvidence,
			replacementPackageName,
			replacementEvidence ?? undefined,
			asOf,
		)
		dependency.readReleaseEngines = createReleaseEnginesReader({ packageChanges, releaseEvidence, replacementEvidence })
		if (!(await addPackageChanges({ packageChangeList, packageChanges, packageRepositoryUrl }))) {
			break
		}
	}
	return true
}
