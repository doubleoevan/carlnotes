// lay out the tables of NuGet packages. the source reader reads which package ships a type and what its members yield,
// and the pipeline reads which packages a package brings in
import { deflateRawSync, inflateRawSync } from "node:zlib"
import { collectTableTypes, toMembersText } from "./nugetMembersTable"
import type { NugetPackageTypes, NugetPackageVersion, SharedFramework } from "./nugetPackageTypes"
import { compareText } from "./nugetShippedTypes"

/** What the packed tables say about one package. */
type PackageTexts = { typesText: string; membersText: string }

// one package takes one line, so a change shows which packages it touches
const VERSIONS_TABLE_START = `{
	"generatedBy": "bun run nuget:package-tables",`

// the commits of two packages are compared, and no two commits share this many characters
const COMMIT_ID_LENGTH = 12

// an empty line stands between the list of the packages and their packed texts
const PACKAGE_LIST_END = "\n\n"

/**
 * Picks the packages that say something about a use: the ones that ship a name of their own or bring one of those in.
 */
export function pickTablePackages(loadedPackages: NugetPackageTypes[]): NugetPackageTypes[] {
	const packagesByName = new Map(loadedPackages.map((loadedPackage) => [loadedPackage.packageName, loadedPackage]))

	// a package without a type can bring in another one without a type
	const hasOwnOrTransitiveTypes = (loadedPackage: NugetPackageTypes, visitedNames: Set<string>): boolean => {
		if (visitedNames.has(loadedPackage.packageName)) {
			return false
		}
		visitedNames.add(loadedPackage.packageName)

		// look at the packages that it brings in
		const transitivePackages = listNeededNames(loadedPackage).flatMap(
			(neededName) => packagesByName.get(neededName) ?? [],
		)
		return (
			loadedPackage.typesByName.size + loadedPackage.extensionMethods.size > 0 ||
			transitivePackages.some((transitivePackage) => hasOwnOrTransitiveTypes(transitivePackage, visitedNames))
		)
	}

	// sort the packages, so that the same ones always give the same tables
	return loadedPackages
		.filter((loadedPackage) => hasOwnOrTransitiveTypes(loadedPackage, new Set()))
		.sort((firstPackage, secondPackage) => compareText(firstPackage.packageName, secondPackage.packageName))
}

/**
 * Lists the packages that any read version of a package brings in.
 */
export function listNeededNames({ packageVersions }: Pick<NugetPackageTypes, "packageVersions">): string[] {
	return [...new Set(packageVersions.flatMap(({ neededVersions }) => [...neededVersions.keys()]))].sort(compareText)
}

/**
 * Packs the types and the members of each package one by one, so the source reader opens only the packages that a
 * repository can have. The file starts with a line for each package: its kind, its name, the packages that its newest
 * release brings in, the ones that only other versions bring in, and the lengths of its two packed texts. An empty line
 * ends the list, and the packed texts follow in the same order.
 */
export function packPackageTables(
	tablePackages: NugetPackageTypes[],
	{ packageNames }: Pick<SharedFramework, "packageNames">,
): Buffer<ArrayBuffer> {
	const tableNames = new Set(tablePackages.map(({ packageName }) => packageName))
	const tableTypes = collectTableTypes(tablePackages)

	// pack the types and the members of each package, and write its line
	const packedPackages = tablePackages.map((tablePackage) => {
		const { packageName, packageVersions } = tablePackage
		const listTableNames = (listedVersions: NugetPackageVersion[]): string[] =>
			listNeededNames({ packageVersions: listedVersions }).filter((neededName) => tableNames.has(neededName))
		const neededNames = listTableNames(packageVersions.slice(0, 1))
		const namesNeededByOlderVersions = listTableNames(packageVersions).filter(
			(neededName) => !neededNames.includes(neededName),
		)
		const packedTexts = [toTypesText(tablePackage), toMembersText(tablePackage, tableTypes)].map((packageText) =>
			deflateRawSync(packageText, { level: 9 }),
		)

		// a project of .NET or ASP.NET Core has a frameworkPackage without a reference
		const packageLine = [
			packageNames.has(packageName) ? "frameworkPackage" : "package",
			packageName,
			neededNames.join(" "),
			namesNeededByOlderVersions.join(" "),
			...packedTexts.map((packedText) => packedText.length),
		].join("\t")
		return { packageLine, packedTexts }
	})
	const packageList = packedPackages.map(({ packageLine }) => packageLine).join("\n")
	return Buffer.concat([
		Buffer.from(packageList + PACKAGE_LIST_END),
		...packedPackages.flatMap(({ packedTexts }) => packedTexts),
	])
}

