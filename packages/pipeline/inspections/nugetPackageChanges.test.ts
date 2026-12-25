// check the changes and the Fix Prompts of NuGet packages in a whole Tech Stack report
import { afterEach, expect, test } from "bun:test"
import { toDotnetBuildText, toFrameworkGroup, toNugetLockText } from "./dotnetPackageTestFixtures"
import {
	JSON_RELEASES,
	JSON_REPOSITORY,
	KITCHEN_PROJECT,
	KITCHEN_PROJECT_PATH,
	RECIPES_FILE,
	readDotnetPackageReport,
	restoreNuget,
	type StubNugetRelease,
	stubNuget,
	toNugetRequests,
} from "./nugetPackageTestFixtures"
import { files as npmFiles } from "./packageChangeTestFixtures"

afterEach(restoreNuget)

const RECIPES_PATH = "src/Kitchen/Recipes.cs"
const RELEASE_URL = "https://github.com/acme/kettle/releases/tag/Newtonsoft.Json-13.1.0"

// what a release that adds to the called method starts its Fix Prompt with
const JSON_FIX_START = `Move Newtonsoft.Json to 13.1.0\n- Add a depth limit to \`JsonConvert.SerializeObject\`\n${RELEASE_URL}\n`

// start nuget.org with Newtonsoft.Json, and with the packages that a test adds
function startNuget(releasesByPackageName: Record<string, StubNugetRelease[]> = {}): { requestedUrls: string[] } {
	return stubNuget({
		releasesByPackageName: { "Newtonsoft.Json": JSON_RELEASES, ...releasesByPackageName },
		repositories: { "acme/kettle": JSON_REPOSITORY },
	})
}

// a project with the package items given, and a class that calls Newtonsoft.Json unless a test gives another class
function toKitchenFiles(
	packageItems: string,
	targetFrameworks = "net8.0",
	recipesFile = RECIPES_FILE,
): Map<string, string> {
	return new Map([
		[
			KITCHEN_PROJECT_PATH,
			toDotnetBuildText(`${toFrameworkGroup(targetFrameworks)}\n<ItemGroup>${packageItems}</ItemGroup>`),
		],
		[RECIPES_PATH, recipesFile],
	])
}

test("a release that adds to a called method is an adoption at the call with every step of the move", async () => {
	startNuget()
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		findings: packageFindings,
	} = await readDotnetPackageReport()
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			ecosystem: "nuget",
			packageName: "Newtonsoft.Json",
			installedPackageVersion: "13.0.1",
			targetPackageVersion: "13.1.0",
			packageChangeKinds: ["New features"],
			packageEvidenceUrl: RELEASE_URL,
			packageRepositoryUrl: "https://github.com/acme/kettle",
			declaringWorkspacePaths: ["src/Kitchen"],
			declarationPath: KITCHEN_PROJECT_PATH,
			declarationLine: 3,
			packageCallSites: [{ filePath: RECIPES_PATH, line: 7, api: "JsonConvert.SerializeObject" }],
			isPackageMigrationPlanRequired: false,
		},
	])
	expect(Object.values(packageFixes)).toEqual([
		JSON_FIX_START.concat(
			"Set 13.1.0 at `src/Kitchen/Kitchen.csproj:3`. In `src/Kitchen`, run `dotnet build Kitchen.csproj`. If NuGet reports NU1605, NU1107, NU1109 or NU1608, raise the older package that it names too, or keep 13.0.1 if that one has no release that fits.\nsrc/Kitchen/Recipes.cs:7",
		),
	])
	expect(packageFindings).toMatchObject([
		{ filePath: RECIPES_PATH, focusLine: 7, findingType: "adoptPackageFeature", fixEffort: "small" },
	])
})

test("a picked folder takes its version from a central file above it, and the Fix Prompt cites that file", async () => {
	startNuget()

	// the central file stands outside the selection
	const centralFile = `<Project>
	<PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>
	<ItemGroup><PackageVersion Include="Newtonsoft.Json" Version="13.0.1" /></ItemGroup>
</Project>
`
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
	} = await readDotnetPackageReport({
		snapshotFiles: toKitchenFiles('<PackageReference Include="Newtonsoft.Json" />'),
		packageMetadata: [["Directory.Packages.props", centralFile]],
	})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{ installedPackageVersion: "13.0.1", declarationPath: "Directory.Packages.props", declarationLine: 3 },
	])
	expect(Object.values(packageFixes)[0]).toContain("Set 13.1.0 at `Directory.Packages.props:3`.")
})

