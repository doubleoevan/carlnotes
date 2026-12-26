// find the declared package that a used name comes from. the project, or a project that it references, declares the
// package that ships the name or a package that brings that package in
import { posix } from "node:path"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { appendItems } from "./appendItems"
import type { DotnetDependencies } from "./dotnetDependencies"
import type { LockedFramework } from "./nugetLock"
import {
	areBuiltTogether,
	isSharedFrameworkPackage,
	listNeededPackages,
	type NugetPackageMajor,
} from "./nugetPackageTable"
import type { PackageDependency } from "./packageDependencies"
import { spendSteps, type WorkBudget } from "./workBudget"

/**
 * A declared package by its lower-case name, with a dependency for each version that the project's target frameworks
 * install. A package that can't be compared has none.
 */
export type DeclaredPackage = { packageName: string; packageDependencies: PackageDependency[] }

/** Finds what the code of a project folder can use. */
export type PackageOriginFinder = {
	// list the folder and the folders of the projects that it references, the nearest first and then by path
	listReachableFolders: (projectFolder: string) => string[]
	// list the declared packages that a used name can come from. packageNames are the packages that ship the name. more
	// than one declared package leaves the use open
	listDeclaredPackages: (projectFolder: string, packageNames: string[]) => DeclaredPackage[]
}

type PackageOriginOptions = {
	dotnetDependencies: DotnetDependencies
	packageManifests: SourceReaderPackageManifest[]
	workBudget: WorkBudget
}

// what the projects of one folder declare, by the lower-case name of each package
type ProjectFolder = { declaredPackages: Map<string, DeclaredPackage>; referencedFolders: string[] }

// where a project has a package from
type PackageOrigin = { packageName: string; declaredPackages: DeclaredPackage[]; isTransitivePackage: boolean }

// a package that a declared one brings in, and how many steps away it is
type TransitivePackage = NugetPackageMajor & { stepCount: number }

// how far to follow the packages that a package brings in. Grpc.AspNetCore brings its own exception in after four steps,
// and a fifth step explains no more uses in public apps
const MAX_STEPS = 4

/**
 * Creates the lookup of the declared packages that a project folder's code uses. NuGet passes the packages of a
 * referenced project on, so they count too.
 */
export function createPackageOriginFinder({
	dotnetDependencies,
	packageManifests,
	workBudget,
}: PackageOriginOptions): PackageOriginFinder {
	const projectFolders = readProjectFolders(dotnetDependencies, packageManifests)
	const reachableFolders = new Map<string, string[]>()
	const transitivePackages = new Map<DeclaredPackage, Map<string, TransitivePackage>[]>()

	const listReachableFolders = (projectFolder: string): string[] =>
		reachableFolders.getOrInsertComputed(projectFolder, () =>
			readReachableFolders(projectFolder, projectFolders, workBudget),
		)

	// each installed version of a package can bring other packages in
	const findTransitivePackage = (
		declaredPackage: DeclaredPackage,
		packageName: string,
	): TransitivePackage | undefined =>
		transitivePackages
			.getOrInsertComputed(declaredPackage, () =>
				readTransitivePackages(declaredPackage, dotnetDependencies, workBudget),
			)
			.find((packagesByName) => packagesByName.has(packageName))
			?.get(packageName)

	// list the declared packages that bring a package in. only the nearest project that has such packages counts
	function listParentPackages(searchedFolders: string[], packageName: string): ParentPackage[] {
		for (const searchedFolder of searchedFolders) {
			const folderPackages = [...(projectFolders.get(searchedFolder)?.declaredPackages.values() ?? [])]
			if (!spendSteps(workBudget, folderPackages.length)) {
				return []
			}

			// each package of the project can bring it in
			const parentPackages = folderPackages.flatMap((declaredPackage) => {
				const transitivePackage = findTransitivePackage(declaredPackage, packageName)
				return transitivePackage ? { declaredPackage, transitivePackage } : []
			})

			// go on to a farther project only if this one has no such package
			if (parentPackages.length) {
				return parentPackages
			}
		}
		return []
	}

	function findPackageOrigin(searchedFolders: string[], packageName: string): PackageOrigin | undefined {
		// every folder can declare the package
		if (!spendSteps(workBudget, searchedFolders.length)) {
			return undefined
		}

		// a project that declares the package itself comes first, also if the package can't be compared
		const declaredPackage = searchedFolders
			.map((searchedFolder) => projectFolders.get(searchedFolder)?.declaredPackages.get(packageName))
			.find((folderPackage) => !!folderPackage)
		if (declaredPackage) {
			return { packageName, declaredPackages: [declaredPackage], isTransitivePackage: false }
		}

		// the types of .NET and ASP.NET Core need no declared package
		if (isSharedFrameworkPackage(packageName)) {
			return undefined
		}

		// then the nearest project whose packages bring it in
		const parentPackages = listParentPackages(searchedFolders, packageName)
		return parentPackages.length
			? { packageName, declaredPackages: chooseParentPackages(parentPackages), isTransitivePackage: true }
			: undefined
	}

	function listDeclaredPackages(projectFolder: string, packageNames: string[]): DeclaredPackage[] {
		const reachableFolders = listReachableFolders(projectFolder)
		const packageOrigins = packageNames.flatMap((packageName) => findPackageOrigin(reachableFolders, packageName) ?? [])

		// two packages can ship one name, as Serilog.Sinks.Console and the Serilog that it brings in do. a declared package
		// has the use if it brings every other one in
		const outerOrigin = packageOrigins.find(
			({ packageName, declaredPackages: [declaredPackage], isTransitivePackage }) => {
				const otherOrigins = packageOrigins.filter((packageOrigin) => packageOrigin.packageName !== packageName)
				return (
					declaredPackage &&
					!isTransitivePackage &&
					otherOrigins.every((otherOrigin) => findTransitivePackage(declaredPackage, otherOrigin.packageName))
				)
			},
		)

		// a search that ran out of work can miss the package that has the use
		if (workBudget.remainingSteps <= 0) {
			return []
		}

		// more than one package leaves the use open
		const possibleOrigins = outerOrigin ? [outerOrigin] : packageOrigins
		return [...new Set(possibleOrigins.flatMap((possibleOrigin) => possibleOrigin.declaredPackages))]
	}
	return { listReachableFolders, listDeclaredPackages }
}

