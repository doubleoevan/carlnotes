// bind each package use in Java and Kotlin code to the Maven dependency whose published jar holds the package
import { isReviewedArtifact, listPackageArtifacts } from "./javaPackageArtifacts"
import { findNearestDependencyKey, type JvmDependencies, type PackageWorkspace } from "./jvmDependencyRows"
import type { PackageUsage } from "./packageCallSites"
import type { PackageDependency } from "./packageDependencies"
import { isJvmSourcePath, workspaceForFile } from "./packageManifestPaths"

type BindJvmCallSitesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	// bindJvmCallSites fills the call sites of each dependency and adds a gap for each unread file
	jvmDependencies: JvmDependencies
}

/**
 * Attaches each use to a dependency if the file's workspace declares exactly one artifact that can hold the use.
 */
export function bindJvmCallSites({ files, packageUsage, jvmDependencies }: BindJvmCallSitesOptions): void {
	const listFileWorkspaces = toFileWorkspaceReader(files, jvmDependencies)
	const artifactNamesByUse = new Map<string, string[]>()
	for (const { ecosystem, packageName, filePath, symbolName, line, api: apiName } of packageUsage.packageCallSites) {
		if (ecosystem !== "maven" || !files.has(filePath)) {
			continue
		}

		// name the declared artifacts that can hold the class or the function
		const artifactNames = artifactNamesByUse.getOrInsertComputed(packageName, listPackageArtifacts)
		const ownerKeys = artifactNames.flatMap(
			(artifactName) => findNearestDependencyKey(jvmDependencies, listFileWorkspaces(filePath), artifactName) ?? [],
		)

		// an owner at an unknown version has no row to bind to
		const ownerDependencies = ownerKeys.flatMap((ownerKey) => jvmDependencies.dependencies.get(ownerKey) ?? [])
		const [ownerDependency] = ownerDependencies
		if (!ownerDependency || ownerKeys.length > 1) {
			markIncomplete(ownerDependencies)
			continue
		}

		// name a member with its class. the line of a call holds the member's name and often not the class
		const isMember = !packageName.endsWith(`.${apiName}`)
		ownerDependency.packageCallSites.push({
			filePath,
			symbolName: isMember ? `${symbolName}.${apiName}` : symbolName,
			line,
			api: apiName,
		})
	}

	// an unread file can use any package of its workspace
	const unreadWorkspaces = new Set<string>()
	for (const filePath of packageUsage.unreadPaths.filter(isJvmSourcePath)) {
		for (const { workspace } of listFileWorkspaces(filePath)) {
			unreadWorkspaces.add(workspace)
		}
		jvmDependencies.packageCoverageGaps.push({
			filePath,
			packageCoverageReason: "Couldn’t parse this file to check package usage.",
		})
	}

	// the table names no package of the other artifacts. a parent and a BOM have none
	const dependencies = [...jvmDependencies.dependencies.values()]
	markIncomplete(
		dependencies.filter(
			({ workspace, packageName, isParentOrBom }) =>
				unreadWorkspaces.has(workspace) || (!isParentOrBom && !isReviewedArtifact(packageName)),
		),
	)
}

function markIncomplete(dependencies: PackageDependency[]): void {
	for (const dependency of dependencies) {
		dependency.isPackageCallCoverageIncomplete = true
	}
}

// list the workspaces whose packages a file can use, nearest first. its own comes before the ones that pass packages on
function toFileWorkspaceReader(
	files: Map<string, string>,
	{ inheritedWorkspaces }: JvmDependencies,
): (filePath: string) => PackageWorkspace[] {
	const workspacesByFile = new Map<string, PackageWorkspace[]>()
	return (filePath) =>
		workspacesByFile.getOrInsertComputed(filePath, () => {
			const workspace = workspaceForFile(files, filePath)
			return [{ workspace }, ...(inheritedWorkspaces.get(workspace) ?? [])]
		})
}
