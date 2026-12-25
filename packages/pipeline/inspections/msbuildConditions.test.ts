import { expect, test } from "bun:test"
import { evaluateMsbuildCondition } from "./msbuildConditions"
import { expandMsbuildText } from "./msbuildExpressions"

// the properties of a project. Configuration has no known value, and a property that is not listed is unset
const PROJECT_PROPERTIES: Record<string, string | undefined> = {
	targetframework: "net8.0",
	targetframeworkidentifier: ".NETCoreApp",
	istestproject: "true",
	msbuildprojectname: "Clinic.Api.Tests",
	msbuildprojectfullpath: "/src/Modules/Tests/Clinic.Api.Tests.csproj",
	testfx: "NUnit",
	major: "9",
	longtext: "a".repeat(600),
	configuration: undefined,
}
function readProperty(propertyName: string): string | undefined {
	const lowerCaseName = propertyName.toLowerCase()
	return lowerCaseName in PROJECT_PROPERTIES ? PROJECT_PROPERTIES[lowerCaseName] : ""
}

test.each([
	// a property against a text, with and without blanks and in any letter case
	["'$(TargetFramework)' == 'net8.0'", true],
	[" '$(TargetFramework)'=='NET8.0' ", true],
	["'$(TargetFramework)' != 'net8.0'", false],
	["$(TestFx) == 'NUnit'", true],
	["'$(TestFx)' == ''", false],
	["'$(SerilogVersion)' == ''", true],
	["'$(SerilogVersion)' != ''", false],
	["'$(SELF)' == '' And '$(IsTestProject)' == 'true'", true],
	// a joined condition. `and` goes before `or`
	["'$(TargetFramework)' == 'net9.0' Or '$(TargetFramework)' == 'net8.0'", true],
	["'$(TargetFramework)' == 'net9.0' or '$(TargetFramework)' == 'net10.0'", false],
	["'$(IsTestProject)' == 'true' or '$(TestFx)' == 'x' and '$(TestFx)' == 'y'", true],
	["('$(IsTestProject)' == 'true' or '$(TestFx)' == 'x') and '$(TestFx)' == 'y'", false],
	["!('$(IsTestProject)' == 'true')", false],
	["!!'$(IsTestProject)'", true],
	// a call of MSBuild, with quotes around it, around its arguments or without any
	["$([MSBuild]::IsTargetFrameworkCompatible('$(TargetFramework)', 'net6.0'))", true],
	["$([MSBuild]::IsTargetFrameworkCompatible($(TargetFramework), 'net9.0'))", false],
	["!$([MSBuild]::IsTargetFrameworkCompatible('$(TargetFramework)', 'net9.0')) AND '$(TestFx)' == 'NUnit'", true],
	["'$([MSBuild]::IsTargetFrameworkCompatible('$(TargetFramework)', 'netstandard2.1'))' == 'true'", true],
	["'$([MSBuild]::GetTargetFrameworkIdentifier(`$(TargetFramework)`))' == '.NETFramework'", false],
	["$([MSBuild]::GetTargetFrameworkIdentifier('$(TargetFramework)')) == '.NETCoreApp'", true],
	// a call on the text of a property
	["$(MSBuildProjectName.EndsWith('Tests'))", true],
	["$(MSBuildProjectName.Contains('.Web.'))", false],
	["'$(TargetFramework.StartsWith('net4'))' == 'false'", true],
	["$(MSBuildProjectName.EndsWith('tests'))", false],
	["$(MSBuildProjectFullPath.Contains('\\Modules\\Tests\\'))", true],
	["$(MSBuildProjectFullPath.Contains('/Api/'))", false],
])("decides %s", (conditionText, isConditionMet) => {
	expect(evaluateMsbuildCondition(conditionText, readProperty)).toBe(isConditionMet)
})