function readProjectFolders(
	{ dependencies: packageDependencies, skippedPackagesByFolder }: DotnetDependencies,
	packageManifests: SourceReaderPackageManifest[],
): Map<string, ProjectFolder> {
	const projectFolders = new Map<string, ProjectFolder>()
	const toProjectFolder = (folderPath: string): ProjectFolder =>
		projectFolders.getOrInsertComputed(folderPath, () => ({ declaredPackages: new Map(), referencedFolders: [] }))

	// a folder can hold several projects
	for (const packageManifest of packageManifests) {
		if (packageManifest.manifestKind === "dotnetBuildFile" && packageManifest.projectPaths.length) {
			const { referencedFolders } = toProjectFolder(posix.dirname(packageManifest.path))
			appendItems(
				referencedFolders,
				packageManifest.projectPaths.map((projectPath) => posix.dirname(projectPath)),
			)
		}
	}

	const toDeclaredPackage = (folderPath: string, packageName: string): DeclaredPackage =>
		toProjectFolder(folderPath).declaredPackages.getOrInsertComputed(packageName, () => ({
			packageName,
			packageDependencies: [],
		}))

	// list the installed versions of each package that can be compared
	for (const packageDependency of packageDependencies.values()) {
		const { workspace: folderPath, packageName } = packageDependency
		toDeclaredPackage(folderPath, packageName.toLowerCase()).packageDependencies.push(packageDependency)
	}

	// a package that can't be compared is declared with no installed version, so no other package has its uses
	for (const [folderPath, skippedPackages] of skippedPackagesByFolder) {
		for (const packageName of skippedPackages) {
			toDeclaredPackage(folderPath, packageName)
		}
	}
	return projectFolders
}

function readReachableFolders(
	startFolder: string,
	projectFolders: ReadonlyMap<string, ProjectFolder>,
	workBudget: WorkBudget,
): string[] {
	const reachableFolders = new Set([startFolder])
	let nextFolders = [startFolder]
	while (nextFolders.length) {
		const referencedFolders = nextFolders.flatMap(
			(folderPath) => projectFolders.get(folderPath)?.referencedFolders ?? [],
		)
		if (!spendSteps(workBudget, referencedFolders.length)) {
			break
		}

		// the folders that are equally far away stand by path
		nextFolders = [...new Set(referencedFolders).difference(reachableFolders)].sort()
		for (const folderPath of nextFolders) {
			reachableFolders.add(folderPath)
		}
	}
	return [...reachableFolders]
}

// list the packages that each installed version of a package brings in
function readTransitivePackages(
	{ packageName, packageDependencies }: DeclaredPackage,
	dotnetDependencies: DotnetDependencies,
	workBudget: WorkBudget,
): Map<string, TransitivePackage>[] {
	if (packageDependencies.length) {
		return packageDependencies.map((packageDependency) =>
			readVersionPackages(packageDependency, dotnetDependencies, workBudget),
		)
	}

	// a package that can't be compared counts as the newest release of the table
	const startPackage = { packageName, majorVersion: undefined }
	return [followNeededPackages({ startPackage, listNextPackages: listNeededPackages, workBudget })]
}