/**
 * Reads what the packed tables say about one package, for a person who wants to see it.
 */
export function readPackageTexts(packedTables: Buffer, packageName: string): PackageTexts | undefined {
	const listEnd = packedTables.indexOf(PACKAGE_LIST_END)
	const packageLines = packedTables.toString("utf8", 0, listEnd).split("\n")
	let typesStart = listEnd + PACKAGE_LIST_END.length

	// add up the lengths of the texts before the ones of the package
	for (const packageLine of packageLines) {
		const [, listedName, , , typesLength, membersLength] = packageLine.split("\t")
		const membersStart = typesStart + Number(typesLength)
		const membersEnd = membersStart + Number(membersLength)
		if (listedName === packageName) {
			return {
				typesText: inflateRawSync(packedTables.subarray(typesStart, membersStart)).toString("utf8"),
				membersText: inflateRawSync(packedTables.subarray(membersStart, membersEnd)).toString("utf8"),
			}
		}
		typesStart = membersEnd
	}
	return undefined
}

/**
 * Writes the read versions of each package, with the commit and the packages of the table that each one brings in. The
 * name of such a package ends with the major version that the release asks for, as in system.memory@4.
 */
export function toVersionsTable(tablePackages: NugetPackageTypes[], sharedFramework: SharedFramework): string {
	const tableNames = new Set(tablePackages.map(({ packageName }) => packageName))
	const frameworkNames = [...tableNames].filter((packageName) => sharedFramework.packageNames.has(packageName))
	const packageLines = tablePackages.map(({ packageName, packageVersions }) => {
		const versionTexts = packageVersions.map(({ packageVersion, commitId, neededVersions }) => {
			const neededPackages = [...neededVersions]
				.filter(([neededName]) => tableNames.has(neededName))
				.map(([neededName, neededVersion]) => [neededName, neededVersion?.split(".")[0]].filter(Boolean).join("@"))

			// stand the version, the commit and the transitive packages side by side
			return [packageVersion, commitId?.slice(0, COMMIT_ID_LENGTH) ?? "-", ...neededPackages.sort(compareText)].join(
				" ",
			)
		})
		return `\t\t${JSON.stringify([packageName, ...versionTexts])}`
	})
	return `${VERSIONS_TABLE_START}
	"sharedFrameworkPackages": ${JSON.stringify(frameworkNames)},
	"packages": [
${packageLines.join(",\n")}
	]
}
`
}

// list the types of a package below their namespace, one name a line. a nested type is found through the type around
// it, so it has no line. olderTypes are the ones that the newest release does not have
function toTypesText({ typesByName }: NugetPackageTypes): string {
	const outerTypes = [...typesByName.values()].filter(({ typeName }) => !typeName.includes("."))
	return [...Map.groupBy(outerTypes, ({ namespaceName }) => namespaceName)]
		.sort(([firstNamespace], [secondNamespace]) => compareText(firstNamespace, secondNamespace))
		.flatMap(([namespaceName, namespaceTypes]) => {
			// the newest release has the rank 0
			const typesByLine = Map.groupBy(namespaceTypes, ({ versionRank }) => (versionRank === 0 ? "types" : "olderTypes"))
			return (["types", "olderTypes"] as const).flatMap((lineStart) => {
				const typeNames = (typesByLine.get(lineStart) ?? []).map(({ typeName }) => typeName)
				return typeNames.length ? [`${lineStart}\t${namespaceName}`, ...typeNames.sort(compareText)] : []
			})
		})
		.join("\n")
}
