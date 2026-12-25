// check what the NuGet table script reads from nuget.org. fixtures/AcmeKettle.cs is the source of the read assembly
import { afterEach, expect, mock, test } from "bun:test"
import { readAssemblyTypes } from "./dotnetAssembly"
import { type ArchiveEntry, stubFetch, toArchive, toPartResponse } from "./nugetDownloadTestFixtures"
import {
	listAssemblyPaths,
	listMajorVersions,
	readPackageTypes,
	readSharedFramework,
	type SharedFramework,
} from "./nugetPackageTypes"

const KETTLE_BYTES = Buffer.from(await Bun.file(new URL("./fixtures/AcmeKettle.dll", import.meta.url)).bytes())
const SHARED_FRAMEWORK: SharedFramework = {
	packageNames: new Set(["acme.logging"]),
	aspNetAssemblies: new Map(),
	assemblyNames: new Set(["system.runtime"]),
	typeNames: new Set(["Acme.Kettle.Cup"]),
	extensionNames: new Set(["Acme.Kettle.AddCups"]),
	dotnetMethods: new Map(),
}

afterEach(() => {
	mock.restore()
})

test.each([
	[
		["1.0.0", "1.2.0", "2.0.0", "2.0.1-beta", "1.10.0"],
		["2.0.0", "1.10.0"],
	],
	[
		["3.0.3", "4.8.0-beta00017", "4.8.0-beta00018", "2.9.4.1", "5.0.0-alpha"],
		["3.0.3", "5.0.0-alpha", "4.8.0-beta00018", "2.9.4.1"],
	],
	[["0.1.0-alpha", "0.2.0-beta"], ["0.2.0-beta"]],
	[[], []],
])("of %j it reads %j", (packageVersions, readVersions) => {
	expect(listMajorVersions(packageVersions)).toEqual(readVersions)
})

test("reads the assemblies that a project of .NET or .NET Framework compiles against", () => {
	const filePaths = [
		"ref/net8.0/Acme.dll",
		"lib/net8.0/Acme.dll",
		"lib/net8.0/de/Acme.resources.dll",
		"lib/net472/Acme.dll",
		"lib/net472/Acme.Windows.dll",
		"lib/net45/Acme.dll",
		"lib/uap10.0/Acme.dll",
		"runtimes/win-x64/native/acme.dll",
	]

	// the ref folder has nothing for .NET Framework, so its assemblies come from the lib folder
	const frameworkPaths = ["lib/net472/Acme.dll", "lib/net472/Acme.Windows.dll"]
	expect(listAssemblyPaths(filePaths)).toEqual(["ref/net8.0/Acme.dll", ...frameworkPaths])
	expect(listAssemblyPaths(filePaths.slice(1))).toEqual(["lib/net8.0/Acme.dll", ...frameworkPaths])
	expect(listAssemblyPaths(["lib/Acme.dll", "lib/readme.txt"])).toEqual(["lib/Acme.dll"])
})

test("joins what every major version of a package ships", async () => {
	stubPackages({
		"acme.kettle": {
			"2.0.0": [toSpecification("net8.0", { "Acme.Boiler": "[2.1.0, )" }, "abc123")],
			"1.4.0": [
				toSpecification("netstandard2.0", { "acme.boiler": "1.0.0", "Acme.Logging": "(, 9.0.0)" }),
				{ writtenPath: "lib/netstandard2.0/AcmeKettle.dll", fileContent: KETTLE_BYTES, isCompressed: true },
			],
			"1.3.0": [],
		},
	})
	const { packageVersions, typesByName, extensionMethods } = await readPackageTypes("Acme.Kettle", SHARED_FRAMEWORK)
	expect(packageVersions).toEqual([
		{ packageVersion: "2.0.0", commitId: "abc123", neededVersions: new Map([["acme.boiler", "2.1.0"]]) },
		{
			packageVersion: "1.4.0",
			commitId: undefined,
			neededVersions: new Map([
				["acme.boiler", "1.0.0"],
				["acme.logging", undefined],
			]),
		},
	])

	// the newest version has no type any more. a name that .NET has too stays out
	expect(typesByName.get("Acme.Kettle.Kettle")).toMatchObject({ versionRank: 1, isInterface: false })
	expect(typesByName.has("Acme.Kettle.Cup")).toBeFalse()
	expect([...extensionMethods.values()].flatMap(({ returnTypeTexts }) => [...returnTypeTexts.keys()]).sort()).toEqual([
		"FillAsync",
		"Rinse",
		"ToCup",
		"ToShelf",
	])
})