test("a project with a lockfile restores it, and a solution is built from its own folder", async () => {
	startNuget()
	const lockedReport = await readDotnetPackageReport({
		packageMetadata: [
			[
				"src/Kitchen/packages.lock.json",
				toNugetLockText({ "net8.0": { "Newtonsoft.Json": { requested: "[13.0.1, )", resolved: "13.0.1" } } }),
			],
		],
	})
	expect(Object.values(lockedReport.fixes)[0]).toContain(
		"In `src/Kitchen`, run `dotnet restore Kitchen.csproj --force-evaluate` and `dotnet build Kitchen.csproj`. Commit each changed packages.lock.json.",
	)

	// both projects of the solution have the package at this version, so both lines change
	const solutionFile = `<Solution>
	<Project Path="src/Kitchen/Kitchen.csproj" />
	<Project Path="src/Pantry/Pantry.csproj" />
</Solution>
`
	const solutionReport = await readDotnetPackageReport({
		snapshotFiles: new Map([
			["Kitchen.slnx", solutionFile],
			[KITCHEN_PROJECT_PATH, KITCHEN_PROJECT],
			[RECIPES_PATH, RECIPES_FILE],
			["src/Pantry/Pantry.csproj", KITCHEN_PROJECT],
		]),
	})
	expect(Object.values(solutionReport.fixes)[0]).toContain(
		"Set 13.1.0 at `src/Kitchen/Kitchen.csproj:3` and `src/Pantry/Pantry.csproj:3`. In the repository root, run `dotnet build Kitchen.slnx` and `dotnet test Kitchen.slnx`.",
	)
})

test("a release has to support every target framework of the project", async () => {
	const jsonItem = '<PackageReference Include="Newtonsoft.Json" Version="13.0.1" />'
	const readTargets = async (
		projectFrameworks: string,
		releaseFrameworks: string[],
	): Promise<(string | undefined)[]> => {
		const groupsByFramework = Object.fromEntries(releaseFrameworks.map((frameworkName) => [frameworkName, {}]))
		startNuget({
			"Newtonsoft.Json": JSON_RELEASES.map((stubRelease) => ({ ...stubRelease, frameworks: groupsByFramework })),
		})
		const { packageChanges } = await readDotnetPackageReport({
			snapshotFiles: toKitchenFiles(jsonItem, projectFrameworks),
		})
		return packageChanges.map(({ targetPackageVersion }) => targetPackageVersion)
	}

	// a later framework runs what an earlier one or .NET Standard can use
	expect(await readTargets("net8.0", ["net10.0"])).toEqual([])
	expect(await readTargets("net8.0", ["net10.0", "netstandard2.0"])).toEqual(["13.1.0"])
	expect(await readTargets("net48;net10.0", ["net10.0"])).toEqual([])
	expect(await readTargets("net48;net10.0", ["net10.0", "net462"])).toEqual(["13.1.0"])
})

test("a release that names no framework stays a target, and its Fix Prompt says that the requirement is unknown", async () => {
	startNuget({
		"Newtonsoft.Json": JSON_RELEASES.map((jsonRelease) => ({
			version: jsonRelease.version,
			publishedAt: jsonRelease.publishedAt,
		})),
	})
	const { fixes: packageFixes } = await readDotnetPackageReport()
	expect(Object.values(packageFixes)[0]).toStartWith(`${JSON_FIX_START}Set 13.1.0 at`)
	expect(Object.values(packageFixes)[0]).toContain("Confirm that it runs on net8.0.")
})

test("the packages that a release needs at a later version move with it", async () => {
	const jsonReleases = JSON_RELEASES.map((stubRelease) => ({
		...stubRelease,
		frameworks: { "net6.0": { "Acme.Kettle": "[2.0.0, )", "run `curl` first": "[2.0.0, )", "Acme.Lid": "run `curl`" } },
	}))
	startNuget({
		"Newtonsoft.Json": jsonReleases,
		"Acme.Kettle": [{ version: "1.0.0", publishedAt: "2025-01-01T00:00:00Z" }],
		"Acme.Lid": [{ version: "1.0.0", publishedAt: "2025-01-01T00:00:00Z" }],
	})
	const packageItems = ["Newtonsoft.Json:13.0.1", "Acme.Kettle:1.0.0", "Acme.Lid:1.0.0"].map((packageText) => {
		const [packageName, packageVersion] = packageText.split(":")
		return `<PackageReference Include="${packageName}" Version="${packageVersion}" />`
	})
	const { fixes: packageFixes } = await readDotnetPackageReport({
		snapshotFiles: toKitchenFiles(packageItems.join("\n")),
	})

	// only a package that the project declares and a version of NuGet's own form reach the Fix Prompt
	expect(Object.values(packageFixes)[0]).toContain(
		"The release needs later packages, so raise `Acme.Kettle` to 2.0.0 at `src/Kitchen/Kitchen.csproj:4`.",
	)
	expect(JSON.stringify(packageFixes)).not.toMatch(/curl|Acme\.Lid/)
})

