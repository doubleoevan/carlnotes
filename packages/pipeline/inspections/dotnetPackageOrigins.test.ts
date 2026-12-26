// check which declared package has a C# use for each target framework of a lock, and that crafted projects and locks
// end the search soon
import { expect, test } from "bun:test"
import type { DotnetBuildFile } from "@carlnotes/contracts/sourceReaderManifests"
import { toNugetLockText } from "./dotnetPackageTestFixtures"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import { readTestSource } from "./sourceReadTestFixtures"

type CraftedProject = { projectName: string; packageNames: string[]; referencedNames: string[] }

type ReadCraftedProjectsOptions = {
	craftedProjects: CraftedProject[]
	// the package that the code of each project uses on one line
	usedPackage: string
	lockFiles?: Record<string, string>
}

const toProjectPath = (projectName: string): string => `${projectName}/${projectName}.csproj`

function toBuildFile({ projectName, packageNames, referencedNames }: CraftedProject): DotnetBuildFile {
	const projectPath = toProjectPath(projectName)
	return {
		manifestKind: "dotnetBuildFile",
		path: projectPath,
		properties: [{ name: "TargetFramework", value: "net8.0", line: 1 }],
		packages: packageNames.map((packageName, packageIndex) => ({
			itemKind: "packageReference",
			action: "include",
			packageName,
			version: "2.1.35",
			line: packageIndex + 2,
		})),
		buildFileParts: [{ path: projectPath }],
		projectPaths: referencedNames.map(toProjectPath),
	}
}

// read the packages of the projects with a source read that is written by hand
function readCraftedProjects({
	craftedProjects,
	usedPackage,
	lockFiles = {},
}: ReadCraftedProjectsOptions): PackageDependency[] {
	const projectNames = craftedProjects.map(({ projectName }) => projectName)
	const snapshotFiles = new Map([
		...projectNames.map((projectName): [string, string] => [toProjectPath(projectName), ""]),
		...projectNames.map((projectName): [string, string] => [`${projectName}/Orders.cs`, ""]),
		...Object.entries(lockFiles),
	])
	const packageCallSites = projectNames.map((projectName) => ({
		ecosystem: "nuget" as const,
		packageName: usedPackage,
		filePath: `${projectName}/Orders.cs`,
		symbolName: "OrderWriter",
		line: 5,
		api: "OrderWriter",
		callsOnLine: 1,
	}))
	return readDependencies(snapshotFiles, {
		...readTestSource(new Map([["Empty.csproj", "<Project />"]]), "upgrades"),
		packageManifests: craftedProjects.map(toBuildFile),
		packageCallSites,
	}).dependencies
}

const listNames = (namePrefix: string, nameCount: number): string[] =>
	Array.from({ length: nameCount }, (_, nameIndex) => `${namePrefix}${nameIndex}`)

// a project that references every project can be as slow as a long chain of projects with many packages each
const PROJECT_NAMES = listNames("Project", 1_600)
test.each<[shape: string, craftedProjects: CraftedProject[]]>([
	[
		"projects that all reference each other",
		PROJECT_NAMES.map((projectName) => ({ projectName, packageNames: ["Dapper"], referencedNames: PROJECT_NAMES })),
	],
	[
		"a long chain of projects with 100 packages each",
		PROJECT_NAMES.slice(0, 800).map((projectName, projectIndex) => ({
			projectName,
			packageNames: ["Dapper", ...listNames(`Package${projectIndex}.`, 99)],
			referencedNames: PROJECT_NAMES.slice(projectIndex + 1, projectIndex + 2),
		})),
	],
])("%s end the search and leave the uses incomplete", (_, craftedProjects) => {
	const startedAtMs = performance.now()
	const packageDependencies = readCraftedProjects({ craftedProjects, usedPackage: "unknown.package" })
	expect(performance.now() - startedAtMs).toBeLessThan(5_000)

	// no project has the used package, so each one could have it from a package that the search did not reach
	const dapperDependencies = packageDependencies.filter(({ packageName }) => packageName === "Dapper")
	expect(dapperDependencies.length).toBe(craftedProjects.length)
	expect(dapperDependencies.every(({ isPackageCallCoverageIncomplete }) => isPackageCallCoverageIncomplete)).toBe(true)
})

