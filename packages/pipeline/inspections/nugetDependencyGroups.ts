// choose the packages that a NuGet release needs for one target framework
import { canUseDotnetFramework, type DotnetFramework, toDotnetFramework } from "./dotnetFrameworks"
import { compareNugetVersions } from "./nugetVersions"

/** A package that a release needs, with the versions that it allows. */
export type NugetDependency = { packageName: string; versionRange: string }

/** The packages that a release needs for one target framework. A group with no framework counts for every project. */
export type NugetDependencyGroup = { targetFramework?: string; dependencies: NugetDependency[] }

/**
 * Finds the group that NuGet takes for a project's target framework, or undefined if none fits. A group of the
 * project's own family comes before .NET Standard, then the newest framework wins.
 */
export function findNugetDependencyGroup(
	dependencyGroups: NugetDependencyGroup[],
	projectFramework: DotnetFramework,
): NugetDependencyGroup | undefined {
	let nearestGroup: NugetDependencyGroup | undefined
	let nearestFramework: DotnetFramework | undefined
	for (const dependencyGroup of dependencyGroups) {
		const packageFramework = toDotnetFramework(dependencyGroup.targetFramework ?? "")
		if (!packageFramework) {
			// a group with no framework is the last choice. a framework that .NET does not have fits no project
			nearestGroup ??= dependencyGroup.targetFramework ? undefined : dependencyGroup
			continue
		}

		// keep the group whose framework is nearest to the project's
		if (
			canUseDotnetFramework(projectFramework, packageFramework) &&
			(!nearestFramework || isNearerFramework(packageFramework, nearestFramework, projectFramework))
		) {
			nearestGroup = dependencyGroup
			nearestFramework = packageFramework
		}
	}

	return nearestGroup
}

// compare two frameworks that the project can use
function isNearerFramework(
	firstFramework: DotnetFramework,
	secondFramework: DotnetFramework,
	projectFramework: DotnetFramework,
): boolean {
	const [isFirstOwnFamily, isSecondOwnFamily] = [firstFramework, secondFramework].map(
		(comparedFramework) => comparedFramework.family === projectFramework.family,
	)
	if (isFirstOwnFamily !== isSecondOwnFamily) {
		return !!isFirstOwnFamily
	}

	// a framework for the project's operating system is nearer than the same version for every system
	const versionOrder = compareNugetVersions(firstFramework.version, secondFramework.version)
	const platformOrder =
		Number(!!firstFramework.platformName) - Number(!!secondFramework.platformName) ||
		compareNugetVersions(firstFramework.platformVersion ?? "", secondFramework.platformVersion ?? "")
	return (versionOrder || platformOrder) > 0
}
