// decide the version that a Gradle build asks for. the dependency's own comes first, then a version of the build file,
// then a BOM's. a constraint can raise the first of them
import type { GradlePackage } from "./gradleCatalog"
import { type GradleBomRow, listPlatforms, listRowPackages, listSpringBoms } from "./gradlePackages"
import type { GradleProject } from "./gradleProjects"
import { type ModelProperties, toManagementKey } from "./mavenPomModel"
import type { MavenPomReader } from "./mavenPomReader"
import {
	decideBomVersions,
	decideWrittenVersion,
	type GradleBom,
	INEXACT_VERSION_REASON,
	type VersionDecision,
} from "./mavenPomVersions"
import { toMavenPackageName } from "./mavenRegistry"
import { compareMavenVersions } from "./mavenVersions"

type DecideGradleVersionsOptions = {
	gradleProject: GradleProject
	gradlePackages: GradlePackage[]
	pomReader: MavenPomReader
}

/**
 * Decides the version of each package by toManagementKey. A package that nothing gives a version has no decision.
 */
export async function decideGradleVersions({
	gradleProject,
	gradlePackages,
	pomReader,
}: DecideGradleVersionsOptions): Promise<Map<string, VersionDecision>> {
	// a dependency's own version decides first
	const constraintVersions = listManagedVersions(gradleProject, "constraint")
	const versionDecisions = decideOwnVersions({ gradleProject, gradlePackages, constraintVersions })
	const listOpenKeys = (): string[] =>
		gradlePackages.map(toManagementKey).filter((managementKey) => !versionDecisions.has(managementKey))

	// the dependency management plugin decides next. a version of the build file wins over the last BOM that manages the
	// name
	const managedVersions = listManagedVersions(gradleProject, "dependencyManagement")
	const springVersions = await decideBomVersions({
		pomReader,
		managementKeys: listOpenKeys().filter((managementKey) => !managedVersions.has(managementKey)),
		gradleBoms: listSpringBoms(gradleProject)
			.toReversed()
			.map((springBom) => toGradleBom(gradleProject, springBom)),
		propertyOverrides: toBomOverrides(gradleProject),
	})
	for (const managementKey of listOpenKeys()) {
		const versionDecision = managedVersions.get(managementKey)?.at(-1) ?? springVersions.get(managementKey)
		if (versionDecision) {
			versionDecisions.set(managementKey, versionDecision)
		}
	}

	// a constraint and a platform each ask for a version. Gradle takes the highest one if no platform is enforced
	const requestedVersions = await listRequestedVersions({
		gradleProject,
		pomReader,
		constraintVersions,
		managementKeys: listOpenKeys(),
	})
	for (const [managementKey, versionRequests] of requestedVersions) {
		versionDecisions.set(managementKey, selectHighestVersion(versionRequests))
	}
	return versionDecisions
}

type DecideOwnVersionsOptions = Pick<DecideGradleVersionsOptions, "gradleProject" | "gradlePackages"> & {
	constraintVersions: Map<string, VersionDecision[]>
}

// each row of a package can ask for a version, and so can a constraint. Gradle takes the highest one
function decideOwnVersions({
	gradleProject,
	gradlePackages,
	constraintVersions,
}: DecideOwnVersionsOptions): Map<string, VersionDecision> {
	const versionedPackages = gradlePackages.filter(({ version: packageVersion }) => !!packageVersion)
	return new Map(
		[...Map.groupBy(versionedPackages, toManagementKey)].map(([managementKey, packageRows]) => {
			const ownVersions = packageRows.map((packageRow) => decideWrittenVersion(gradleProject.propertyModel, packageRow))
			return [managementKey, selectHighestVersion([...ownVersions, ...(constraintVersions.get(managementKey) ?? [])])]
		}),
	)
}

// the versions that the build file sets for packages, in the order of the file
function listManagedVersions(
	gradleProject: GradleProject,
	managementSource: GradleProject["managedDependencies"][number]["source"],
): Map<string, VersionDecision[]> {
	const managedVersions = new Map<string, VersionDecision[]>()
	for (const managedRow of gradleProject.managedDependencies.filter(
		({ source: rowSource }) => rowSource === managementSource,
	)) {
		// a row with no version, such as a constraint with only a reason, sets nothing
		const managedPackages = listRowPackages(gradleProject, managedRow) ?? []
		for (const managedPackage of managedPackages.filter(({ version: packageVersion }) => !!packageVersion)) {
			const versionDecision = decideWrittenVersion(gradleProject.propertyModel, managedPackage)
			managedVersions.getOrInsertComputed(toManagementKey(managedPackage), () => []).push(versionDecision)
		}
	}
	return managedVersions
}

