// read what NuGet packages ship from nuget.org, for the tables that tie a type and its members in C# code to their
// package. no code of a package runs

import { basename } from "node:path"
import { type DotnetFramework, toDotnetFramework } from "@carlnotes/pipeline/inspections/dotnetFrameworks"
import {
	findNugetDependencyGroup,
	type NugetDependencyGroup,
} from "@carlnotes/pipeline/inspections/nugetDependencyGroups"
import { parseNugetSpecification } from "@carlnotes/pipeline/inspections/nugetSpecification"
import {
	compareNugetVersions,
	isStableNugetVersion,
	toLowestNugetVersion,
} from "@carlnotes/pipeline/inspections/nugetVersions"
import { type AssemblyTypes, readAssemblyTypes } from "./dotnetAssembly"
import { addDotnetMethods } from "./dotnetMethods"
import { toFullName } from "./dotnetSignatures"
import { type NugetPackageFiles, openNugetPackage, readPackageVersions } from "./nugetPackageFile"
import {
	addAssemblyTypes,
	createShippedTypes,
	type DotnetNames,
	type ShippedTypes,
	toExtensionName,
} from "./nugetShippedTypes"

// the kinds of projects that can use a package. a package can ship other types for .NET Framework than for .NET, and
// more of them for one operating system
const NEWEST_DOTNET: DotnetFramework = { family: ".NETCoreApp", version: "11.0" }
const PROJECT_FRAMEWORKS: DotnetFramework[] = [
	NEWEST_DOTNET,
	...["windows", "android", "ios", "maccatalyst"].map((platformName) => ({ ...NEWEST_DOTNET, platformName })),
	{ family: ".NETFramework", version: "4.8.1" },
]

// where a package keeps the assemblies that a project compiles against. the first folder wins
const ASSEMBLY_FOLDERS = ["ref", "lib"]

// the packages with the assemblies and the package lists of the shared frameworks
const ASP_NET_PACKAGE = "Microsoft.AspNetCore.App.Ref"
const FRAMEWORK_PACKAGES = ["Microsoft.NETCore.App.Ref", ASP_NET_PACKAGE]

// the packages with the assemblies of .NET, of its windows and of .NET Framework. a type of any other assembly comes
// from a package
const DOTNET_PACKAGES = [
	"Microsoft.NETCore.App.Ref",
	"Microsoft.WindowsDesktop.App.Ref",
	"Microsoft.NETFramework.ReferenceAssemblies.net481",
]

// .NET Framework holds the assemblies of MSBuild too, and every newer version of them comes from a package
const DOTNET_ASSEMBLY_PATTERN = /\/(?!Microsoft\.Build\b)([^/]+)\.dll$/i

// the names of this version need no package. .NET 10 has the types of System.Linq.Async itself, but a project for .NET
// 8 has them from the package
const FRAMEWORK_NAMES_VERSION = "8"

/** A version of a package with the packages that it brings in. */
export type NugetPackageVersion = {
	packageVersion: string
	commitId?: string
	// the lowest version that this one asks for, by the package's lower-case name. an open range has none
	neededVersions: Map<string, string | undefined>
}

/**
 * What the newest version of each major version of a package ships. The newest release comes first, and the prereleases
 * of a later major version follow it.
 */
export type NugetPackageTypes = ShippedTypes & { packageName: string; packageVersions: NugetPackageVersion[] }

/** What .NET and ASP.NET Core bring without a package, with the packages that a project of one of them has already. */
export type SharedFramework = DotnetNames & {
	packageNames: Set<string>
	// the assemblies of ASP.NET Core by the lower-case names of the packages that they replace
	aspNetAssemblies: Map<string, AssemblyTypes>
}

/**
 * Reads the newest version of each major version. A repository that has something to update runs an older version, and
 * the types that a later one no longer has matter most there.
 */
export async function readPackageTypes(
	packageName: string,
	sharedFramework: SharedFramework,
): Promise<NugetPackageTypes> {
	const packageTypes: NugetPackageTypes = {
		packageName: packageName.toLowerCase(),
		packageVersions: [],
		...createShippedTypes(),
	}

	// a package that .NET is made of ships the names of .NET
	const isFrameworkPackage = sharedFramework.packageNames.has(packageTypes.packageName)
	const dotnetNames = isFrameworkPackage
		? { ...sharedFramework, typeNames: new Set<string>(), extensionNames: new Set<string>() }
		: sharedFramework

	// .NET itself holds what comes after the last release of a package that it is made of
	const packageVersions = await readPackageVersions(packageName)
	const majorVersions = listMajorVersions(
		isFrameworkPackage ? packageVersions.filter(isStableNugetVersion) : packageVersions,
	)
	const replacingAssembly = findReplacingAssembly(packageTypes.packageName, majorVersions, sharedFramework)
	if (replacingAssembly) {
		addAssemblyTypes(packageTypes, replacingAssembly, 0, dotnetNames)
	}

	// each version comes after the assembly that replaces the package
	for (const [versionIndex, packageVersion] of majorVersions.entries()) {
		const versionRank = replacingAssembly ? versionIndex + 1 : versionIndex
		const packageFiles = await openNugetPackage(packageName, packageVersion)
		const { commit: commitId, dependencyGroups } = parseNugetSpecification(await readSpecification(packageFiles))
		packageTypes.packageVersions.push({ packageVersion, commitId, neededVersions: toNeededVersions(dependencyGroups) })

		// add one assembly after the other, because a package can hold large ones
		for (const assemblyPath of listAssemblyPaths(packageFiles.filePaths)) {
			const assemblyTypes = readAssemblyTypes(await packageFiles.readFile(assemblyPath))

			// a native library has no types
			if (assemblyTypes) {
				addAssemblyTypes(packageTypes, assemblyTypes, versionRank, dotnetNames)
			}
		}
	}
	return packageTypes
}

