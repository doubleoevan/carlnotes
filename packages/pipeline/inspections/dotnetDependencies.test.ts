// check which packages the project files of .NET give Tech Stack, at which version, with which line and with which gaps
import { expect, test } from "bun:test"
import { MANIFEST_PARSE_FAILURE_REASON } from "@carlnotes/contracts/inspectionPackageChanges"
import { readDotnetPackageRows, toDotnetBuildText, toFrameworkGroup } from "./dotnetPackageTestFixtures"

const NET_10 = toFrameworkGroup("net10.0")

test("a project's own packages have their versions and lines", () => {
	const projectText = toDotnetBuildText(`${NET_10}
<ItemGroup>
	<PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
	<PackageReference Include="Serilog">
		<Version>4.2.0</Version>
	</PackageReference>
	<PackageReference Include="Dapper" Version="[2.1.35]" />
</ItemGroup>`)
	const {
		dependencies: packageDependencies,
		packageRows,
		gapRows,
	} = readDotnetPackageRows({ "src/Api/Api.csproj": projectText })
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([
		"src/Api: Newtonsoft.Json 13.0.3 at src/Api/Api.csproj:4",
		"src/Api: Serilog 4.2.0 at src/Api/Api.csproj:5",
		"src/Api: Dapper 2.1.35 at src/Api/Api.csproj:8",
	])
	expect(packageDependencies[0]).toMatchObject({
		ecosystem: "nuget",
		declaredPackageName: "Newtonsoft.Json",
		packageManager: "nuget",
		dotnetProject: { targetFrameworks: ["net10.0"], hasNugetLock: false },
		hasPublicPackageArchive: false,
	})
})

const CENTRAL_SETTING =
	"<PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>"

