// bind each use of a NuGet package in C# code to the declared package that the file's project has it from
import type { SourceReaderPackageCallSite } from "@carlnotes/contracts/sourceReader"
import { appendItems } from "./appendItems"
import type { DotnetDependencies } from "./dotnetDependencies"
import { createPackageOriginFinder, type DeclaredPackage } from "./dotnetPackageOrigins"
import { isCsharpPath } from "./inspectionFileRules"
import { isListedNugetPackage } from "./nugetPackageTable"
import type { PackageUsage } from "./packageCallSites"
import { markCallsIncomplete, UNREAD_FILE_REASON } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { workspaceForFile } from "./packageManifestPaths"
import type { WorkBudget } from "./workBudget"

type BindDotnetCallSitesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	// bindDotnetCallSites fills the call sites of each dependency and adds a gap for each unread file
	dotnetDependencies: DotnetDependencies
}

// how many project references and packages the binding of one snapshot follows, which takes half a second and 300 MB at
// most. a public repository with 708 packages takes 90,000
const MAX_BINDING_STEPS = 1_000_000

/**
 * Attaches each use to the package that the file's project declares, or to the declared package that brings the used one
 * in. A use that two declared packages can have attaches to neither.
 */
export function bindDotnetCallSites({
	files: snapshotFiles,
	packageUsage,
	dotnetDependencies,
}: BindDotnetCallSitesOptions): void {
	const workBudget: WorkBudget = { remainingSteps: MAX_BINDING_STEPS }
	const { packageCallSites, incompletePackages, packageManifests, unreadPaths } = packageUsage
	const originFinder = createPackageOriginFinder({ dotnetDependencies, packageManifests, workBudget })
	const toProjectFolder = (filePath: string): string => workspaceForFile(snapshotFiles, filePath)

	// a project uses one package on many lines, so find each origin once. a use names every package that ships the name
	const declaredPackagesByFolderAndName = new Map<string, DeclaredPackage[]>()
	const listDeclaredPackages = (packageNames: string, filePath: string): DeclaredPackage[] => {
		const projectFolder = toProjectFolder(filePath)
		return declaredPackagesByFolderAndName.getOrInsertComputed(`${projectFolder}:${packageNames}`, () =>
			originFinder.listDeclaredPackages(projectFolder, packageNames.split(" ")),
		)
	}

	for (const packageCallSite of packageCallSites) {
		const { ecosystem: packageEcosystem, packageName: packageNames, filePath } = packageCallSite
		if (packageEcosystem === "nuget" && snapshotFiles.has(filePath)) {
			attachCallSite(packageCallSite, listDeclaredPackages(packageNames, filePath))
		}
	}

	// the reader lists a limited number of uses in one file and only the packages of the later uses. mark these packages
	for (const { ecosystem: packageEcosystem, packageName: packageNames, filePath } of incompletePackages) {
		if (packageEcosystem === "nuget" && snapshotFiles.has(filePath)) {
			markCallsIncomplete(listDependencies(listDeclaredPackages(packageNames, filePath)))
		}
	}

	// an unread file can use any package that its project can
	const unreadFiles = unreadPaths.filter(isCsharpPath)
	const unreadFolders = new Set(
		unreadFiles.flatMap((filePath) => originFinder.listReachableFolders(toProjectFolder(filePath))),
	)
	appendItems(
		dotnetDependencies.packageCoverageGaps,
		unreadFiles.map((filePath) => ({ filePath, packageCoverageReason: UNREAD_FILE_REASON })),
	)

	// mark every package whose uses can be missing. the reader finds no use of a package whose types it doesn't know
	const isBindingIncomplete = workBudget.remainingSteps <= 0
	markCallsIncomplete(
		[...dotnetDependencies.dependencies.values()].filter(
			({ packageName, workspace: workspaceFolder }) =>
				isBindingIncomplete || unreadFolders.has(workspaceFolder) || !isListedNugetPackage(packageName.toLowerCase()),
		),
	)
}

function attachCallSite(
	{ filePath, symbolName, line: callLine, api: calledApi }: SourceReaderPackageCallSite,
	declaredPackages: DeclaredPackage[],
): void {
	// leave out a use that two packages can have
	if (declaredPackages.length > 1) {
		markCallsIncomplete(listDependencies(declaredPackages))
		return
	}

	// name a member with its type, as release notes do
	const fullApi = symbolName === calledApi ? calledApi : `${symbolName}.${calledApi}`
	for (const packageDependency of listDependencies(declaredPackages)) {
		packageDependency.packageCallSites.push({ filePath, symbolName: fullApi, line: callLine, api: fullApi })
	}
}

function listDependencies(declaredPackages: DeclaredPackage[]): PackageDependency[] {
	return declaredPackages.flatMap(({ packageDependencies }) => packageDependencies)
}