/**
 * Reads the packages, the assemblies and the names of the shared frameworks.
 */
export async function readSharedFramework(): Promise<SharedFramework> {
	const sharedFramework: SharedFramework = {
		packageNames: new Set(),
		aspNetAssemblies: new Map(),
		assemblyNames: new Set(),
		typeNames: new Set(),
		extensionNames: new Set(),
		dotnetMethods: new Map(),
	}
	await addDotnetAssemblies(sharedFramework)

	// the packages of .NET say what they replaced
	for (const packageName of FRAMEWORK_PACKAGES) {
		for (const packageVersion of listMajorVersions(await readPackageVersions(packageName))) {
			await addFrameworkPackage(sharedFramework, packageName, packageVersion)
		}
	}
	return sharedFramework
}

/**
 * Lists the newest release of each major version, the newest one first. Many apps run a prerelease for years before the
 * next major version is released, so the newest prerelease of a later major version comes right after the newest release.
 */
export function listMajorVersions(packageVersions: string[]): string[] {
	const sortedVersions = packageVersions.toSorted((firstVersion, secondVersion) =>
		compareNugetVersions(secondVersion, firstVersion),
	)
	const [newestRelease, ...olderReleases] = listNewestByMajor(sortedVersions.filter(isStableNugetVersion))

	// a major version after the newest release has only prereleases
	const laterPrereleases = listNewestByMajor(sortedVersions).filter(
		(packageVersion) =>
			!newestRelease || Number(toMajorVersion(packageVersion)) > Number(toMajorVersion(newestRelease)),
	)
	return [newestRelease ?? [], laterPrereleases, olderReleases].flat()
}

/**
 * Lists the assemblies that a project of .NET or of .NET Framework compiles against.
 */
export function listAssemblyPaths(filePaths: string[]): string[] {
	const assemblyPaths = PROJECT_FRAMEWORKS.flatMap((projectFramework) => {
		for (const assemblyFolder of ASSEMBLY_FOLDERS) {
			// NuGet chooses the folder of a package by the rule for its dependencies
			const frameworkFolders = listFrameworkFolders(filePaths, assemblyFolder)
			const folderGroups = frameworkFolders.map((targetFramework) => ({ targetFramework, dependencies: [] }))
			const frameworkFolder = findNugetDependencyGroup(folderGroups, projectFramework)?.targetFramework

			// list the assemblies of that folder
			if (frameworkFolder !== undefined) {
				const folderPath = [assemblyFolder, frameworkFolder].filter(Boolean).join("/").toLowerCase()
				return filePaths.filter((filePath) => isAssemblyInFolder(folderPath, filePath))
			}
		}
		return []
	})

	// two kinds of projects can use the same folder
	return [...new Set(assemblyPaths)]
}

// two target frameworks can ask for two versions of a package. NuGet installs the higher one. a phone or an older
// Windows platform brings in packages that no project of .NET has
function toNeededVersions(dependencyGroups: NugetDependencyGroup[]): NugetPackageVersion["neededVersions"] {
	const neededVersions: NugetPackageVersion["neededVersions"] = new Map()
	const dotnetGroups = dependencyGroups.filter(
		({ targetFramework }) => !targetFramework || toDotnetFramework(targetFramework),
	)

	// keep the highest version of each package
	for (const { packageName, versionRange } of dotnetGroups.flatMap((dotnetGroup) => dotnetGroup.dependencies)) {
		const lowestVersion = toLowestNugetVersion(versionRange)
		const otherVersion = neededVersions.get(packageName.toLowerCase())
		const isHigherVersion = !otherVersion || (lowestVersion && compareNugetVersions(lowestVersion, otherVersion) > 0)
		neededVersions.set(packageName.toLowerCase(), isHigherVersion ? lowestVersion : otherVersion)
	}
	return neededVersions
}

// each line of a framework's list holds a package and the version that the framework replaces
async function listReplacedPackages({ filePaths, readFile }: NugetPackageFiles): Promise<string[]> {
	const listPath = filePaths.find((filePath) => filePath.endsWith("/PackageOverrides.txt"))
	const listText = listPath ? (await readFile(listPath)).toString("utf8") : ""
	return [...listText.matchAll(/^([^|\s]+)\|/gm)].map(([, packageName = ""]) => packageName.toLowerCase())
}