test("a package that .NET is made of keeps the names of .NET", async () => {
	stubPackages({
		"acme.logging": {
			"8.0.0": [toSpecification("net8.0", {}), { writtenPath: "lib/net8.0/AcmeKettle.dll", fileContent: KETTLE_BYTES }],
		},
	})
	const { typesByName } = await readPackageTypes("Acme.Logging", SHARED_FRAMEWORK)
	expect(typesByName.has("Acme.Kettle.Cup")).toBeTrue()
})

test("what .NET ships comes before the last release of a package that it replaced", async () => {
	const kettleAssembly = readAssemblyTypes(KETTLE_BYTES)
	if (!kettleAssembly) {
		throw new Error("The fixture holds no types")
	}

	// .NET ships one type of the package, and the package itself ships more
	const cupAssembly = {
		...kettleAssembly,
		publicTypes: kettleAssembly.publicTypes.filter(({ typeName }) => typeName === "Cup"),
	}
	const sharedFramework = { ...SHARED_FRAMEWORK, aspNetAssemblies: new Map([["acme.logging", cupAssembly]]) }
	const packageFiles = [
		toSpecification("netstandard2.0", {}),
		{ writtenPath: "lib/netstandard2.0/AcmeKettle.dll", fileContent: KETTLE_BYTES },
	]
	stubPackages({ "acme.logging": { "3.0.0-preview1": [], "2.2.0": packageFiles } })
	const { packageVersions, typesByName } = await readPackageTypes("Acme.Logging", sharedFramework)
	expect(packageVersions.map(({ packageVersion }) => packageVersion)).toEqual(["2.2.0"])
	expect(typesByName.get("Acme.Kettle.Cup")?.versionRank).toBe(0)
	expect(typesByName.get("Acme.Kettle.Kettle")?.versionRank).toBe(1)

	// a release as new as .NET itself needs nothing in front of it
	stubPackages({ "acme.logging": { "8.0.0": packageFiles } })
	const newerTypes = await readPackageTypes("Acme.Logging", sharedFramework)
	expect(newerTypes.typesByName.get("Acme.Kettle.Kettle")?.versionRank).toBe(0)
})

test("only the target frameworks of .NET say what a package brings in", async () => {
	const phoneDependencyGroup = `<group targetFramework="uap10.0"><dependency id="Acme.Phone" version="1.0.0" /></group>`
	const olderDependencyGroup = `<group targetFramework=".NETFramework4.6.2"><dependency id="Acme.Boiler" version="1.5.0" /></group>`
	const specificationEntry = toSpecification("net8.0", { "Acme.Boiler": "1.2.0" })
	const fileContent = Buffer.from(
		specificationEntry.fileContent
			.toString()
			.replace("</dependencies>", `${phoneDependencyGroup}${olderDependencyGroup}</dependencies>`),
	)
	stubPackages({ "acme.kettle": { "1.0.0": [{ ...specificationEntry, fileContent }] } })

	// the higher version of the two counts
	const { packageVersions } = await readPackageTypes("acme.kettle", SHARED_FRAMEWORK)
	expect(packageVersions[0]?.neededVersions).toEqual(new Map([["acme.boiler", "1.5.0"]]))
})

test("reads a specification in UTF-16", async () => {
	const { writtenPath, fileContent } = toSpecification("net8.0", {}, "abc123")
	const utf16Content = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(fileContent.toString(), "utf16le")])
	stubPackages({ "acme.kettle": { "1.0.0": [{ writtenPath, fileContent: utf16Content }] } })
	expect((await readPackageTypes("acme.kettle", SHARED_FRAMEWORK)).packageVersions[0]?.commitId).toBe("abc123")
})

