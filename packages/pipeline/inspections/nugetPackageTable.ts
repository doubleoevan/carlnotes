// read the table of NuGet packages whose types the source reader knows: what each package brings in, and the commit that
// it was built from. bun run nuget:package-tables writes the table from each package's own .nuspec
import { packages as packageRows, sharedFrameworkPackages } from "./nugetPackageVersions.json"

/** A NuGet package by its lower-case name at one major version, or at an unknown one. */
export type NugetPackageMajor = { packageName: string; majorVersion: string | undefined }

// a row holds the package's name and one text for the newest release of each major version, the newest one first
const releaseTextsByPackage = new Map(
	packageRows.map(([packageName = "", ...releaseTexts]) => [packageName, releaseTexts]),
)
const sharedFrameworkNames = new Set(sharedFrameworkPackages)

// what a release text says for a package that names no commit
const NO_COMMIT = "-"

/**
 * Checks whether the source reader knows the types of a package, so a use of the package can be found.
 */
export function isListedNugetPackage(packageName: string): boolean {
	return releaseTextsByPackage.has(packageName)
}

/**
 * Checks whether a package's types come with .NET or ASP.NET Core, so a project needs no reference for them.
 */
export function isSharedFrameworkPackage(packageName: string): boolean {
	return sharedFrameworkNames.has(packageName)
}

/**
 * Lists the packages of the table that a package brings in, each with the major version that the package asks for.
 */
export function listNeededPackages(nugetPackage: NugetPackageMajor): NugetPackageMajor[] {
	return readReleaseText(nugetPackage)
		.slice(2)
		.map((neededPackageText) => {
			const [packageName = "", majorVersion] = neededPackageText.split("@")
			return { packageName, majorVersion }
		})
}

/**
 * Checks whether two packages were built from one commit, as the packages of one repository are.
 */
export function areBuiltTogether(firstMajor: NugetPackageMajor, secondMajor: NugetPackageMajor): boolean {
	const [, firstCommit = NO_COMMIT] = readReleaseText(firstMajor)
	const [, secondCommit] = readReleaseText(secondMajor)
	return firstCommit !== NO_COMMIT && firstCommit === secondCommit
}

// read the version, the commit and the needed packages of a release. a major version that is unknown or not in the
// table gets those of the newest release
function readReleaseText({ packageName, majorVersion }: NugetPackageMajor): string[] {
	const releaseTexts = releaseTextsByPackage.get(packageName) ?? []
	const releaseText =
		releaseTexts.find((listedReleaseText) => listedReleaseText.startsWith(`${majorVersion}.`)) ?? releaseTexts[0]
	return releaseText?.split(" ") ?? []
}