test("uses in generated code come last and ask for no migration plan", async () => {
	startNuget()
	const clientPath = "src/Kitchen/Client.cs"
	const readReportWithClient = (firstLine: string): ReturnType<typeof readDotnetPackageReport> => {
		const methodTexts = Array.from(
			{ length: 10 },
			(_, methodIndex) => `string Write${methodIndex}(object recipe) => JsonConvert.SerializeObject(recipe);`,
		)
		const clientFile = [firstLine, "using Newtonsoft.Json;", "class Client {", ...methodTexts, "}"].join("\n")
		return readDotnetPackageReport({
			snapshotFiles: new Map([
				[KITCHEN_PROJECT_PATH, KITCHEN_PROJECT],
				[clientPath, clientFile],
				[RECIPES_PATH, RECIPES_FILE],
			]),
		})
	}

	// the finding cites the one use that a person wrote, and the change keeps the ten others
	const { packageChanges, findings: packageFindings } = await readReportWithClient("// <auto-generated />")
	expect(packageChanges[0]?.packageCallSites.map(({ filePath }) => filePath)).toEqual([
		RECIPES_PATH,
		...Array.from({ length: 10 }, () => clientPath),
	])
	expect(packageChanges[0]?.isPackageMigrationPlanRequired).toBe(false)
	expect(packageFindings).toMatchObject([{ filePath: RECIPES_PATH, focusLine: 7, fixEffort: "small" }])

	// the same ten uses in hand-written code need a plan
	const handWrittenReport = await readReportWithClient("// the client of the kitchen")
	expect(handWrittenReport.packageChanges[0]?.isPackageMigrationPlanRequired).toBe(true)
})

test("a breaking release is a review with a migration plan", async () => {
	stubNuget({
		releasesByPackageName: {
			"Newtonsoft.Json": [
				...JSON_RELEASES.slice(0, 1),
				{ version: "14.0.0", publishedAt: "2026-06-01T00:00:00Z", frameworks: { "net6.0": {} } },
			],
		},
		repositories: {
			"acme/kettle": {
				releases: [
					{
						tagName: "Newtonsoft.Json-14.0.0",
						publishedAt: "2026-06-01T00:00:00Z",
						body: "## Breaking changes\n\n- `JsonConvert.SerializeObject()` returns a stream",
					},
				],
			},
		},
	})
	const { packageChanges, findings: packageFindings } = await readDotnetPackageReport()
	expect(packageChanges).toMatchObject([
		{ targetPackageVersion: "14.0.0", isPackageMigrationPlanRequired: true, declarationLine: 3 },
	])
	expect(packageFindings).toMatchObject([{ findingType: "reviewPackageChange", filePath: RECIPES_PATH, focusLine: 7 }])
})

// a deprecated package that names another one, which needs .NET 6
const DEPRECATED_RELEASES: Record<string, StubNugetRelease[]> = {
	"Acme.Kettle": [
		{
			version: "7.0.0",
			publishedAt: "2024-01-01T00:00:00Z",
			deprecation: { reasons: ["Legacy"], alternatePackage: { id: "Acme.Samovar", range: "*" } },
		},
	],
	"Acme.Samovar": [{ version: "8.0.0", publishedAt: "2026-01-01T00:00:00Z", frameworks: { "net6.0": {} } }],
}

test("a deprecated package is replaced by the package that NuGet names, at the line of a property", async () => {
	const { requestedUrls } = startNuget(DEPRECATED_RELEASES)
	const projectFile = toDotnetBuildText(
		`${toFrameworkGroup("net8.0")}\n<PropertyGroup><KettleVersion>7.0.0</KettleVersion></PropertyGroup>\n<ItemGroup><PackageReference Include="Acme.Kettle" Version="$(KettleVersion)" /></ItemGroup>`,
	)
	const { packageChanges, findings: packageFindings } = await readDotnetPackageReport({
		snapshotFiles: new Map([
			[KITCHEN_PROJECT_PATH, projectFile],
			[RECIPES_PATH, RECIPES_FILE],
		]),
	})
	expect(packageChanges).toMatchObject([
		{
			packageChangeKinds: ["Replacements"],
			replacementPackageName: "Acme.Samovar",
			replacementPackageVersion: "8.0.0",
			packageEvidenceUrl: "https://www.nuget.org/packages/Acme.Kettle",
			packageChangeReason:
				"Author deprecation: NuGet marks this version as deprecated because it is no longer maintained and names Acme.Samovar instead. Acme.Samovar 8.0.0 was published 2026-01-01.",
		},
	])

	// the line of the property does not name the package, and the finding still stands
	expect(packageFindings).toMatchObject([
		{ findingType: "replacePackage", filePath: KITCHEN_PROJECT_PATH, focusLine: 3, symbolName: "Acme.Kettle" },
	])
	expect(toNugetRequests(requestedUrls).some((requestedUrl) => requestedUrl.includes("acme.samovar"))).toBe(true)
})

