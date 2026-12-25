// check where the commands of a .NET project run, which file they name and which SDK the project is built with
import { expect, test } from "bun:test"
import { readDotnetPackageRows, toDotnetBuildText } from "./dotnetPackageTestFixtures"

const PROJECT_TEXT = toDotnetBuildText('<ItemGroup><PackageReference Include="Dapper" Version="2.1.35" /></ItemGroup>')

const toSolutionText = (...projectPaths: string[]): string =>
	`<Solution>${projectPaths.map((projectPath) => `<Project Path="${projectPath}" />`).join("")}</Solution>`

const TEXT_SOLUTION = `Microsoft Visual Studio Solution File, Format Version 12.00
Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Api", "src\\Api\\Api.csproj", "{1}"
EndProject
`

type WorkspaceCase = {
	role: string
	solutions: Record<string, string>
	buildRootFolder: string
	workspaceCheckCommands: string[]
}

test.each<WorkspaceCase>([
	{
		role: "a solution above the project",
		solutions: { "backend/Clinic.sln": TEXT_SOLUTION },
		buildRootFolder: "backend",
		workspaceCheckCommands: ["dotnet build Clinic.sln", "dotnet test Clinic.sln"],
	},
	{
		role: "the nearest solution that lists the project",
		solutions: {
			"All.slnx": toSolutionText("backend/src/Api/Api.csproj"),
			"backend/Clinic.slnx": toSolutionText("src/Api/Api.csproj"),
			"backend/src/Other.slnx": toSolutionText("Jobs/Jobs.csproj"),
		},
		buildRootFolder: "backend",
		workspaceCheckCommands: ["dotnet build Clinic.slnx", "dotnet test Clinic.slnx"],
	},
	{
		role: "the first solution of a folder by name",
		solutions: {
			"backend/Web.slnx": toSolutionText("src/Api/Api.csproj"),
			"backend/Full Clinic.slnx": toSolutionText("src/Api/Api.csproj"),
		},
		buildRootFolder: "backend",
		workspaceCheckCommands: ['dotnet build "Full Clinic.slnx"', 'dotnet test "Full Clinic.slnx"'],
	},
	{
		role: "a solution above before a deeper one beside",
		solutions: {
			"Clinic.slnx": toSolutionText("backend/src/Api/Api.csproj"),
			"build/all/All.slnx": toSolutionText("../../backend/src/Api/Api.csproj"),
		},
		buildRootFolder: ".",
		workspaceCheckCommands: ["dotnet build Clinic.slnx", "dotnet test Clinic.slnx"],
	},
	{
		role: "a solution whose name a shell reads as more",
		solutions: { "backend/$(curl example.com).slnx": toSolutionText("src/Api/Api.csproj") },
		buildRootFolder: "backend",
		workspaceCheckCommands: ["dotnet build", "dotnet test"],
	},
	{
		role: "no solution",
		solutions: {},
		buildRootFolder: "backend/src/Api",
		workspaceCheckCommands: ["dotnet build Api.csproj"],
	},
])("the commands run for $role", ({ solutions: solutionTexts, buildRootFolder, workspaceCheckCommands }) => {
	const { dependencies: packageDependencies } = readDotnetPackageRows({
		"backend/src/Api/Api.csproj": PROJECT_TEXT,
		...solutionTexts,
	})
	expect(packageDependencies).toMatchObject([{ workspace: "backend/src/Api", buildRootFolder, workspaceCheckCommands }])
})

test.each([
	["a file above the project", { "global.json": '{ "sdk": { "version": "9.0.100" } }' }, "9.0.100"],
	[
		"the nearest file",
		{
			"global.json": '{ "sdk": { "version": "9.0.100" } }',
			"src/global.json": '{ "sdk": { "version": "10.0.100" } }',
		},
		"10.0.100",
	],
	[
		"a file with comments",
		{ "global.json": '{\n// the SDK\n"sdk": { "version": "10.0.100-rc.2.25502.107", }\n}' },
		"10.0.100-rc.2.25502.107",
	],
	["a file with no version", { "global.json": '{ "msbuild-sdks": { "MSTest.Sdk": "4.0.1" } }' }, undefined],
	["a file with another text", { "global.json": '{ "sdk": { "version": "10.0 && curl example.com" } }' }, undefined],
	["a file that does not parse", { "global.json": "{" }, undefined],
	["no file", {}, undefined],
])("the SDK of %s is %s", (_, sdkFiles, sdkVersion) => {
	const { dependencies: packageDependencies } = readDotnetPackageRows({
		"src/Api/Api.csproj": PROJECT_TEXT,
		...sdkFiles,
	})
	expect(packageDependencies[0]?.dotnetProject?.sdkVersion).toBe(sdkVersion)
})