function toGradleBom(gradleProject: GradleProject, { bomPackage, declaredAt }: GradleBomRow): GradleBom {
	if (!bomPackage) {
		const packageCoverageReason = `Couldn’t read the BOM on line ${declaredAt.line} of ${declaredAt.filePath}.`
		return { packageCoverageReason }
	}

	// the version of the BOM decides what the BOM manages
	const versionDecision = decideWrittenVersion(gradleProject.propertyModel, bomPackage)
	if ("packageCoverageReason" in versionDecision) {
		return { packageCoverageReason: `Couldn’t resolve the version of ${toMavenPackageName(bomPackage)}.` }
	}
	const { groupId, artifactId } = bomPackage
	const bomCoordinate = { groupId, artifactId, version: versionDecision.packageVersion }
	return { bomCoordinate, declaredAt: versionDecision.versionDeclaration }
}

// a property of the build replaces a property of a BOM. one that the build sets for its BOMs alone wins
function toBomOverrides({ propertyModel, bomPropertyLayers }: GradleProject): ModelProperties[] {
	return [...bomPropertyLayers, ...propertyModel.propertyLayers]
}

type ListRequestedVersionsOptions = Omit<DecideGradleVersionsOptions, "gradlePackages"> & {
	constraintVersions: Map<string, VersionDecision[]>
	managementKeys: string[]
}

async function listRequestedVersions({
	gradleProject,
	pomReader,
	constraintVersions,
	managementKeys,
}: ListRequestedVersionsOptions): Promise<Map<string, VersionDecision[]>> {
	// start with the constraints on the open packages
	const openKeys = new Set(managementKeys)
	const versionRequests = new Map([...constraintVersions].filter(([managementKey]) => openKeys.has(managementKey)))

	// read each platform as published. the build's own properties change nothing there
	const enforcedVersions = new Map<string, VersionDecision>()
	const unknownVersions = new Map<string, VersionDecision>()
	for (const platformRow of listPlatforms(gradleProject)) {
		// a build with many platforms and packages can pass the row limit here
		if (pomReader.isRowLimitReached()) {
			break
		}

		// keep the first reason why a version is unknown
		const gradleBoms = [toGradleBom(gradleProject, platformRow)]
		for (const [managementKey, versionDecision] of await decideBomVersions({ pomReader, managementKeys, gradleBoms })) {
			if ("packageCoverageReason" in versionDecision) {
				unknownVersions.getOrInsert(managementKey, versionDecision)
				continue
			}

			// keep every version that a platform asks for and the first one that an enforced platform sets
			versionRequests.getOrInsertComputed(managementKey, () => []).push(versionDecision)
			if (platformRow.isEnforced) {
				enforcedVersions.getOrInsert(managementKey, versionDecision)
			}
		}
	}

	// no other request counts beside an enforced version
	for (const [managementKey, versionDecision] of enforcedVersions) {
		versionRequests.set(managementKey, [versionDecision])
	}

	// a platform that cannot be read may not name the package. its reason counts only if nothing else asks for a version
	for (const [managementKey, versionDecision] of unknownVersions) {
		versionRequests.getOrInsertComputed(managementKey, () => [versionDecision])
	}
	return versionRequests
}

function selectHighestVersion(versionRequests: VersionDecision[]): VersionDecision {
	let highestRequest: Exclude<VersionDecision, { packageCoverageReason: string }> | undefined
	for (const versionRequest of versionRequests) {
		// a request with an unknown version could be the highest one
		if ("packageCoverageReason" in versionRequest) {
			return versionRequest
		}

		// the first of two equal requests stays
		const highestVersion = highestRequest?.packageVersion
		if (!highestVersion || compareMavenVersions(versionRequest.packageVersion, highestVersion) > 0) {
			highestRequest = versionRequest
		}
	}
	return highestRequest ?? { packageCoverageReason: INEXACT_VERSION_REASON }
}
