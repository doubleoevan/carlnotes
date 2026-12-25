import { expect, test } from "bun:test"
import {
	canUseDotnetFramework,
	type DotnetFramework,
	isSameDotnetFramework,
	toDotnetFramework,
} from "./dotnetFrameworks"

// read a name that has to be a framework
function readFramework(frameworkName: string): DotnetFramework {
	const dotnetFramework = toDotnetFramework(frameworkName)
	if (!dotnetFramework) {
		throw new Error(`${frameworkName} is no framework`)
	}
	return dotnetFramework
}

test.each([
	["net8.0", ".NETCoreApp 8.0"],
	["net10.0", ".NETCoreApp 10.0"],
	["NET8.0-Windows10.0.19041.0", ".NETCoreApp 8.0 windows 10.0.19041.0"],
	["net9.0-android", ".NETCoreApp 9.0 android"],
	["netcoreapp3.1", ".NETCoreApp 3.1"],
	[".NETCoreApp,Version=v3.1", ".NETCoreApp 3.1"],
	["net10.0/linux-x64", ".NETCoreApp 10.0"],
	["net472", ".NETFramework 4.7.2"],
	["net48", ".NETFramework 4.8"],
	["net11", ".NETFramework 1.1"],
	[".NETFramework4.6.2", ".NETFramework 4.6.2"],
	[".NETFramework,Version=v4.7.2/win-x64", ".NETFramework 4.7.2"],
	[".NETFramework,Version=v4.0,Profile=Client", ".NETFramework 4.0"],
	["net40-client", ".NETFramework 4.0"],
	[".NETFramework5.0", ".NETCoreApp 5.0"],
	["netstandard2.0", ".NETStandard 2.0"],
	[".NETStandard1.3", ".NETStandard 1.3"],
])("reads the framework %s", (frameworkName, expectedFramework) => {
	const {
		family: frameworkFamily,
		version: frameworkVersion,
		platformName,
		platformVersion,
	} = readFramework(frameworkName)
	const nameParts = [frameworkFamily, frameworkVersion, platformName, platformVersion].filter(
		(namePart) => namePart !== undefined,
	)
	expect(nameParts.join(" ")).toBe(expectedFramework)
})

test.each([
	"",
	"net",
	"$(Frameworks)",
	"uap10.0",
	"MonoAndroid1.0",
	".NETPortable0.0-Profile259",
	"net8..0",
	"net8.0;net48",
])("reads no framework from %p", (frameworkName) => {
	expect(toDotnetFramework(frameworkName)).toBeUndefined()
})

test.each([
	// an older version of the same family
	{ project: "net8.0", package: "net6.0", canUse: true },
	{ project: "net8.0", package: "netcoreapp2.1", canUse: true },
	{ project: "net8.0", package: "net8.0", canUse: true },
	{ project: "net8.0", package: "net10.0", canUse: false },
	{ project: "net472", package: "net462", canUse: true },
	{ project: "net462", package: "net472", canUse: false },
	// .NET Framework and .NET don't mix
	{ project: "net8.0", package: "net48", canUse: false },
	{ project: "net48", package: "net8.0", canUse: false },
	// the .NET Standard that each framework implements
	{ project: "net8.0", package: "netstandard2.1", canUse: true },
	{ project: "netcoreapp2.1", package: "netstandard2.1", canUse: false },
	{ project: "netcoreapp2.1", package: "netstandard2.0", canUse: true },
	{ project: "netcoreapp1.1", package: "netstandard2.0", canUse: false },
	{ project: "net48", package: "netstandard2.0", canUse: true },
	{ project: "net48", package: "netstandard2.1", canUse: false },
	{ project: "net461", package: "netstandard2.0", canUse: true },
	{ project: "net46", package: "netstandard1.3", canUse: true },
	{ project: "net46", package: "netstandard1.4", canUse: false },
	{ project: "net452", package: "netstandard1.2", canUse: true },
	{ project: "net45", package: "netstandard1.2", canUse: false },
	{ project: "net40", package: "netstandard1.0", canUse: false },
	// a library for .NET Standard runs on every framework, so it can use nothing else
	{ project: "netstandard2.0", package: "netstandard1.6", canUse: true },
	{ project: "netstandard2.0", package: "netstandard2.1", canUse: false },
	{ project: "netstandard2.0", package: "net8.0", canUse: false },
	// a package for one operating system
	{ project: "net8.0", package: "net8.0-windows7.0", canUse: false },
	{ project: "net8.0-windows", package: "net8.0-windows7.0", canUse: true },
	{ project: "net8.0-windows", package: "net8.0", canUse: true },
	{ project: "net8.0-windows10.0.19041.0", package: "net8.0-windows7.0", canUse: true },
	{ project: "net8.0-windows7.0", package: "net8.0-windows10.0.19041.0", canUse: false },
	{ project: "net8.0-android", package: "net8.0-windows7.0", canUse: false },
])(
	"a project for $project can use a package for $package: $canUse",
	({ project: projectFramework, package: packageName, canUse }) => {
		expect(canUseDotnetFramework(readFramework(projectFramework), readFramework(packageName))).toBe(canUse)
	},
)

test("compares the name in a lockfile with the name in a project", () => {
	const isSameFramework = (firstName: string, secondName: string): boolean =>
		isSameDotnetFramework(readFramework(firstName), readFramework(secondName))
	expect(isSameFramework("net472", ".NETFramework,Version=v4.7.2")).toBe(true)
	expect(isSameFramework("net8.0-windows", "net8.0-windows7.0")).toBe(true)

	// a different platform version, a missing platform and another family are other frameworks
	expect(isSameFramework("net8.0-windows10.0.19041.0", "net8.0-windows7.0")).toBe(false)
	expect(isSameFramework("net8.0", "net8.0-windows7.0")).toBe(false)
	expect(isSameFramework("net8.0", "netstandard2.0")).toBe(false)
})
