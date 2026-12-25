// the .NET project files that the Tech Stack tests share, and the rows that they give
import type { PackageDependency } from "./packageDependencies"
import { readTestDependencies } from "./sourceReadTestFixtures"

/**
 * Returns the text of a build file with the elements given. The first element stands on line 2.
 */
export function toDotnetBuildText(buildElements: string, sdkName = "Microsoft.NET.Sdk"): string {
	return `<Project Sdk="${sdkName}">\n${buildElements}\n</Project>\n`
}

/**
 * Returns the property group of a project for the target frameworks. It takes one line.
 */
export function toFrameworkGroup(frameworkNames: string): string {
	const propertyName = frameworkNames.includes(";") ? "TargetFrameworks" : "TargetFramework"
	return `<PropertyGroup><${propertyName}>${frameworkNames}</${propertyName}></PropertyGroup>`
}

type LockedPackageFields = {
	type?: string
	requested?: string
	resolved?: string
	dependencies?: Record<string, string>
}

/**
 * Returns the text of a packages.lock.json with the packages of each target framework. A package is direct unless its
 * fields say otherwise.
 */
export function toNugetLockText(packagesByFramework: Record<string, Record<string, LockedPackageFields>>): string {
	const lockedFrameworks = Object.entries(packagesByFramework).map(([frameworkName, lockedPackages]) => [
		frameworkName,
		Object.fromEntries(
			Object.entries(lockedPackages).map(([packageName, packageFields]) => [
				packageName,
				{ type: "Direct", ...packageFields },
			]),
		),
	])
	return JSON.stringify({ version: 1, dependencies: Object.fromEntries(lockedFrameworks) }, null, 2)
}

type DotnetPackageRows = {
	dependencies: PackageDependency[]
	// each package as its folder, name, installed version and deciding line
	packageRows: string[]
	// each gap as its file and reason
	gapRows: string[]
}

/**
 * Reads the packages of the files with the real source reader.
 */
export function readDotnetPackageRows(snapshotFiles: Record<string, string>): DotnetPackageRows {
	const { dependencies: packageDependencies, packageCoverageGaps } = readTestDependencies(
		new Map(Object.entries(snapshotFiles)),
	)
	return {
		dependencies: packageDependencies,
		packageRows: packageDependencies.map(
			({ workspace: workspaceFolder, packageName, installedPackageVersion, declarationPath, declarationLine }) =>
				`${workspaceFolder}: ${packageName} ${installedPackageVersion} at ${declarationPath}:${declarationLine}`,
		),
		gapRows: packageCoverageGaps.map(
			({ filePath, packageName, packageCoverageReason }) =>
				`${filePath}${packageName ? ` ${packageName}` : ""}: ${packageCoverageReason}`,
		),
	}
}
