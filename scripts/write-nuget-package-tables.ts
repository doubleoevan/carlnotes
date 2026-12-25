// write the tables that tie a type and its members in C# code to their NuGet package. run it to bring the listed
// packages up to date, or with the names of more packages, as bun run nuget:package-tables dapper marten. with --show
// and the name of one package it prints what the written tables say about that package
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import {
	listNeededNames,
	packPackageTables,
	pickTablePackages,
	readPackageTexts,
	toVersionsTable,
} from "./nugetPackageTables"
import {
	type NugetPackageTypes,
	readPackageTypes,
	readSharedFramework,
	type SharedFramework,
} from "./nugetPackageTypes"

// the tables, from the repo root the script runs in
const PACKAGE_TABLES_PATH = "crates/source-reader/data/nuget-package-tables.bin"
const VERSIONS_TABLE_PATH = "packages/pipeline/inspections/nugetPackageVersions.json"

const SHOW_PACKAGE_OPTION = "--show"

// how many packages the script reads side by side
const MAX_CONCURRENT_READS = 16

// what the error says for a package that nuget.org does not have
const MISSING_PACKAGE_PATTERN = /returned HTTP 404$/

const [firstArgument, shownName = ""] = process.argv.slice(2)
if (firstArgument === SHOW_PACKAGE_OPTION) {
	await showPackage(shownName.toLowerCase())
} else {
	await writePackageTables(process.argv.slice(2).map((packageName) => packageName.toLowerCase()))
}

async function showPackage(packageName: string): Promise<void> {
	const packedTables = Buffer.from(await Bun.file(PACKAGE_TABLES_PATH).arrayBuffer())
	const packageTexts = readPackageTexts(packedTables, packageName)
	console.log(
		packageTexts ? `${packageTexts.typesText}\n\n${packageTexts.membersText}` : `the tables do not list ${packageName}`,
	)
}

// read the packages of the table and the added ones. a package that nuget.org no longer has ends the run
async function writePackageTables(addedNames: string[]): Promise<void> {
	const versionsTable: { packages: [string][] } = await Bun.file(VERSIONS_TABLE_PATH).json()
	const listedNames = versionsTable.packages.map(([packageName]) => packageName)
	const sharedFramework = await readSharedFramework()
	const loadedPackages = await readPackagesConcurrently([...new Set([...listedNames, ...addedNames])], sharedFramework)

	// read what these packages bring in, because an app can use a package without naming it. .NET brings the types of its
	// own packages itself
	const missingNames = new Set<string>()
	const listUnreadNames = (): string[] => {
		const loadedNames = new Set([...loadedPackages.map(({ packageName }) => packageName), ...missingNames])
		const neededNames = new Set(loadedPackages.flatMap(listNeededNames))
		return [...neededNames.difference(loadedNames).difference(sharedFramework.packageNames)]
	}

	// each read package can bring others in
	for (let nextPackageNames = listUnreadNames(); nextPackageNames.length; nextPackageNames = listUnreadNames()) {
		console.log(`read ${loadedPackages.length} packages, and ${nextPackageNames.length} more that they bring in`)
		loadedPackages.push(...(await readPackagesConcurrently(nextPackageNames, sharedFramework, missingNames)))
	}

	// write both tables from the same packages
	const tablePackages = pickTablePackages(loadedPackages)
	await Bun.write(PACKAGE_TABLES_PATH, packPackageTables(tablePackages, sharedFramework))
	await Bun.write(VERSIONS_TABLE_PATH, toVersionsTable(tablePackages, sharedFramework))
	console.log(`wrote ${tablePackages.length} packages to ${PACKAGE_TABLES_PATH} and ${VERSIONS_TABLE_PATH}`)

	// name the packages that ship no type and bring none in
	const tableNames = new Set(tablePackages.map(({ packageName }) => packageName))
	const omittedNames = loadedPackages
		.map(({ packageName }) => packageName)
		.filter((loadedName) => !tableNames.has(loadedName))
	console.log(`left out ${omittedNames.length} packages without types: ${omittedNames.join(", ") || "none"}`)
	console.log(`nuget.org does not have ${missingNames.size} needed packages: ${[...missingNames].join(", ") || "none"}`)
}

// with a set for the missing packages the read goes on without them
async function readPackagesConcurrently(
	packageNames: string[],
	sharedFramework: SharedFramework,
	missingNames?: Set<string>,
): Promise<NugetPackageTypes[]> {
	const packageResults = await runWithConcurrency(packageNames, MAX_CONCURRENT_READS, async (packageName) => {
		try {
			return await readPackageTypes(packageName, sharedFramework)
		} catch (packageError) {
			if (!missingNames || !(packageError instanceof Error && MISSING_PACKAGE_PATTERN.test(packageError.message))) {
				throw packageError
			}

			// go on without a package that nuget.org no longer has
			missingNames.add(packageName)
			return []
		}
	})
	return packageResults.flat()
}