// list the packages that one version brings in. the project's lock knows them best, and the table knows the common ones
function readVersionPackages(
	{ packageName, installedPackageVersion, workspace: workspaceFolder }: PackageDependency,
	{ lockedFrameworksByFolder }: DotnetDependencies,
	workBudget: WorkBudget,
): Map<string, TransitivePackage> {
	const startPackage = { packageName: packageName.toLowerCase(), majorVersion: toMajorVersion(installedPackageVersion) }
	const folderFrameworks = lockedFrameworksByFolder.get(workspaceFolder) ?? []
	const lockedFrameworks = spendSteps(workBudget, folderFrameworks.length)
		? folderFrameworks.filter(
				({ packagesByName }) => packagesByName.get(startPackage.packageName)?.resolved === installedPackageVersion,
			)
		: []

	// look a package that the lock does not have up in the table
	if (!lockedFrameworks.length) {
		return followNeededPackages({ startPackage, listNextPackages: listNeededPackages, workBudget })
	}

	// follow each target framework by itself, because one can need a package that another one does not
	const transitivePackages = new Map<string, TransitivePackage>()
	for (const lockedFramework of lockedFrameworks) {
		const listNextPackages = (nugetPackage: NugetPackageMajor): NugetPackageMajor[] =>
			listLockedPackages(nugetPackage, lockedFramework)
		for (const [neededName, neededPackage] of followNeededPackages({ startPackage, listNextPackages, workBudget })) {
			// keep the shortest way to a package
			const knownPackage = transitivePackages.get(neededName)
			if (!knownPackage || neededPackage.stepCount < knownPackage.stepCount) {
				transitivePackages.set(neededName, neededPackage)
			}
		}
	}
	return transitivePackages
}

type FollowNeededPackagesOptions = {
	startPackage: NugetPackageMajor
	listNextPackages: (nugetPackage: NugetPackageMajor) => NugetPackageMajor[]
	workBudget: WorkBudget
}

function followNeededPackages({
	startPackage,
	listNextPackages,
	workBudget,
}: FollowNeededPackagesOptions): Map<string, TransitivePackage> {
	// the list grows while the loop reads it, the nearest packages first, so each package keeps its shortest way
	const transitivePackages = new Map<string, TransitivePackage>()
	const foundPackages: TransitivePackage[] = [{ ...startPackage, stepCount: 0 }]
	for (const { stepCount, ...foundPackage } of foundPackages) {
		const neededPackages = stepCount < MAX_STEPS ? listNextPackages(foundPackage) : []
		if (!spendSteps(workBudget, 1 + neededPackages.length)) {
			break
		}

		for (const neededPackage of neededPackages) {
			// several packages can need the same one
			if (transitivePackages.has(neededPackage.packageName)) {
				continue
			}

			// follow a new one after those that are as near
			const transitivePackage = { ...neededPackage, stepCount: stepCount + 1 }
			transitivePackages.set(neededPackage.packageName, transitivePackage)
			foundPackages.push(transitivePackage)
		}
	}
	return transitivePackages
}

function listLockedPackages(
	{ packageName }: NugetPackageMajor,
	{ packagesByName }: LockedFramework,
): NugetPackageMajor[] {
	const neededNames = packagesByName.get(packageName)?.neededNames ?? []
	return neededNames.map((neededName) => ({
		packageName: neededName,
		majorVersion: toMajorVersion(packagesByName.get(neededName)?.resolved),
	}))
}

type ParentPackage = { declaredPackage: DeclaredPackage; transitivePackage: TransitivePackage }

// several declared packages can bring in the used package, as each database provider brings in Entity Framework. choose
// the one that was built from the same commit. return them all if none was
function chooseParentPackages(parentPackages: ParentPackage[]): DeclaredPackage[] {
	const declaredPackages = parentPackages.map(({ declaredPackage }) => declaredPackage)
	if (declaredPackages.length === 1) {
		return declaredPackages
	}

	// NuGet installs the highest of the versions that are asked for. a package that can't be compared asks for an unknown one
	const comparablePackages = parentPackages.filter(({ declaredPackage }) => declaredPackage.packageDependencies.length)
	const [usedPackage] = comparablePackages
		.map(({ transitivePackage }) => transitivePackage)
		.toSorted(
			(firstPackage, secondPackage) => Number(secondPackage.majorVersion ?? 0) - Number(firstPackage.majorVersion ?? 0),
		)

	// more than one package can be built with that version
	const [nearestPackage] = comparablePackages
		.filter(({ declaredPackage: { packageName, packageDependencies } }) => {
			const majorVersion = toMajorVersion(packageDependencies[0]?.installedPackageVersion)
			return usedPackage && areBuiltTogether(usedPackage, { packageName, majorVersion })
		})
		.toSorted(compareParentPackages)

	// return every package if none was built from the same commit
	return nearestPackage ? [nearestPackage.declaredPackage] : declaredPackages
}

// take the fewest steps first and then the first name
function compareParentPackages(firstPackage: ParentPackage, secondPackage: ParentPackage): number {
	const [firstName, secondName] = [firstPackage.declaredPackage.packageName, secondPackage.declaredPackage.packageName]
	return (
		firstPackage.transitivePackage.stepCount - secondPackage.transitivePackage.stepCount ||
		Number(firstName > secondName) - Number(firstName < secondName)
	)
}

function toMajorVersion(packageVersion: string | undefined): string | undefined {
	return packageVersion?.split(".")[0]
}
