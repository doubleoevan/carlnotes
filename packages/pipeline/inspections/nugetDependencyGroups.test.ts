// check which packages of a NuGet release count for a project's target framework
import { expect, test } from "bun:test"
import { toDotnetFramework } from "./dotnetFrameworks"
import { findNugetDependencyGroup } from "./nugetDependencyGroups"

test.each<[projectFramework: string, packageFrameworks: string[], nearestFramework: string | undefined]>([
	// the newest version that the project can use
	["net9.0", ["net10.0", "net8.0", ".NETStandard2.0"], "net8.0"],
	["net10.0", [".NETCoreApp3.1", "net6.0", ".NETStandard2.1"], "net6.0"],

	// the project's own family comes before .NET Standard
	["net472", [".NETStandard2.0", ".NETFramework4.6.2"], ".NETFramework4.6.2"],
	["net10.0", [".NETStandard2.1", ".NETCoreApp2.0"], ".NETCoreApp2.0"],
	["netstandard2.0", [".NETFramework4.6.1", ".NETStandard1.3"], ".NETStandard1.3"],

	// a group for the project's operating system comes before the same version for every system
	["net8.0-windows", ["net8.0", "net8.0-windows7.0"], "net8.0-windows7.0"],
	["net8.0-windows", ["net8.0-windows7.0", "net8.0"], "net8.0-windows7.0"],
	["net8.0", ["net8.0-windows7.0", "net6.0"], "net6.0"],

	// no group fits
	["net8.0", ["net10.0", ".NETFramework4.8"], undefined],
	["net8.0", ["MonoAndroid10.0"], undefined],
	["net8.0", [], undefined],
])("a project for %s takes from %p the group for %p", (projectFramework, packageFrameworks, nearestFramework) => {
	const dependencyGroups = packageFrameworks.map((targetFramework) => ({ targetFramework, dependencies: [] }))
	expect(findGroup(dependencyGroups, projectFramework)?.targetFramework).toBe(nearestFramework)
})

test("a group with no framework counts only if no other one fits", () => {
	const generalGroup = { dependencies: [{ packageName: "Newtonsoft.Json", versionRange: "[13.0.1, )" }] }
	const net8Group = { targetFramework: "net8.0", dependencies: [] }
	expect(findGroup([generalGroup, net8Group], "net10.0")).toBe(net8Group)
	expect(findGroup([net8Group, generalGroup], "net10.0")).toBe(net8Group)
	expect(findGroup([net8Group, generalGroup], "net48")).toBe(generalGroup)
})

function findGroup(
	dependencyGroups: Parameters<typeof findNugetDependencyGroup>[0],
	frameworkName: string,
): ReturnType<typeof findNugetDependencyGroup> {
	const projectFramework = toDotnetFramework(frameworkName)
	return projectFramework && findNugetDependencyGroup(dependencyGroups, projectFramework)
}