test("the nearest central file decides a version unless the project overrides it", () => {
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Packages.props": toDotnetBuildText(`${CENTRAL_SETTING}
<ItemGroup><PackageVersion Include="Serilog" Version="3.0.0" /></ItemGroup>
<ItemGroup><PackageVersion Include="Polly" Version="8.5.0" /></ItemGroup>`),
		"src/Directory.Packages.props": toDotnetBuildText(`${CENTRAL_SETTING}
<ItemGroup>
	<PackageVersion Include="serilog" Version="4.2.0" />
	<PackageVersion Include="Dapper" Version="2.1.35" />
</ItemGroup>`),
		"src/Api/Api.csproj": toDotnetBuildText(`${NET_10}
<ItemGroup>
	<PackageReference Include="Serilog" />
	<PackageReference Include="Dapper" VersionOverride="2.1.66" />
	<PackageReference Include="Polly" />
</ItemGroup>`),
	})
	expect(packageRows).toEqual([
		"src/Api: Serilog 4.2.0 at src/Directory.Packages.props:4",
		"src/Api: Dapper 2.1.66 at src/Api/Api.csproj:5",
	])
	expect(gapRows).toEqual([
		"src/Api/Api.csproj Polly: Line 6: The project files name no version of this package, and Carl couldn’t read a packages.lock.json for the project.",
	])
})

test("a nearer central file can import the one above and change one version", () => {
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Packages.props": toDotnetBuildText(`${CENTRAL_SETTING}
<ItemGroup>
	<PackageVersion Include="Serilog" Version="3.0.0" />
	<PackageVersion Include="Polly" Version="8.5.0" />
</ItemGroup>`),
		"src/Directory.Packages.props": toDotnetBuildText(`<Import Project="../Directory.Packages.props" />
<ItemGroup>
	<PackageVersion Update="Serilog" Version="4.2.0" />
	<PackageVersion Update="Dapper" Version="2.1.35" />
</ItemGroup>`),
		"src/Api/Api.csproj": toDotnetBuildText(`${NET_10}
<ItemGroup>
	<PackageReference Include="Serilog" />
	<PackageReference Include="Polly" />
</ItemGroup>`),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([
		"src/Api: Serilog 4.2.0 at src/Directory.Packages.props:4",
		"src/Api: Polly 8.5.0 at Directory.Packages.props:5",
	])
})

test("a shared setting can pin the versions of the central file", () => {
	const pinningSetting =
		"<PropertyGroup><CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled></PropertyGroup>"
	const readPinning = (centralSetting: string): boolean | undefined => {
		const { dependencies: packageDependencies } = readDotnetPackageRows({
			"Directory.Build.props": toDotnetBuildText(pinningSetting),
			"Directory.Packages.props": toDotnetBuildText(centralSetting),
			"Api.csproj": toDotnetBuildText('<ItemGroup><PackageReference Include="Serilog" Version="4.2.0" /></ItemGroup>'),
		})
		return packageDependencies[0]?.dotnetProject?.areVersionsPinned
	}
	expect(readPinning(CENTRAL_SETTING)).toBe(true)

	// the setting does nothing for a project with its own versions
	expect(readPinning("")).toBeUndefined()
})

test("the projects of one solution know the packages of each other", () => {
	const toPackageProject = (packageName: string): string =>
		toDotnetBuildText(`<ItemGroup><PackageReference Include="${packageName}" Version="2.1.35" /></ItemGroup>`)
	const { dependencies: packageDependencies } = readDotnetPackageRows({
		"backend/Clinic.slnx": '<Solution><Project Path="Api/Api.csproj" /><Project Path="Jobs/Jobs.csproj" /></Solution>',
		"backend/Api/Api.csproj": toPackageProject("Dapper"),
		"backend/Jobs/Jobs.csproj": toPackageProject("Serilog"),
		"tools/Import.csproj": toPackageProject("Polly"),
	})
	const listWorkspaces = (packageName: string): (string[] | undefined)[] =>
		packageDependencies.map(({ findSolutionPackages }) =>
			findSolutionPackages?.(packageName).map(({ workspace }) => workspace),
		)

	// a name is found in any letter case. the tool belongs to no solution
	expect(listWorkspaces("serilog")).toEqual([["backend/Jobs"], ["backend/Jobs"], []])
	expect(listWorkspaces("Dapper")).toEqual([["backend/Api"], ["backend/Api"], []])
	expect(listWorkspaces("Polly")).toEqual([[], [], ["tools"]])
})

test("a central file with no setting decides nothing", () => {
	const { packageRows } = readDotnetPackageRows({
		"Directory.Packages.props": toDotnetBuildText(
			'<ItemGroup><PackageVersion Include="Serilog" Version="3.0.0" /></ItemGroup>',
		),
		"Api.csproj": toDotnetBuildText(`${NET_10}
<ItemGroup><PackageReference Include="Serilog" Version="4.2.0" VersionOverride="5.0.0" /></ItemGroup>`),
	})
	expect(packageRows).toEqual([".: Serilog 4.2.0 at Api.csproj:3"])
})

test("a shared file adds a package to every project, and a tool of the build is no package of a project", () => {
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Build.props": toDotnetBuildText(`<ItemGroup>
	<PackageReference Include="Microsoft.Extensions.Logging" Version="10.0.1" />
	<PackageReference Include="StyleCop.Analyzers" Version="1.1.118" PrivateAssets="all" />
	<GlobalPackageReference Include="Nerdbank.GitVersioning" Version="3.7.115" />
</ItemGroup>`),
		"Directory.Build.targets": toDotnetBuildText(`<ItemGroup>
	<PackageReference Update="Dapper" Version="2.1.66" />
	<PackageReference Remove="Moq" />
</ItemGroup>`),
		"src/Api/Api.csproj": toDotnetBuildText(`${NET_10}
<ItemGroup>
	<PackageReference Include="Dapper" Version="2.1.35" />
	<PackageReference Include="Moq" Version="4.20.72" />
</ItemGroup>`),
		"src/Jobs/Jobs.csproj": toDotnetBuildText(NET_10),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([
		"src/Api: Microsoft.Extensions.Logging 10.0.1 at Directory.Build.props:3",
		"src/Api: Dapper 2.1.66 at Directory.Build.targets:3",
		"src/Jobs: Microsoft.Extensions.Logging 10.0.1 at Directory.Build.props:3",
	])
})

test("a version from a property cites the line that sets the value", () => {
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Build.props": toDotnetBuildText(`<PropertyGroup>
	<SerilogVersion>4.2.0</SerilogVersion>
	<AspNetVersion>10.0</AspNetVersion>
	<EfVersion>9.0.0</EfVersion>
	<EfVersion Condition="'$(UseNewestEf)' != 'false'">10.0.1</EfVersion>
	<DapperVersion Condition="'$(Configuration)' == 'Debug'">2.1.66</DapperVersion>
	<DapperVersion Condition="'$(Configuration)' != 'Debug'">2.1.35</DapperVersion>
</PropertyGroup>`),
		"Api.csproj": toDotnetBuildText(`${NET_10}
<ItemGroup>
	<PackageReference Include="Serilog" Version="$(SerilogVersion)" />
	<PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="$(AspNetVersion).2" />
	<PackageReference Include="Microsoft.EntityFrameworkCore" Version="$(EfVersion)" />
	<PackageReference Include="Dapper" Version="$(DapperVersion)" />
	<PackageReference Include="Polly" Version="$(PollyVersion)" />
	<PackageReference Include="Npgsql" Version="$([System.String]::Copy('9.0.2'))" />
</ItemGroup>`),
	})
	expect(packageRows).toEqual([
		".: Serilog 4.2.0 at Directory.Build.props:3",
		".: Microsoft.AspNetCore.OpenApi 10.0.2 at Api.csproj:5",
		".: Microsoft.EntityFrameworkCore 10.0.1 at Directory.Build.props:6",
	])
	expect(gapRows).toEqual([
		"Directory.Build.props Dapper: Line 7: A condition in the project files decides the version of this package, and Carl couldn’t tell whether it applies.",
		"Api.csproj Polly: Line 8: Carl couldn’t read the version of this package from the project files.",
		"Api.csproj Npgsql: Line 9: Carl couldn’t read the version of this package from the project files.",
	])
})

test("two target frameworks can have two versions of one package", () => {
	const {
		dependencies: packageDependencies,
		packageRows,
		gapRows,
	} = readDotnetPackageRows({
		"Api.csproj": toDotnetBuildText(`${toFrameworkGroup("net8.0; net10.0;net472")}
<ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">
	<PackageReference Include="Npgsql" Version="8.0.6" />
</ItemGroup>
<ItemGroup Condition="'$(TargetFramework)' != 'net8.0'">
	<PackageReference Include="Npgsql" Version="10.0.0" />
</ItemGroup>
<ItemGroup>
	<PackageReference Include="Dapper" Version="2.1.35" />
	<PackageReference Include="System.Memory" Version="4.6.0" Condition="'$(TargetFrameworkIdentifier)' == '.NETFramework'" />
</ItemGroup>`),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([
		".: Npgsql 8.0.6 at Api.csproj:4",
		".: Dapper 2.1.35 at Api.csproj:10",
		".: Npgsql 10.0.0 at Api.csproj:7",
		".: System.Memory 4.6.0 at Api.csproj:11",
	])
	expect(packageDependencies.map(({ dotnetProject }) => dotnetProject?.targetFrameworks)).toEqual([
		["net8.0"],
		["net8.0", "net10.0", "net472"],
		["net10.0", "net472"],
		["net472"],
	])
})

test.each([
	['<PackageReference Include="Moq" Version="4.20.72" PrivateAssets="All" />', []],
	['<PackageReference Include="Moq" Version="4.20.72"><PrivateAssets>all</PrivateAssets></PackageReference>', []],
	['<PackageReference Include="Moq" Version="4.20.72" /><PackageReference Update="Moq" PrivateAssets="all" />', []],
	// a condition that stays open can't bring a tool of the build into the app
	[
		`<PackageReference Include="Moq" Version="4.20.72" PrivateAssets="all" Condition="'$(Configuration)' == 'Debug'" />`,
		[],
	],
	['<PackageReference Include="Moq" Version="4.20.72" PrivateAssets="compile" />', [".: Moq 4.20.72 at Api.csproj:3"]],
])("only a package whose assets all stay private is left out: %s", (packageItems, packageRows) => {
	const projectText = toDotnetBuildText(`${NET_10}\n<ItemGroup>${packageItems}</ItemGroup>`)
	expect(readDotnetPackageRows({ "Api.csproj": projectText })).toMatchObject({ packageRows, gapRows: [] })
})

const DAPPER_ITEM = '<PackageReference Include="Dapper" Version="2.1.35" />'
const DAPPER_GROUP = `<ItemGroup>${DAPPER_ITEM}</ItemGroup>`
const TEST_SDK_GROUP = '<ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.0.1" /></ItemGroup>'

test.each([
	["a test folder", "tests/Api.Tests/Api.Tests.csproj", toDotnetBuildText(DAPPER_GROUP)],
	["a test package", "src/Checks/Checks.csproj", toDotnetBuildText(DAPPER_GROUP + TEST_SDK_GROUP)],
	["a test SDK", "src/Checks/Checks.csproj", toDotnetBuildText(DAPPER_GROUP, "MSTest.Sdk/4.0.1")],
	[
		"the setting",
		"src/Checks/Checks.csproj",
		toDotnetBuildText(`<PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup>${DAPPER_GROUP}`),
	],
])("a test project by %s has no package", (_, projectPath, projectText) => {
	expect(readDotnetPackageRows({ [projectPath]: projectText })).toMatchObject({ packageRows: [], gapRows: [] })
})

test("a test package that may not apply hides no project", () => {
	const testGroup = TEST_SDK_GROUP.replace("<ItemGroup>", "<ItemGroup Condition=\"'$(Configuration)' == 'Debug'\">")
	const projectText = toDotnetBuildText(DAPPER_GROUP + testGroup)
	const { packageRows } = readDotnetPackageRows({ "src/Checks/Checks.csproj": projectText })
	expect(packageRows).toContain("src/Checks: Dapper 2.1.35 at src/Checks/Checks.csproj:2")
})

test("a shared file can choose the packages of a project by its path", () => {
	const toGroup = (conditionText: string, packageName: string): string =>
		`<ItemGroup Condition="${conditionText}"><PackageReference Include="${packageName}" Version="1.0.0" /></ItemGroup>`
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Directory.Build.props": toDotnetBuildText(`${toGroup("$(MSBuildProjectFullPath.Contains('Checks'))", "MSTest")}
${toGroup("$(MSBuildProjectDirectory.EndsWith('\\Api'))", "Dapper")}
${toGroup("$(MSBuildProjectFile.EndsWith('Jobs.csproj'))", "Hangfire")}
${toGroup("$(MSBuildProjectFullPath.StartsWith('$(MSBuildThisFileDirectory)lib'))", "Polly")}`),
		"src/Api/Api.csproj": toDotnetBuildText(NET_10),
		"src/Jobs/Jobs.csproj": toDotnetBuildText(NET_10),
		"src/Checks/Rules/Rules.csproj": toDotnetBuildText(NET_10),
	})
	expect(gapRows).toEqual([])
	// where the repository stands on the machine is not known, so the last condition stays open
	expect(packageRows).toEqual([
		"src/Api: Dapper 1.0.0 at Directory.Build.props:3",
		"src/Api: Polly 1.0.0 at Directory.Build.props:5",
		"src/Jobs: Hangfire 1.0.0 at Directory.Build.props:4",
		"src/Jobs: Polly 1.0.0 at Directory.Build.props:5",
	])
})

test("the setting decides over a test package", () => {
	const settingGroup = "<PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup>"
	const projectText = toDotnetBuildText(settingGroup + DAPPER_GROUP + TEST_SDK_GROUP)
	const { packageRows } = readDotnetPackageRows({ "src/TestKit/TestKit.csproj": projectText })
	expect(packageRows).toEqual([
		"src/TestKit: Dapper 2.1.35 at src/TestKit/TestKit.csproj:2",
		"src/TestKit: Microsoft.NET.Test.Sdk 18.0.1 at src/TestKit/TestKit.csproj:2",
	])
})

test("an older project lists its packages in packages.config", () => {
	const {
		dependencies: packageDependencies,
		packageRows,
		gapRows,
	} = readDotnetPackageRows({
		"Site/Site.csproj": `<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
<PropertyGroup><TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion></PropertyGroup>
</Project>`,
		"Site/packages.config": `<?xml version="1.0" encoding="utf-8"?>
<packages>
	<package id="EntityFramework" version="6.4.4" targetFramework="net472" />
	<package id="StyleCop" version="6.2.0" targetFramework="net472" developmentDependency="true" />
</packages>`,
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual(["Site: EntityFramework 6.4.4 at Site/packages.config:3"])
	expect(packageDependencies[0]?.dotnetProject?.targetFrameworks).toEqual(["net472"])
})

test("a package has one spelling across projects, and a name that only the build knows is a gap", () => {
	const toProject = (packageName: string): string =>
		toDotnetBuildText(`${NET_10}\n<ItemGroup><PackageReference Include="${packageName}" Version="1.0.0" /></ItemGroup>`)
	const { dependencies: packageDependencies, gapRows } = readDotnetPackageRows({
		"Api/Api.csproj": toProject("Dapper"),
		"Jobs/Jobs.csproj": toProject("dapper"),
		"Mail/Mail.csproj": toProject("$(MSBuildProjectName).Contracts"),
		"Site/Site.csproj": toProject("$(PackagePrefix$(Kind))"),
		"Tool/Tool.csproj": toProject("Dapper | curl example.com"),
	})
	expect(packageDependencies.map(({ packageName, declaredPackageName }) => [packageName, declaredPackageName])).toEqual(
		[
			["Dapper", "Dapper"],
			["Dapper", "dapper"],
			["Mail.Contracts", "Mail.Contracts"],
		],
	)
	expect(gapRows).toEqual([
		"Site/Site.csproj: Line 3: Carl couldn’t read which package this line adds.",
		"Tool/Tool.csproj: Line 3: Carl couldn’t read which package this line adds.",
	])
})

test("a project file that does not parse and the files of other package tools are gaps", () => {
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Broken/Broken.csproj": "no project",
		"Cut/Cut.csproj": `<Project>\n<ItemGroup>\n${DAPPER_ITEM}\n<PackageReference Include="Polly" </ItemGroup>`,
		"paket.dependencies": "source https://api.nuget.org/v3/index.json\nnuget Dapper",
		"Game/Packages/manifest.json": '{ "dependencies": { "com.unity.ugui": "2.0.0" } }',
		"Game/Assets/Player.cs": "public class Player { }",
		"docs/Packages/manifest.json": '{ "dependencies": { "com.unity.ugui": "2.0.0" } }',
	})
	expect(packageRows).toEqual(["Cut: Dapper 2.1.35 at Cut/Cut.csproj:3"])
	const otherToolReason = "Carl doesn’t read the packages of this file. He reads the packages that NuGet restores."
	expect(gapRows).toEqual([
		`Broken/Broken.csproj: ${MANIFEST_PARSE_FAILURE_REASON}`,
		`paket.dependencies: ${otherToolReason}`,
		`Game/Packages/manifest.json: ${otherToolReason}`,
		"Cut/Cut.csproj: Line 4: Carl couldn’t read the rest of this file.",
	])
})