// how a lock lists a package that the project declares and one that another package brings in
const DECLARED_PACKAGE = { requested: "[2.1.35, )", resolved: "2.1.35" }
const NEEDED_PACKAGE = { type: "Transitive", resolved: "1.0.0" }

test("a declared package has the uses of a package that it needs for one target framework alone", () => {
	const lockText = toNugetLockText({
		"net8.0": { Dapper: DECLARED_PACKAGE },
		".NETStandard,Version=v2.0": {
			Dapper: { ...DECLARED_PACKAGE, dependencies: { "Acme.Boiler": "1.0.0" } },
			"Acme.Boiler": NEEDED_PACKAGE,
		},
	})
	const packageDependencies = readCraftedProjects({
		craftedProjects: [{ projectName: "Shop", packageNames: ["Dapper"], referencedNames: [] }],
		usedPackage: "acme.boiler",
		lockFiles: { "Shop/packages.lock.json": lockText },
	})
	expect(packageDependencies).toMatchObject([
		{ packageName: "Dapper", packageCallSites: [{ filePath: "Shop/Orders.cs", line: 5 }] },
	])
})

test("a package has no use through what another target framework needs", () => {
	// Dapper needs the bridge for .NET 8, and only the bridge that Humanizer needs for .NET 9 brings the boiler in
	const lockText = toNugetLockText({
		"net8.0": {
			Dapper: { ...DECLARED_PACKAGE, dependencies: { "Acme.Bridge": "1.0.0" } },
			Humanizer: DECLARED_PACKAGE,
			"Acme.Bridge": NEEDED_PACKAGE,
		},
		"net9.0": {
			Dapper: DECLARED_PACKAGE,
			Humanizer: { ...DECLARED_PACKAGE, dependencies: { "Acme.Bridge": "1.0.0" } },
			"Acme.Bridge": { ...NEEDED_PACKAGE, dependencies: { "Acme.Boiler": "1.0.0" } },
			"Acme.Boiler": NEEDED_PACKAGE,
		},
	})
	const packageDependencies = readCraftedProjects({
		craftedProjects: [{ projectName: "Shop", packageNames: ["Dapper", "Humanizer"], referencedNames: [] }],
		usedPackage: "acme.boiler",
		lockFiles: { "Shop/packages.lock.json": lockText },
	})
	expect(packageDependencies).toMatchObject([
		{ packageName: "Dapper", packageCallSites: [] },
		{ packageName: "Humanizer", packageCallSites: [{ filePath: "Shop/Orders.cs", line: 5 }] },
	])
})

test("a package that thousands of others need is followed once", () => {
	// Dapper brings in 3,000 packages that all need the same one, which needs 3,000 more
	const [middleNames, lastNames] = [listNames("middle.", 3_000), listNames("last.", 3_000)]
	const toNeededVersions = (packageNames: string[]): Record<string, string> =>
		Object.fromEntries(packageNames.map((packageName) => [packageName, "1.0.0"]))
	const middlePackages = middleNames.map((packageName) => [
		packageName,
		{ ...NEEDED_PACKAGE, dependencies: { shared: "1.0.0" } },
	])
	const lockText = toNugetLockText({
		"net8.0": {
			Dapper: { ...DECLARED_PACKAGE, dependencies: toNeededVersions(middleNames) },
			...Object.fromEntries(middlePackages),
			shared: { ...NEEDED_PACKAGE, dependencies: toNeededVersions(lastNames) },
		},
	})

	// the search reaches the last package and knows every use of Dapper
	const packageDependencies = readCraftedProjects({
		craftedProjects: [{ projectName: "Shop", packageNames: ["Dapper"], referencedNames: [] }],
		usedPackage: "last.2999",
		lockFiles: { "Shop/packages.lock.json": lockText },
	})
	expect(packageDependencies).toMatchObject([
		{ packageName: "Dapper", packageCallSites: [{ filePath: "Shop/Orders.cs", line: 5 }] },
	])
	expect(packageDependencies[0]?.isPackageCallCoverageIncomplete).toBeUndefined()
})
