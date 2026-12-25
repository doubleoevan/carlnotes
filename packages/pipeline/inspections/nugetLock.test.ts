// check whether a packages.lock.json decides the installed version of a NuGet package, and whether the lock is out of
// date
import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	readDotnetPackageRows,
	toDotnetBuildText,
	toFrameworkGroup,
	toNugetLockText,
} from "./dotnetPackageTestFixtures"
import { readNugetLock } from "./nugetLock"

// a project whose package items start on line 3
const toProjectText = (packageItems: string, frameworkNames = "net10.0"): string =>
	toDotnetBuildText(`${toFrameworkGroup(frameworkNames)}\n<ItemGroup>${packageItems}</ItemGroup>`)

const NPGSQL_ITEM = '<PackageReference Include="Npgsql" Version="10.0.*" />'

test("a lock decides the version of a range that can move", () => {
	const {
		dependencies: packageDependencies,
		packageRows,
		gapRows,
	} = readDotnetPackageRows({
		"Api/Api.csproj": toProjectText(NPGSQL_ITEM),
		"Api/packages.lock.json": toNugetLockText({
			"net10.0": {
				npgsql: { requested: "[10.0.*, )", resolved: "10.0.4" },
				"Microsoft.Extensions.Logging.Abstractions": { type: "Transitive", resolved: "10.0.0" },
			},
			"net10.0/linux-x64": { npgsql: { requested: "[10.0.*, )", resolved: "10.0.9" } },
		}),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual(["Api: Npgsql 10.0.4 at Api/Api.csproj:3"])
	expect(packageDependencies[0]?.dotnetProject).toEqual({ targetFrameworks: ["net10.0"], hasNugetLock: true })
})

test("a lock can resolve two versions for two target frameworks", () => {
	const {
		dependencies: packageDependencies,
		packageRows,
		gapRows,
	} = readDotnetPackageRows({
		"Api.csproj": toProjectText('<PackageReference Include="Npgsql" Version="*" />', "net472;net10.0;net8.0"),
		"packages.lock.json": toNugetLockText({
			".NETFramework,Version=v4.7.2": { Npgsql: { requested: "[*, )", resolved: "8.0.6" } },
			"net10.0": { Npgsql: { requested: "[*, )", resolved: "10.0.4" } },
			"net8.0": { Npgsql: { requested: "[*, )", resolved: "10.0.4" } },
		}),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([".: Npgsql 8.0.6 at Api.csproj:3", ".: Npgsql 10.0.4 at Api.csproj:3"])
	expect(packageDependencies.map(({ dotnetProject }) => dotnetProject?.targetFrameworks)).toEqual([
		["net472"],
		["net10.0", "net8.0"],
	])
})

test.each([
	["a plain version", "10.0.1"],
	["an exact version", "[10.0.1]"],
	["a range that starts at a version", "[10.0.1, 11.0.0)"],
])("%s counts as installed with no lock", (_, versionText) => {
	const packageItem = `<PackageReference Include="Npgsql" Version="${versionText}" />`
	expect(readDotnetPackageRows({ "Api.csproj": toProjectText(packageItem) })).toMatchObject({
		packageRows: [".: Npgsql 10.0.1 at Api.csproj:3"],
		gapRows: [],
	})
})

const VERSION_RANGE_REASON =
	"The project asks for a range of versions, and Carl couldn’t read a packages.lock.json for it."
const STALE_REASON = "packages.lock.json is out of date for this package, so the installed version is unknown."

test.each(["10.0.*", "*", "*-*", "(10.0.1, )", "(, 11.0.0]"])("%s is unknown with no lock", (versionText) => {
	const packageItem = `<PackageReference Include="Npgsql" Version="${versionText}" />`
	expect(readDotnetPackageRows({ "Api.csproj": toProjectText(packageItem) })).toMatchObject({
		packageRows: [],
		gapRows: [`Api.csproj Npgsql: Line 3: ${VERSION_RANGE_REASON}`],
	})
})

test.each([
	// NuGet writes the lock anew for a range that the lock does not have
	["10.0.*", { requested: "[9.0.*, )", resolved: "9.0.4" }, [], STALE_REASON],
	["10.0.*", { type: "Transitive", resolved: "9.0.4" }, [], STALE_REASON],
	["10.0.2", { requested: "[10.0.1, )", resolved: "10.0.1" }, [".: Npgsql 10.0.2 at Api.csproj:3"], undefined],
	// a version that only the build knows is the one of the lock
	[
		"$(OutsideVersion)",
		{ requested: "[10.0.1, )", resolved: "10.0.1" },
		[".: Npgsql 10.0.1 at Api.csproj:3"],
		undefined,
	],
	// a lock can hold any text
	["10.0.*", { requested: "[10.0.*, )", resolved: "10.0.4 && curl example.com" }, [], STALE_REASON],
])("the project asks for %s and its lock has %j", (versionText, lockedPackage, packageRows, staleReason) => {
	const packageItem = `<PackageReference Include="Npgsql" Version="${versionText}" />`
	expect(
		readDotnetPackageRows({
			"Api.csproj": toProjectText(packageItem),
			"packages.lock.json": toNugetLockText({ "net10.0": { Npgsql: lockedPackage } }),
		}),
	).toMatchObject({ packageRows, gapRows: staleReason ? [`Api.csproj Npgsql: Line 3: ${staleReason}`] : [] })
})

test("a lock settles two versions that a condition leaves open", () => {
	const debugItem = `<PackageReference Include="Npgsql" Version="9.0.0" Condition="'$(Configuration)' == 'Debug'" />`
	const { packageRows, gapRows } = readDotnetPackageRows({
		"Api.csproj": toProjectText(
			`${debugItem}\n<PackageReference Update="Npgsql" Version="10.0.*" Condition="'$(Configuration)' != 'Debug'" />`,
		),
		"packages.lock.json": toNugetLockText({ "net10.0": { Npgsql: { requested: "[10.0.*, )", resolved: "10.0.4" } } }),
	})
	expect(gapRows).toEqual([])
	expect(packageRows).toEqual([".: Npgsql 10.0.4 at Api.csproj:4"])
})

test.each(["{", "[]", '{ "version": 1, "dependencies": { "net10.0": { "Npgsql": "10.0.4" } } }'])(
	"a lock that can't be read is one gap, and the project's own versions count: %s",
	(lockText) => {
		const { packageRows, gapRows } = readDotnetPackageRows({
			"Api.csproj": toProjectText(`<PackageReference Include="Dapper" Version="2.1.35" />\n${NPGSQL_ITEM}`),
			"packages.lock.json": lockText,
		})
		expect(packageRows).toEqual([".: Dapper 2.1.35 at Api.csproj:3"])
		expect(gapRows).toEqual([
			`Api.csproj Npgsql: Line 4: ${VERSION_RANGE_REASON}`,
			"packages.lock.json: Couldn’t parse packages.lock.json.",
		])
	},
)

test("a lock is read whole or not at all", () => {
	// each of the 50 packages needs one more
	const lockedPackages = Array.from({ length: 50 }, (_, packageIndex) => [
		`Package${packageIndex}`,
		{ requested: "[1.0.0, )", resolved: "1.0.0", dependencies: { [`Package${packageIndex + 1}`]: "1.0.0" } },
	])
	const lockText = toNugetLockText({ "net10.0": Object.fromEntries(lockedPackages) })
	const packageCoverageGaps: PackageCoverageGap[] = []
	const listPackageCounts = (remainingSteps: number): number[] | undefined =>
		readNugetLock({
			lockPath: "packages.lock.json",
			lockText,
			workBudget: { remainingSteps },
			packageCoverageGaps,
		})?.map(({ packagesByName }) => packagesByName.size)

	// the caller says that the work ended, so the lock itself is no gap
	expect(listPackageCounts(2_000)).toEqual([50])
	expect([listPackageCounts(1_000), listPackageCounts(10)]).toEqual([undefined, undefined])
	expect(packageCoverageGaps).toEqual([])
})
