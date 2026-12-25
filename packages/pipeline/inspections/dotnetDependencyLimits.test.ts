// check that crafted .NET project files, locks and lists of packages end the read at a limit and leave a gap
import { expect, test } from "bun:test"
import { readDotnetPackageRows, toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"
import { ROW_LIMIT_REASON } from "./packageCoverage"

const DAPPER_GROUP = '<ItemGroup><PackageReference Include="Dapper" Version="2.1.35" /></ItemGroup>'
const listItems = (itemCount: number, toItem: (itemIndex: number) => string): string[] =>
	Array.from({ length: itemCount }, (_, itemIndex) => toItem(itemIndex))
const HUNDRED_FRAMEWORKS = listItems(100, (frameworkIndex) => `net${frameworkIndex + 5}.0`).join(";")

// a CI machine takes up to nine times as long as a laptop for the same read
const TEST_TIMEOUT_MS = 30_000

test("each project past the source reader's own limit leaves a gap", () => {
	// let 240 projects read the same 5,000 properties
	const sharedProperties = "<A>1</A>\n".repeat(5_000)
	const projectFiles = Array.from({ length: 240 }, (_, projectIndex) => [
		`src/A${projectIndex}/A${projectIndex}.csproj`,
		toDotnetBuildText(`${toFrameworkGroup("net10.0")}${DAPPER_GROUP}`),
	])
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Build.props": toDotnetBuildText(`<PropertyGroup>${sharedProperties}</PropertyGroup>`),
		...Object.fromEntries(projectFiles),
	})

	// expect each project to have its package or a gap
	expect(packageRows.length).toBeGreaterThan(160)
	expect(packageRows.length + gapRows.length).toBe(240)
	expect(gapRows.at(-1)).toContain(".csproj: Line 1: Carl couldn’t read the rest of this file.")
})

test.each([
	["1,000 projects", 1_000, "net10.0"],
	["one project with 100 frameworks", 1, HUNDRED_FRAMEWORKS],
])(
	"%s that read long shared files end with one gap",
	(_, projectCount, frameworkNames) => {
		// five shared files with 5,000 rows each
		const sharedItems = '<PackageVersion Include="A" Version="1.0" />\n'.repeat(5_000)
		const sharedFiles = Array.from({ length: 5 }, (_, fileIndex) => [
			`shared${fileIndex}.props`,
			toDotnetBuildText(`<ItemGroup>${sharedItems}</ItemGroup>`),
		])
		const sharedImports = sharedFiles.map(([sharedPath]) => `<Import Project="${sharedPath}" />`).join("\n")

		// each project reads all of them
		const projectFiles = Array.from({ length: projectCount }, (_, projectIndex) => [
			`src/A${projectIndex}/A${projectIndex}.csproj`,
			toDotnetBuildText(`${toFrameworkGroup(frameworkNames)}${DAPPER_GROUP}`),
		])
		const startedAtMs = performance.now()
		const { gapRows } = readDotnetPackageRows({
			"Directory.Build.props": toDotnetBuildText(sharedImports),
			...Object.fromEntries([...sharedFiles, ...projectFiles]),
		})
		expect(gapRows).toEqual([expect.stringContaining(`.csproj: ${ROW_LIMIT_REASON}`)])
		expect(performance.now() - startedAtMs).toBeLessThan(20_000)
	},
	TEST_TIMEOUT_MS,
)

test.each([
	// each text reads an unset property 120 times
	[
		"texts full of unset properties",
		listItems(190, (propertyIndex) => `<P${propertyIndex}>${"$(Unset)".repeat(120)}</P${propertyIndex}>`),
		{},
	],
	// a search for a framework reads every framework of the lock
	[
		"a lock with 30,000 frameworks",
		[],
		{ "App/packages.lock.json": `{"dependencies":{${listItems(30_000, (index) => `"net5.${index}":{}`).join(",")}}}` },
	],
])(
	"%s end the read with one gap",
	(_, sharedProperties, lockFiles) => {
		const projectFiles = listItems(100, (projectIndex) => `App/A${projectIndex}.csproj`).map((projectPath) => [
			projectPath,
			toDotnetBuildText(toFrameworkGroup(HUNDRED_FRAMEWORKS)),
		])
		const startedAtMs = performance.now()
		const { gapRows } = readDotnetPackageRows({
			"Directory.Build.props": toDotnetBuildText(`<PropertyGroup>${sharedProperties.join("\n")}</PropertyGroup>`),
			...Object.fromEntries(projectFiles),
			...lockFiles,
		})
		expect(gapRows).toEqual([expect.stringContaining(`.csproj: ${ROW_LIMIT_REASON}`)])
		expect(performance.now() - startedAtMs).toBeLessThan(20_000)
	},
	TEST_TIMEOUT_MS,
)

test("one project can't list more packages than the limit of the whole repository", () => {
	// each framework gives each of the 1,500 packages its own version
	const packageItems = listItems(
		1_500,
		(packageIndex) => `<PackageReference Include="P${packageIndex}" Version="1.0.0-$(TargetFramework)" />`,
	)
	const { packageRows, gapRows } = readDotnetPackageRows({
		"App.csproj": toDotnetBuildText(
			`${toFrameworkGroup(HUNDRED_FRAMEWORKS)}<ItemGroup>${packageItems.join("\n")}</ItemGroup>`,
		),
	})
	expect(packageRows.length).toBe(100_000)
	expect(gapRows).toEqual([`App.csproj: ${ROW_LIMIT_REASON}`])
})
