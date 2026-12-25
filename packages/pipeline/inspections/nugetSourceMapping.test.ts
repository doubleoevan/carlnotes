// check which packages the nuget.config files of a repository take from another source than nuget.org
import { expect, test } from "bun:test"
import { posix } from "node:path"
import { readDotnetPackageRows, toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"
import { createOtherSourceCheck } from "./nugetSourceMapping"

const COMPANY_ADDRESS = "https://packages.kettle-works.example/v3/index.json"

type ConfigFields = {
	// the address of each source
	sources?: Record<string, string>
	// the patterns of the packages that each source serves
	mapping?: Record<string, string[]>
	// whether the file drops the mapping of the folders above
	shouldClearMapping?: boolean
}

function toConfigText({
	sources: packageSources = {},
	mapping: patternsBySource = {},
	shouldClearMapping = false,
}: ConfigFields): string {
	const sourceItems = Object.entries(packageSources).map(
		([sourceName, sourceAddress]) => `<add key="${sourceName}" value="${sourceAddress}" />`,
	)
	const mappingItems = Object.entries(patternsBySource).map(([sourceName, packagePatterns]) => {
		const patternItems = packagePatterns.map((packagePattern) => `<package pattern="${packagePattern}" />`)
		return `<packageSource key="${sourceName}">${patternItems.join("")}</packageSource>`
	})
	return `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources><clear />${sourceItems.join("")}</packageSources>
  <packageSourceMapping>${shouldClearMapping ? "<clear />" : ""}${mappingItems.join("")}</packageSourceMapping>
</configuration>`
}

// name the packages that a project in src/Api takes from another source
function listOtherPackages(configTexts: Record<string, string>, packageNames: string[]): string[] {
	const workBudget = { remainingSteps: 100_000 }
	const isFromOtherSource = createOtherSourceCheck(new Map(Object.entries(configTexts)), workBudget)
	return packageNames.filter((packageName) => isFromOtherSource("src/Api", packageName))
}

const PACKAGE_NAMES = ["Serilog", "Kettle.Billing", "Kettle.Common", "Kettle.Common.Json", "KettleTools"]

test("the most specific pattern decides the source of a package", () => {
	const configText = toConfigText({
		sources: { "nuget.org": "https://api.nuget.org/v3/index.json", company: COMPANY_ADDRESS },
		mapping: { "nuget.org": ["*", "kettle.common.*"], Company: ["Kettle.*", "Kettle.Common", "Kettle.Common.Json"] },
	})
	expect(listOtherPackages({ "nuget.config": configText }, PACKAGE_NAMES)).toEqual([
		"Kettle.Billing",
		"Kettle.Common",
		"Kettle.Common.Json",
	])
})

test("a package that nuget.org serves too, a mapping with no pattern for it and no mapping change nothing", () => {
	const packageSources = { NuGet: "https://api.nuget.org/v3/index.json", company: COMPANY_ADDRESS }
	const configTexts = [
		toConfigText({ sources: packageSources, mapping: { NuGet: ["*", "Kettle.*"], company: ["Kettle.*"] } }),
		toConfigText({ sources: packageSources, mapping: { NuGet: ["Microsoft.*"], company: ["Teapot.*"] } }),
		toConfigText({ sources: { company: COMPANY_ADDRESS } }),
		toConfigText({}),
	]
	for (const configText of configTexts) {
		expect(listOtherPackages({ "NuGet.Config": configText }, PACKAGE_NAMES)).toEqual([])
	}
})

test("a server that serves everything passes nuget.org's packages on unless the mapping names nuget.org too", () => {
	const mirrorText = toConfigText({
		sources: { mirror: COMPANY_ADDRESS, company: `${COMPANY_ADDRESS}?feed=own` },
		mapping: { mirror: ["*"], company: ["Kettle.*"] },
	})
	expect(listOtherPackages({ "nuget.config": mirrorText }, ["Serilog", "Kettle.Billing"])).toEqual(["Kettle.Billing"])

	// here only Microsoft's packages come from nuget.org, whose address is in the developer's own settings
	const splitText = toConfigText({
		sources: { company: COMPANY_ADDRESS },
		mapping: { "nuget.org": ["Microsoft.*"], company: ["*"] },
	})
	expect(listOtherPackages({ "nuget.config": splitText }, ["Serilog", "Microsoft.Data.SqlClient"])).toEqual(["Serilog"])
})

test("a nearer file changes the sources that it names, and clear drops the rest", () => {
	const rootText = toConfigText({
		sources: { "nuget.org": "https://api.nuget.org/v3/index.json", company: COMPANY_ADDRESS },
		mapping: { "nuget.org": ["*"], company: ["Kettle.*", "Serilog"] },
	})
	const nearerConfigText = toConfigText({ mapping: { company: ["Kettle.Billing"] } })
	const configFiles = {
		"nuget.config": rootText,
		"src/nuget.config": nearerConfigText,
		"src/Jobs/nuget.config": rootText,
	}
	expect(listOtherPackages(configFiles, PACKAGE_NAMES)).toEqual(["Kettle.Billing"])

	// a cleared mapping leaves every package to every source, and a moved source is nuget.org no more
	const clearedText = toConfigText({ shouldClearMapping: true })
	expect(listOtherPackages({ ...configFiles, "src/Api/nuget.config": clearedText }, PACKAGE_NAMES)).toEqual([])
	const movedText = toConfigText({
		sources: { "nuget.org": COMPANY_ADDRESS },
		mapping: { "nuget.org": ["Serilog"], company: ["Teapot.*"] },
	})
	expect(listOtherPackages({ ...configFiles, "src/Api/nuget.config": movedText }, PACKAGE_NAMES)).toEqual(["Serilog"])
})

test("a file that does not parse changes nothing", () => {
	const mappingText = toConfigText({ sources: { company: COMPANY_ADDRESS }, mapping: { company: ["Kettle.*"] } })
	const brokenTexts = [
		"",
		"<configuration>",
		"kettle",
		`<!DOCTYPE a>${mappingText}`,
		"<packages />",
		"<configuration />",
	]
	for (const brokenText of brokenTexts) {
		const configFiles = { "nuget.config": mappingText, "src/Api/nuget.config": brokenText }
		expect(listOtherPackages(configFiles, PACKAGE_NAMES)).toEqual([
			"Kettle.Billing",
			"Kettle.Common",
			"Kettle.Common.Json",
		])
	}
})

const PACKAGE_PATTERNS = Array.from({ length: 300 }, (_, patternIndex) => `Kettle.P${patternIndex}`)
const LARGE_TEXT = `<configuration>${"b<c/>".repeat(40_000)}</configuration>`
const SOURCES_WITHOUT_PATTERNS = Object.fromEntries(
	Array.from({ length: 4_000 }, (_, sourceIndex) => [`company${sourceIndex}`, []]),
)

test.each<[shape: string, folderCount: number, toFolder: (index: number) => string, toText: (index: number) => string]>(
	[
		// each file adds a source with 300 patterns to the ones above it
		[
			"a file in each of 2,000 nested folders",
			2_000,
			(folderIndex) => "a/".repeat(folderIndex),
			(folderIndex) => toConfigText({ mapping: { [`company${folderIndex}`]: PACKAGE_PATTERNS } }),
		],
		["a large file in each of 1,000 folders", 1_000, (folderIndex) => `a${folderIndex}/`, () => LARGE_TEXT],
		// each small file repeats the 4,000 sources of the first one
		[
			"a small file in each of 4,000 folders",
			4_000,
			(folderIndex) => (folderIndex ? `a${folderIndex}/` : ""),
			(folderIndex) => toConfigText({ mapping: folderIndex ? {} : SOURCES_WITHOUT_PATTERNS }),
		],
	],
)("%s end the work at its limit", (_label, folderCount, toFolder, toText) => {
	const configFiles = new Map(
		Array.from({ length: folderCount }, (_, folderIndex) => [
			`${toFolder(folderIndex)}nuget.config`,
			toText(folderIndex),
		]),
	)

	// ask about every folder. all the work would take several seconds and more
	const workBudget = { remainingSteps: 500_000 }
	const startedAtMs = performance.now()
	const isFromOtherSource = createOtherSourceCheck(configFiles, workBudget)
	for (const configPath of configFiles.keys()) {
		isFromOtherSource(posix.dirname(configPath), "Kettle.P299")
	}

	// the work ends early
	expect(performance.now() - startedAtMs).toBeLessThan(5_000)
	expect(workBudget.remainingSteps).toBeLessThanOrEqual(0)
})

test("a package is looked up once in a pattern that thousands of sources serve", () => {
	// 2,000 sources of the repository serve every package, and nuget.org does too
	const sourceNames = Array.from({ length: 2_000 }, (_, sourceIndex) => `company${sourceIndex}`)
	const configText = toConfigText({
		sources: Object.fromEntries(sourceNames.map((sourceName) => [sourceName, COMPANY_ADDRESS])),
		mapping: { ...Object.fromEntries(sourceNames.map((sourceName) => [sourceName, ["*"]])), "nuget.org": ["*"] },
	})
	const packageNames = Array.from({ length: 50_000 }, (_, packageIndex) => `Kettle.P${packageIndex}`)
	const startedAtMs = performance.now()
	expect(listOtherPackages({ "nuget.config": configText }, packageNames)).toEqual([])
	expect(performance.now() - startedAtMs).toBeLessThan(1_000)
})

test("a package of another source gives one gap and no package", () => {
	const configText = toConfigText({
		sources: { "nuget.org": "https://api.nuget.org/v3/index.json", company: COMPANY_ADDRESS },
		mapping: { "nuget.org": ["*"], company: ["Kettle.*"] },
	})
	const packageItems = `<PackageReference Include="Serilog" Version="4.2.0" />
<PackageReference Include="Kettle.Billing" Version="$(UnknownVersion)" />`
	const projectText = toDotnetBuildText(`${toFrameworkGroup("net10.0")}
<ItemGroup>
${packageItems}
</ItemGroup>`)
	const { packageRows, gapRows } = readDotnetPackageRows({
		"nuget.config": configText,
		"src/Api/Api.csproj": projectText,
	})
	expect(packageRows).toEqual(["src/Api: Serilog 4.2.0 at src/Api/Api.csproj:4"])
	expect(gapRows).toEqual([
		"src/Api/Api.csproj Kettle.Billing: Line 5: This package comes from another source, so NuGet releases don’t apply.",
	])
})
