// read the names of .NET target frameworks, and decide which framework can use a package built for another one
import { compareNugetVersions, isNugetVersion } from "./nugetVersions"

/** A target framework. .NET 5 and later continue .NET Core, so both are one family. */
export type DotnetFramework = {
	family: ".NETCoreApp" | ".NETFramework" | ".NETStandard"
	version: string
	// the operating system that the framework is limited to, and its version if the name gives one
	platformName?: string
	platformVersion?: string
}

// net8.0, net8.0-windows10.0.19041.0, net472, netstandard2.0, .NETFramework4.7.2 or .NETCoreApp,Version=v3.1. a
// lockfile can add a runtime, such as net8.0/linux-x64
const FRAMEWORK_NAME_PATTERN =
	/^\.?(net|netframework|netcoreapp|netstandard)(?:,version=v)?(\d[\d.]{0,30})(?:,profile=\w{1,30})?(?:-([a-z]{1,30})([\d.]{0,30}))?(?:\/[\w.-]{1,60})?$/

// below this version the name net means .NET Framework, as in net472. from this version on it means .NET, as in net8.0
const FIRST_UNIFIED_VERSION = "5.0"

// the newest .NET Standard that a framework implements from a version on, with the newest version first
const IMPLEMENTED_STANDARDS: Record<DotnetFramework["family"], { sinceVersion: string; standardVersion: string }[]> = {
	".NETCoreApp": [
		{ sinceVersion: "3.0", standardVersion: "2.1" },
		{ sinceVersion: "2.0", standardVersion: "2.0" },
		{ sinceVersion: "1.0", standardVersion: "1.6" },
	],
	".NETFramework": [
		{ sinceVersion: "4.6.1", standardVersion: "2.0" },
		{ sinceVersion: "4.6", standardVersion: "1.3" },
		{ sinceVersion: "4.5.1", standardVersion: "1.2" },
		{ sinceVersion: "4.5", standardVersion: "1.1" },
	],
	".NETStandard": [],
}

/**
 * Reads the name of a target framework from a project, a lockfile or NuGet. Returns undefined for any other platform.
 */
export function toDotnetFramework(frameworkName: string): DotnetFramework | undefined {
	const [, familyName, writtenVersion = "", platformName, platformVersion] =
		frameworkName.trim().toLowerCase().match(FRAMEWORK_NAME_PATTERN) ?? []

	// each digit of net472 is a number of its own
	const dottedVersion = writtenVersion.includes(".") ? writtenVersion : [...writtenVersion].join(".")
	if (!familyName || !isNugetVersion(dottedVersion)) {
		return undefined
	}
	if (familyName === "netstandard") {
		return { family: ".NETStandard", version: dottedVersion }
	}

	// a suffix such as -client names a part of .NET Framework and no operating system
	const isUnifiedFramework =
		familyName === "netcoreapp" || compareNugetVersions(dottedVersion, FIRST_UNIFIED_VERSION) >= 0
	return isUnifiedFramework
		? { family: ".NETCoreApp", version: dottedVersion, platformName, platformVersion: platformVersion || undefined }
		: { family: ".NETFramework", version: dottedVersion }
}

/**
 * Checks whether a project that builds for a framework can use a package that was built for another one.
 */
export function canUseDotnetFramework(projectFramework: DotnetFramework, packageFramework: DotnetFramework): boolean {
	const { family: projectFamily, version: projectVersion } = projectFramework
	if (packageFramework.family === projectFamily) {
		return (
			compareNugetVersions(packageFramework.version, projectVersion) <= 0 &&
			hasNeededPlatform(projectFramework, packageFramework)
		)
	}

	// every other framework can use a .NET Standard that it implements
	const newestStandard = IMPLEMENTED_STANDARDS[projectFamily].find(
		({ sinceVersion }) => compareNugetVersions(projectVersion, sinceVersion) >= 0,
	)
	return (
		packageFramework.family === ".NETStandard" &&
		!!newestStandard &&
		compareNugetVersions(packageFramework.version, newestStandard.standardVersion) <= 0
	)
}

/**
 * Checks whether two names are one target framework. A platform version counts only if both names give one.
 */
export function isSameDotnetFramework(firstFramework: DotnetFramework, secondFramework: DotnetFramework): boolean {
	return (
		firstFramework.family === secondFramework.family &&
		compareNugetVersions(firstFramework.version, secondFramework.version) === 0 &&
		firstFramework.platformName === secondFramework.platformName &&
		// compare the platform versions only if both names give one
		(!firstFramework.platformVersion ||
			!secondFramework.platformVersion ||
			compareNugetVersions(firstFramework.platformVersion, secondFramework.platformVersion) === 0)
	)
}

// a package for one operating system needs a project for it. a project with no platform version takes the one of its SDK
function hasNeededPlatform(projectFramework: DotnetFramework, packageFramework: DotnetFramework): boolean {
	const { platformName, platformVersion } = packageFramework
	if (!platformName) {
		return true
	}
	// compare the versions only if both names give one
	return (
		platformName === projectFramework.platformName &&
		(!platformVersion ||
			!projectFramework.platformVersion ||
			compareNugetVersions(platformVersion, projectFramework.platformVersion) <= 0)
	)
}