async function readSpecification({ filePaths, readFile }: NugetPackageFiles): Promise<string> {
	const specificationPath = filePaths.find((filePath) => /^[^/]+\.nuspec$/i.test(filePath)) ?? ""
	const specificationBytes = await readFile(specificationPath)

	// an old package can hold its specification in UTF-16
	const isUtf16 = specificationBytes[0] === 0xff && specificationBytes[1] === 0xfe
	return new TextDecoder(isUtf16 ? "utf-16le" : "utf-8").decode(specificationBytes)
}

// add the names of .NET's assemblies, and the methods of the types in them
async function addDotnetAssemblies({ assemblyNames, dotnetMethods }: SharedFramework): Promise<void> {
	for (const packageName of DOTNET_PACKAGES) {
		const packageVersions = listMajorVersions(await readPackageVersions(packageName))
		const packageVersion = packageVersions.find(hasFrameworkNames) ?? packageVersions[0] ?? ""
		const { filePaths, readFile } = await openNugetPackage(packageName, packageVersion)
		for (const filePath of filePaths) {
			const [, assemblyName] = DOTNET_ASSEMBLY_PATTERN.exec(filePath) ?? []

			// a package holds documents beside its assemblies
			if (assemblyName) {
				assemblyNames.add(assemblyName.toLowerCase())
				addDotnetMethods(dotnetMethods, readAssemblyTypes(await readFile(filePath))?.publicTypes ?? [])
			}
		}
	}
}

// most packages of ASP.NET Core stay at version 2, because .NET ships their later versions
function findReplacingAssembly(
	packageName: string,
	[newestVersion = ""]: string[],
	{ aspNetAssemblies }: SharedFramework,
): AssemblyTypes | undefined {
	const isOlderThanFramework = Number(toMajorVersion(newestVersion)) < Number(FRAMEWORK_NAMES_VERSION)
	return isOlderThanFramework ? aspNetAssemblies.get(packageName) : undefined
}

async function addFrameworkPackage(
	sharedFramework: SharedFramework,
	packageName: string,
	packageVersion: string,
): Promise<void> {
	const packageFiles = await openNugetPackage(packageName, packageVersion)
	for (const replacedName of await listReplacedPackages(packageFiles)) {
		sharedFramework.packageNames.add(replacedName)
	}

	// read the names of one version
	for (const assemblyPath of hasFrameworkNames(packageVersion) ? listAssemblyPaths(packageFiles.filePaths) : []) {
		const assemblyTypes = readAssemblyTypes(await packageFiles.readFile(assemblyPath))
		addFrameworkNames(sharedFramework, assemblyTypes?.publicTypes ?? [])

		// the packages that .NET replaced have the names of its assemblies
		if (assemblyTypes && packageName === ASP_NET_PACKAGE) {
			sharedFramework.aspNetAssemblies.set(basename(assemblyPath, ".dll").toLowerCase(), assemblyTypes)
		}
	}
}

function addFrameworkNames(sharedFramework: SharedFramework, assemblyTypes: AssemblyTypes["publicTypes"]): void {
	addDotnetMethods(sharedFramework.dotnetMethods, assemblyTypes)
	for (const { namespaceName, typeName, typeMembers } of assemblyTypes) {
		sharedFramework.typeNames.add(toFullName({ namespaceName, typeName }))

		// find an extension method later by its namespace and its name
		for (const { memberName, memberKind } of typeMembers) {
			if (memberKind === "extensionMethod") {
				sharedFramework.extensionNames.add(toExtensionName(namespaceName, memberName))
			}
		}
	}
}

function hasFrameworkNames(packageVersion: string): boolean {
	return toMajorVersion(packageVersion) === FRAMEWORK_NAMES_VERSION
}

function toMajorVersion(packageVersion: string): string {
	return packageVersion.split(".")[0] ?? ""
}

// keep the first version of each major version
function listNewestByMajor(sortedVersions: string[]): string[] {
	const versionsByMajor = Map.groupBy(sortedVersions, toMajorVersion)
	return [...versionsByMajor.values()].flatMap(([newestVersion]) => newestVersion ?? [])
}

// list the folders below lib or ref that hold an assembly. an empty name is the folder itself, which fits everything
function listFrameworkFolders(filePaths: string[], assemblyFolder: string): string[] {
	const folderPattern = new RegExp(`^${assemblyFolder}/(?:([^/]+)/)?[^/]+\\.dll$`, "i")
	const folderMatches = filePaths.flatMap((filePath) => folderPattern.exec(filePath)?.slice(1, 2) ?? [])
	return [...new Set(folderMatches.map((folderName = "") => folderName))]
}

function isAssemblyInFolder(folderPath: string, filePath: string): boolean {
	const lowerCasePath = filePath.toLowerCase()
	return lowerCasePath.startsWith(`${folderPath}/`) && /^[^/]+\.dll$/.test(lowerCasePath.slice(folderPath.length + 1))
}