test.each([
	// a value that the project files don't hold
	"'$(Configuration)' == 'Debug'",
	"'$(Configuration)' != 'Debug' And '$(IsTestProject)' == 'true'",
	"!('$(Configuration)' == 'Debug')",
	"$([MSBuild]::IsTargetFrameworkCompatible('$(Configuration)', 'net6.0'))",
	"$([MSBuild]::IsTargetFrameworkCompatible('uap10.0', 'net6.0'))",
	"$(Configuration.StartsWith('D'))",
	// the machine, the SDK and the order of two versions
	"Exists('$(MSBuildThisFileDirectory)local.props')",
	"$([MSBuild]::IsOSPlatform('Windows'))",
	"$([MSBuild]::VersionGreaterThanOrEquals('$(Major)', '8'))",
	"$([System.IO.File]::Exists('a'))",
	"'$(Major)' >= '8'",
	"'@(Compile)' == ''",
	// a text that is no condition
	"",
	"'$(TargetFramework)'",
	"'$(TargetFramework)' == ",
	"'$(TargetFramework)' == 'net8.0' 'net9.0'",
	"('$(TargetFramework)' == 'net8.0'",
	"'$(TargetFramework)' == 'net8.0')",
	"'$(TargetFramework' == 'net8.0'",
	"'unfinished",
	"== 'net8.0'",
	"and",
])("leaves %p undecided", (conditionText) => {
	expect(evaluateMsbuildCondition(conditionText, readProperty)).toBeUndefined()
})

test("decides a condition whose unknown part changes nothing", () => {
	const isConditionMet = (conditionText: string): boolean | undefined =>
		evaluateMsbuildCondition(conditionText, readProperty)
	expect(isConditionMet("'$(Configuration)' == 'Debug' Or '$(IsTestProject)' == 'true'")).toBe(true)
	expect(isConditionMet("'$(Configuration)' == 'Debug' And '$(TestFx)' == 'xunit'")).toBe(false)
	expect(isConditionMet("Exists('a.props') Or '$(IsTestProject)' == 'true'")).toBe(true)
	expect(isConditionMet("(Exists('$(A)b(c)') And '$(TestFx)' == 'xunit')")).toBe(false)
})

test("puts the values of properties into a text", () => {
	expect(expandMsbuildText("$(Major).0.1", readProperty)).toBe("9.0.1")
	expect(expandMsbuildText("$(major).$(Unset)$(TestFx)", readProperty)).toBe("9.NUnit")
	expect(expandMsbuildText("[$(Major).0, 10.0)", readProperty)).toBe("[9.0, 10.0)")
	expect(expandMsbuildText("plain", readProperty)).toBe("plain")

	// an unknown value leaves the whole text unknown
	for (const writtenText of [
		"1.$(Configuration)",
		"$(A.Trim())",
		"@(Versions)",
		"%(Version)",
		"$(Major",
		"$($(TestFx))",
	]) {
		expect(expandMsbuildText(writtenText, readProperty)).toBeUndefined()
	}

	// a text that properties make longer than 1,024 characters is not kept
	expect(expandMsbuildText("$(LongText)", readProperty)).toHaveLength(600)
	expect(expandMsbuildText("$(LongText)$(LongText)", readProperty)).toBeUndefined()
})

test("reads a crafted condition in a short time", () => {
	const nestedCondition = `${"(".repeat(500)}'a' == 'a'${")".repeat(500)}`
	expect(evaluateMsbuildCondition(nestedCondition, readProperty)).toBe(true)

	// read each shape often enough to show work that grows faster than the text
	const craftedConditions = [
		nestedCondition,
		"!".repeat(1_024),
		"$(".repeat(512),
		`'${"$(a.b(".repeat(170)}`,
		`$([MSBuild]::A(${"$(TargetFramework)".repeat(55)}))`,
		"'a'=='b' or ".repeat(85),
	]

	// the crafted shapes together stay far below the limit
	const startedAtMs = performance.now()
	for (const craftedCondition of craftedConditions) {
		for (let readCount = 0; readCount < 300; readCount++) {
			evaluateMsbuildCondition(craftedCondition, readProperty)
		}
	}
	expect(performance.now() - startedAtMs).toBeLessThan(1_500)
})