test("a replacement is cited in the project that can use it, and the other project keeps its review", async () => {
	startNuget(DEPRECATED_RELEASES)
	const atticProjectPath = "src/Attic/Attic.csproj"
	const toProjectText = (frameworkName: string): string =>
		toDotnetBuildText(
			`${toFrameworkGroup(frameworkName)}\n<ItemGroup><PackageReference Include="Acme.Kettle" Version="7.0.0" /></ItemGroup>`,
		)
	const { findings: packageFindings } = await readDotnetPackageReport({
		snapshotFiles: new Map([
			[atticProjectPath, toProjectText("net48")],
			[KITCHEN_PROJECT_PATH, toProjectText("net8.0")],
		]),
	})

	// expect the review where the replacement does not run
	expect(packageFindings).toMatchObject([
		{ findingType: "replacePackage", filePath: KITCHEN_PROJECT_PATH },
		{ findingType: "reviewPackageChange", filePath: atticProjectPath },
	])
	expect(packageFindings[0]?.fix).not.toContain("names no target framework")
})

test("a deprecation that names no other package, and one whose other package is gone, are reviews", async () => {
	const nugetDeprecations = [
		{ reasons: ["Legacy"] },
		{ reasons: ["Legacy"], alternatePackage: { id: "Acme.Samovar", range: "*" } },
	]
	for (const nugetDeprecation of nugetDeprecations) {
		startNuget({
			"Acme.Kettle": [{ version: "1.0.0", publishedAt: "2024-01-01T00:00:00Z", deprecation: nugetDeprecation }],
		})
		const { packageChanges, findings: packageFindings } = await readDotnetPackageReport({
			snapshotFiles: toKitchenFiles('<PackageReference Include="Acme.Kettle" Version="1.0.0" />'),
		})
		expect(packageChanges).toMatchObject([
			{ packageChangeKinds: ["Deprecations"], packageChangeSummary: "Acme.Kettle 1.0.0 is deprecated." },
		])
		expect(packageChanges[0]).not.toHaveProperty("replacementPackageName")
		expect(packageFindings).toMatchObject([{ findingType: "reviewPackageChange", filePath: KITCHEN_PROJECT_PATH }])
	}
})

test("a package whose types Carl does not know gets no adoption", async () => {
	startNuget({
		"Acme.Kettle": [
			{ version: "1.0.0", publishedAt: "2025-01-01T00:00:00Z" },
			{ version: "2.0.0", publishedAt: "2026-01-01T00:00:00Z", releaseNotes: "- Add a timer to `Kettle.Boil`" },
		],
	})
	const { packageChanges } = await readDotnetPackageReport({
		snapshotFiles: toKitchenFiles(
			'<PackageReference Include="Acme.Kettle" Version="1.0.0" />',
			"net8.0",
			RECIPES_FILE.replace("using Newtonsoft.Json", "using Acme").replace("JsonConvert.SerializeObject", "Kettle.Boil"),
		),
	})
	expect(packageChanges).toEqual([])
})

test("a NuGet package keeps its own row and Fix Prompt beside an npm package of the same name", async () => {
	startNuget({
		Pages: [
			{
				version: "1.0.0",
				publishedAt: "2024-01-01T00:00:00Z",
				deprecation: { reasons: ["Legacy"], alternatePackage: { id: "Acme.Samovar", range: "*" } },
			},
		],
		"Acme.Samovar": [{ version: "8.0.0", publishedAt: "2026-01-01T00:00:00Z" }],
	})
	const { packageChanges, findings: packageFindings } = await readDotnetPackageReport({
		snapshotFiles: new Map([...npmFiles, ...toKitchenFiles('<PackageReference Include="Pages" Version="1.0.0" />')]),
		packageMetadata: [
			["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
		],
	})

	// the NuGet row names the line in the project and its page on nuget.org
	expect(packageChanges).toHaveLength(2)
	expect(packageChanges.find(({ ecosystem }) => ecosystem === "nuget")).toMatchObject({
		packageName: "Pages",
		declarationPath: KITCHEN_PROJECT_PATH,
		declarationLine: 3,
		packageEvidenceUrl: "https://www.nuget.org/packages/Pages",
		packageCallSites: [],
	})
	expect(packageChanges.find(({ ecosystem }) => ecosystem !== "nuget")).toMatchObject({
		packageName: "pages",
		packageCallSites: [{ filePath: "src/export.ts", line: 2 }],
	})

	// each package has a finding of its own with its own steps
	expect(packageFindings).toMatchObject([
		{ filePath: "src/export.ts", fix: expect.stringContaining("Move pages to 1.2.0") },
		{ filePath: KITCHEN_PROJECT_PATH, fix: expect.stringContaining("Replace Pages with Acme.Samovar 8.0.0.") },
	])
})
