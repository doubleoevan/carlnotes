// check the tables that say which types a NuGet package ships and which packages it brings in
import { expect, test } from "bun:test"
import { packPackageTables, pickTablePackages, readPackageTexts, toVersionsTable } from "./nugetPackageTables"
import type { NugetPackageTypes, SharedFramework } from "./nugetPackageTypes"
import { createShippedTypes } from "./nugetShippedTypes"

const SHARED_FRAMEWORK: SharedFramework = {
	packageNames: new Set(["acme.logging"]),
	aspNetAssemblies: new Map(),
	assemblyNames: new Set(),
	typeNames: new Set(),
	extensionNames: new Set(),
	dotnetMethods: new Map(),
}

test("keeps the packages that ship a name or bring one in", () => {
	const loadedPackages = [
		toPackage("acme.meta", { "2.0.0": ["acme.other-meta", "acme.unread"] }),
		toPackage("acme.other-meta", { "1.0.0": ["acme.meta", "acme.kettle"] }),
		toPackage("acme.kettle", { "3.0.0": [] }, { "Acme.Kettle": 0 }),
		toPackage("acme.empty", { "1.0.0": ["acme.empty-too"] }),
		toPackage("acme.empty-too", { "1.0.0": ["acme.empty"] }),
	]
	const tablePackages = pickTablePackages(loadedPackages)
	expect(tablePackages.map(({ packageName }) => packageName)).toEqual(["acme.kettle", "acme.meta", "acme.other-meta"])

	// expect the same tables for the same packages in another order
	const packedTables = packPackageTables(tablePackages, SHARED_FRAMEWORK)
	expect(packPackageTables(pickTablePackages(loadedPackages.toReversed()), SHARED_FRAMEWORK)).toEqual(packedTables)
})

test("packs the texts of each package by themselves behind a list of the packages", () => {
	const kettleTypes = {
		"Acme.Kettle": 0,
		"Acme.Boiler`1": 0,
		"Acme.Kettle.Settings": 0,
		"Acme.Spout": 1,
		"Acme.Parts.Lid": 2,
		NoNamespace: 0,
	}
	const kettleVersions = { "2.0.0": ["acme.logging", "acme.unread"], "1.0.0": ["acme.logging", "acme.meta"] }
	const packedTables = packPackageTables(
		[
			toPackage("acme.kettle", kettleVersions, kettleTypes),
			toPackage("acme.logging", { "8.0.0": [] }, { "Acme.Log": 0 }),
			toPackage("acme.meta", { "1.0.0": ["acme.kettle"] }),
		],
		SHARED_FRAMEWORK,
	)

	// only the older version of the kettle brings in the meta package
	const packageLines = packedTables.toString("latin1").split("\n\n")[0]?.split("\n") ?? []
	expect(packageLines.map((packageLine) => packageLine.split("\t").slice(0, 4))).toEqual([
		["package", "acme.kettle", "acme.logging", "acme.meta"],
		["frameworkPackage", "acme.logging", "", ""],
		["package", "acme.meta", "acme.kettle", ""],
	])

	// a nested type is found through the type around it. the newest release does not have the olderTypes
	expect(readPackageTexts(packedTables, "acme.kettle")).toEqual({
		typesText: `types	
NoNamespace
types	Acme
Boiler\`1
Kettle
olderTypes	Acme
Spout
olderTypes	Acme.Parts
Lid`,
		membersText: "namespace	Acme\ntype	Kettle.Settings",
	})
	expect(readPackageTexts(packedTables, "acme.logging")).toEqual({ typesText: "types	Acme\nLog", membersText: "" })
	expect(readPackageTexts(packedTables, "acme.meta")).toEqual({ typesText: "", membersText: "" })
	expect(readPackageTexts(packedTables, "acme.spout")).toBeUndefined()
})

test("writes the versions of a package with their commits and what each one brings in", () => {
	const kettlePackage = toPackage("acme.kettle", {
		"2.0.0": ["acme.logging@8.0.1", "acme.unread@1.0.0", "acme.boiler"],
		"1.4.0": [],
	})
	const [newestVersion] = kettlePackage.packageVersions
	if (newestVersion) {
		newestVersion.commitId = "0a2e291c0d9c0c7675d445703e51750363a549ef"
	}
	const tablePackages = [
		toPackage("acme.boiler", { "0.9.0": [] }),
		kettlePackage,
		toPackage("acme.logging", { "8.0.1": [] }),
	]
	expect(JSON.parse(toVersionsTable(tablePackages, SHARED_FRAMEWORK))).toEqual({
		generatedBy: "bun run nuget:package-tables",
		sharedFrameworkPackages: ["acme.logging"],
		packages: [
			["acme.boiler", "0.9.0 -"],
			["acme.kettle", "2.0.0 0a2e291c0d9c acme.boiler acme.logging@8", "1.4.0 -"],
			["acme.logging", "8.0.1 -"],
		],
	})
})

/** Returns a package with the packages that each version brings in and the version that last had each type. */
function toPackage(
	packageName: string,
	neededByVersion: Record<string, string[]>,
	typeVersionRanks: Record<string, number> = {},
): NugetPackageTypes {
	const namedTypes = Object.entries(typeVersionRanks).map(([fullName, versionRank]) => {
		// Acme and Acme.Parts are the namespaces of these tests
		const [, namespaceName = "", typeName = ""] = /^(?:(Acme(?:\.Parts)?)\.)?(.+)$/.exec(fullName) ?? []
		const shippedType = {
			namespaceName,
			typeName,
			versionRank,
			isInterface: false,
			isEnum: false,
			protectedNames: new Set<string>(),
			memberVersionRanks: new Map(),
			returnTypeTexts: new Map(),
			lambdaInputTexts: new Map(),
			baseTypeTexts: new Map(),
			interfaceTypeTexts: new Map(),
			dotnetTypeTexts: new Map(),
		}
		return [fullName, shippedType] as const
	})
	return {
		...createShippedTypes(),
		packageName,
		packageVersions: Object.entries(neededByVersion).map(([packageVersion, neededTexts]) => ({
			packageVersion,
			neededVersions: new Map(neededTexts.map((neededText) => neededText.split("@") as [string, string | undefined])),
		})),
		typesByName: new Map(namedTypes),
	}
}