test("reads the assemblies, the names and the replaced packages of .NET", async () => {
	const toAssembly = (writtenPath: string): ArchiveEntry => ({ writtenPath, fileContent: Buffer.alloc(200, "native") })
	const toOverrides = (overrideText: string): ArchiveEntry => ({
		writtenPath: "data/PackageOverrides.txt",
		fileContent: Buffer.from(overrideText),
	})
	stubPackages({
		"microsoft.netcore.app.ref": {
			"10.0.0": [
				toOverrides("System.Linq.AsyncEnumerable|10.0.0\n"),
				toAssembly("ref/net10.0/System.Linq.AsyncEnumerable.dll"),
			],
			"8.0.0": [
				toOverrides("System.Text.Json|8.0.0\r\nSystem.Memory|4.6.0\r\n"),
				{ writtenPath: "ref/net8.0/System.Runtime.dll", fileContent: KETTLE_BYTES },
			],
		},
		"microsoft.windowsdesktop.app.ref": { "8.0.0": [toAssembly("ref/net8.0/PresentationCore.dll")] },
		"microsoft.netframework.referenceassemblies.net481": {
			"1.0.3": [
				{ writtenPath: "build/.NETFramework/v4.8.1/System.Web.dll", fileContent: KETTLE_BYTES },
				toAssembly("build/.NETFramework/v4.8.1/Microsoft.Build.Framework.dll"),
			],
		},
		"microsoft.aspnetcore.app.ref": {
			"8.0.0": [
				toOverrides("Microsoft.Extensions.Logging|8.0.0"),
				{ writtenPath: "ref/net8.0/Microsoft.AspNetCore.Routing.dll", fileContent: KETTLE_BYTES },
			],
		},
	})
	const sharedFramework = await readSharedFramework()
	const { packageNames, assemblyNames, typeNames, extensionNames, dotnetMethods } = sharedFramework
	expect([...sharedFramework.aspNetAssemblies.keys()]).toEqual(["microsoft.aspnetcore.routing"])
	expect([...packageNames].sort()).toEqual([
		"microsoft.extensions.logging",
		"system.linq.asyncenumerable",
		"system.memory",
		"system.text.json",
	])

	// MSBuild comes from packages, and a project for .NET 8 has no type of .NET 10
	expect([...assemblyNames]).toEqual(["system.runtime", "presentationcore", "system.web"])
	expect(typeNames.has("Acme.Kettle.Cup")).toBeTrue()
	expect(extensionNames.has("Acme.Kettle.AddCups")).toBeTrue()
	expect(dotnetMethods.get("Acme.Kettle.Kettle")?.methodTexts).toContain("Describe()")
})

/** Answers as nuget.org for packages by their lower-case name and version. Each version holds the files of an archive. */
function stubPackages(entriesByVersion: Record<string, Record<string, ArchiveEntry[]>>): void {
	stubFetch((requestUrl, requestedRange) => {
		const [packageName = "", packageVersion = ""] = new URL(requestUrl).pathname.split("/").slice(2)
		const packageEntries = entriesByVersion[packageName]
		if (packageVersion === "index.json") {
			return Response.json({ versions: Object.keys(packageEntries ?? {}) })
		}

		// every other request asks for a part of an archive
		return toPartResponse(toArchive({ archiveEntries: packageEntries?.[packageVersion] ?? [] }), requestedRange)
	})
}

/** Writes the .nuspec of a package that needs others for one target framework. */
function toSpecification(targetFramework: string, neededVersions: Record<string, string>, commitId = ""): ArchiveEntry {
	const dependencyLines = Object.entries(neededVersions)
		.map(([packageName, versionRange]) => `<dependency id="${packageName}" version="${versionRange}" />`)
		.join("")
	const specificationText = `<?xml version="1.0"?><package><metadata><id>Acme</id><repository commit="${commitId}" />
		<dependencies><group targetFramework="${targetFramework}">${dependencyLines}</group></dependencies></metadata></package>`
	return { writtenPath: "Acme.nuspec", fileContent: Buffer.from(specificationText) }
}
