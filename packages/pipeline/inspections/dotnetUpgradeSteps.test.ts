// check the steps that a Fix Prompt gives for a .NET project
import { expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toDotnetUpgradeSteps } from "./dotnetUpgradeSteps"
import type { NugetDependencyGroup } from "./nugetDependencyGroups"
import type { PackageDependency } from "./packageDependencies"

const PACKAGE_NAME = "Microsoft.EntityFrameworkCore.SqlServer"
const BASE_PACKAGE_NAME = "Microsoft.EntityFrameworkCore"

// what the release needs for one framework
const releaseGroup: NugetDependencyGroup = {
	targetFramework: "net10.0",
	dependencies: [{ packageName: "microsoft.entityframeworkcore", versionRange: "[10.0.4, )" }],
}

// the package of an API project that a solution above it builds
const packageDependency: PackageDependency = {
	ecosystem: "nuget",
	packageName: PACKAGE_NAME,
	installedPackageVersion: "10.0.1",
	workspace: "backend/src/Api",
	buildRootFolder: "backend",
	packageCallSites: [],
	declarationPath: "backend/src/Api/Api.csproj",
	declarationLine: 12,
	dotnetProject: { targetFrameworks: ["net10.0"], hasNugetLock: false },
	readReleaseEngines: () => ({ dotnet: [releaseGroup] }),
	node: null,
	packageManager: "nuget",
	workspaceCheckCommands: ["dotnet build Clinic.slnx", "dotnet test Clinic.slnx"],
	peers: {},
	hasPublicPackageArchive: false,
}
const lockedProject = { targetFrameworks: ["net10.0"], hasNugetLock: true }

// the same package in another project of the solution
const jobsFields: Partial<PackageDependency> = {
	workspace: "backend/src/Jobs",
	declarationPath: "backend/src/Jobs/Jobs.csproj",
	declarationLine: 9,
}
const CHECK_STEP = "In `backend`, run `dotnet build Clinic.slnx` and `dotnet test Clinic.slnx`."
const CONFLICT_NOTE =
	"If NuGet reports NU1605, NU1107, NU1109 or NU1608, raise the older package that it names too, or keep 10.0.1 if that one has no release that fits."

type StepOptions = {
	dependencyFields?: Partial<PackageDependency>
	packageChangeFields?: Partial<InspectionPackageChange>
	// the other packages of the solution
	otherPackages?: Partial<PackageDependency>[]
}

function toSteps({ dependencyFields, packageChangeFields, otherPackages = [] }: StepOptions = {}): string {
	const packageChange = {
		packageName: PACKAGE_NAME,
		installedPackageVersion: "10.0.1",
		targetPackageVersion: "10.0.4",
		...packageChangeFields,
	} as InspectionPackageChange
	const changedDependency = { ...packageDependency, ...dependencyFields }
	const solutionPackages = [
		...otherPackages.map((dependencyFields) => ({ ...packageDependency, ...dependencyFields })),
		changedDependency,
	]
	const findSolutionPackages = (packageName: string): PackageDependency[] =>
		solutionPackages.filter(
			(solutionPackage) => solutionPackage.packageName.toLowerCase() === packageName.toLowerCase(),
		)
	return toDotnetUpgradeSteps(packageChange, { ...changedDependency, findSolutionPackages })
}

test("an upgrade sets the version at the line that decides it", () => {
	expect(toSteps()).toBe(`Set 10.0.4 at \`backend/src/Api/Api.csproj:12\`. ${CHECK_STEP} ${CONFLICT_NOTE}`)
	const rootFields = { buildRootFolder: ".", declarationPath: "Directory.Packages.props" }
	expect(toSteps({ dependencyFields: rootFields })).toStartWith(
		"Set 10.0.4 at `Directory.Packages.props:12`. In the repository root, run `dotnet build",
	)
})

test("every project of the solution at the same version moves, with the project of the change first", () => {
	expect(toSteps({ otherPackages: [jobsFields] })).toStartWith(
		`Set 10.0.4 at \`backend/src/Api/Api.csproj:12\` and \`backend/src/Jobs/Jobs.csproj:9\`. ${CHECK_STEP}`,
	)

	// one central line sets the version of both
	const centralFields = { declarationPath: "Directory.Packages.props", declarationLine: 4 }
	expect(
		toSteps({ dependencyFields: centralFields, otherPackages: [{ ...jobsFields, ...centralFields }] }),
	).toStartWith("Set 10.0.4 at `Directory.Packages.props:4`. In")

	// a project with another version has a change of its own
	expect(toSteps({ otherPackages: [{ ...jobsFields, installedPackageVersion: "9.0.4" }] })).toStartWith(
		`Set 10.0.4 at \`backend/src/Api/Api.csproj:12\`. ${CHECK_STEP}`,
	)
})

test("a long list ends after five lines", () => {
	const otherPackages = Array.from({ length: 8 }, (_, packageIndex) => ({
		...jobsFields,
		declarationLine: packageIndex + 20,
	}))
	expect(toSteps({ otherPackages })).toStartWith(
		`Set 10.0.4 at \`backend/src/Api/Api.csproj:12\`, ${[20, 21, 22, 23].map((declarationLine) => `\`backend/src/Jobs/Jobs.csproj:${declarationLine}\``).join(", ")} and 4 more. ${CHECK_STEP}`,
	)
})

test("long paths leave room for the steps after them", () => {
	const longFolder = `backend/src/${"Clinic.Scheduling.".repeat(8)}`
	const projectNames = ["Api", "Jobs", "Mail", "Pages", "Search"]
	const projectPackages = projectNames.flatMap((projectName) => {
		const projectFields = { workspace: projectName, declarationPath: `${longFolder}${projectName}.csproj` }
		return [projectFields, { ...projectFields, packageName: BASE_PACKAGE_NAME, declarationLine: 11 }]
	})

	// each list ends early, and the last step is whole
	const upgradeSteps = toSteps({ otherPackages: projectPackages })
	expect(upgradeSteps).toContain("Api.csproj:12` and 4 more. The release needs")
	expect(upgradeSteps).toEndWith(`Api.csproj:11\` and 4 more. ${CHECK_STEP} ${CONFLICT_NOTE}`)
	expect(upgradeSteps.length).toBeLessThan(900)
})

test.each<[role: string, baseFields: Partial<PackageDependency>, neededStep: string]>([
	[
		"an older version",
		{},
		`The release needs later packages, so raise \`${BASE_PACKAGE_NAME}\` to 10.0.4 at \`backend/src/Api/Api.csproj:11\`. `,
	],
	["a version that is late enough", { installedPackageVersion: "10.0.4" }, ""],
	["a line that moves with the release", { declarationLine: 12 }, ""],
	["a package of a project without the change", { workspace: "backend/src/Web" }, ""],
	["a framework that is unknown", { dotnetProject: { targetFrameworks: [], hasNugetLock: false } }, ""],
])("the steps name what the release needs for %s", (_, baseFields, neededStep) => {
	const basePackage = { packageName: BASE_PACKAGE_NAME, declarationLine: 11, ...baseFields }
	expect(toSteps({ otherPackages: [basePackage] })).toBe(
		`Set 10.0.4 at \`backend/src/Api/Api.csproj:12\`. ${neededStep}${CHECK_STEP} ${CONFLICT_NOTE}`,
	)
})

test("a package that moves along names two of its lines", () => {
	const projectFields = ["Jobs", "Mail"].map((projectName) => ({
		...jobsFields,
		workspace: `backend/src/${projectName}`,
	}))
	const basePackages = [{}, ...projectFields].map((dependencyFields, packageIndex) => ({
		...dependencyFields,
		packageName: BASE_PACKAGE_NAME,
		declarationPath: "backend/shared.props",
		declarationLine: packageIndex + 3,
	}))
	expect(toSteps({ otherPackages: [...projectFields, ...basePackages] })).toContain(
		`so raise \`${BASE_PACKAGE_NAME}\` to 10.0.4 at \`backend/shared.props:3\`, \`backend/shared.props:4\` and 1 more. In`,
	)
})

test("a solution is asked only for the changed package and the packages that the release needs", () => {
	const askedPackageNames: string[] = []
	const findSolutionPackages = (packageName: string): PackageDependency[] => {
		askedPackageNames.push(packageName)
		return []
	}

	// write the steps of a release that needs one more package
	const packageChange = { packageName: PACKAGE_NAME, targetPackageVersion: "10.0.4" } as InspectionPackageChange
	toDotnetUpgradeSteps(packageChange, { ...packageDependency, findSolutionPackages })
	expect(new Set(askedPackageNames)).toEqual(new Set([PACKAGE_NAME, "microsoft.entityframeworkcore"]))
})

test("two frameworks of a project move a package to the later version that they need", () => {
	const olderGroup: NugetDependencyGroup = {
		targetFramework: "net8.0",
		dependencies: [{ packageName: BASE_PACKAGE_NAME, versionRange: "[8.0.20, )" }],
	}
	const dependencyFields: Partial<PackageDependency> = {
		installedPackageVersion: "8.0.1",
		dotnetProject: { targetFrameworks: ["net8.0", "net10.0"], hasNugetLock: false },
		readReleaseEngines: () => ({ dotnet: [olderGroup, releaseGroup] }),
	}
	const basePackage = { ...dependencyFields, packageName: BASE_PACKAGE_NAME, declarationLine: 11 }
	expect(toSteps({ dependencyFields, otherPackages: [basePackage] })).toContain(
		`so raise \`${BASE_PACKAGE_NAME}\` to 10.0.4 at \`backend/src/Api/Api.csproj:11\`. In`,
	)
})

test("a restore comes first if a build alone would hide a problem", () => {
	const lockStep =
		"In `backend`, run `dotnet restore Clinic.slnx --force-evaluate`, `dotnet build Clinic.slnx` and `dotnet test Clinic.slnx`. Commit each changed packages.lock.json."
	expect(toSteps({ dependencyFields: { dotnetProject: lockedProject } })).toContain(lockStep)
	expect(toSteps({ otherPackages: [{ ...jobsFields, dotnetProject: lockedProject }] })).toContain(lockStep)

	// pinned versions hide a conflict, so a restore without them comes first
	const pinnedProject = { targetFrameworks: ["net10.0"], hasNugetLock: false, areVersionsPinned: true }
	expect(toSteps({ dependencyFields: { dotnetProject: pinnedProject } })).toContain(
		"In `backend`, run `dotnet restore Clinic.slnx -p:CentralPackageTransitivePinningEnabled=false`, `dotnet build Clinic.slnx` and `dotnet test Clinic.slnx`. The first one shows conflicts that pinned versions hide. If",
	)
	expect(toSteps({ dependencyFields: { dotnetProject: { ...pinnedProject, hasNugetLock: true } } })).toContain(
		"run `dotnet restore Clinic.slnx --force-evaluate -p:CentralPackageTransitivePinningEnabled=false`, `dotnet restore Clinic.slnx --force-evaluate`, `dotnet build",
	)

	// a project in no solution is built by its own file
	const ownCommands = { dotnetProject: lockedProject, workspaceCheckCommands: ["dotnet build Api.csproj"] }
	expect(toSteps({ dependencyFields: ownCommands })).toContain(
		"run `dotnet restore Api.csproj --force-evaluate` and `dotnet build Api.csproj`. Commit",
	)
})

test("a replacement changes each reference and each use", () => {
	const packageChangeFields = {
		packageName: "Microsoft.Azure.ServiceBus",
		targetPackageVersion: undefined,
		replacementPackageName: "Azure.Messaging.ServiceBus",
		replacementPackageVersion: "7.20.1",
	}
	const upgradeSteps = toSteps({ packageChangeFields })
	expect(upgradeSteps).toStartWith(
		"Replace each reference to Microsoft.Azure.ServiceBus with `Azure.Messaging.ServiceBus` 7.20.1 and change each use. The version of Microsoft.Azure.ServiceBus is set at `backend/src/Api/Api.csproj:12`. In",
	)
	expect(upgradeSteps).toEndWith("or keep Microsoft.Azure.ServiceBus if that one has no release that fits.")
})

test("a deprecation with no replacement names the line and the checks", () => {
	expect(toSteps({ packageChangeFields: { targetPackageVersion: undefined } })).toBe(
		`The version is set at \`backend/src/Api/Api.csproj:12\`. ${CHECK_STEP}`,
	)
})

test("a framework that is unknown gets a note", () => {
	const unknownProject = { targetFrameworks: [], hasNugetLock: false }
	expect(toSteps({ dependencyFields: { dotnetProject: unknownProject } })).toEndWith(
		" This project’s target framework is unknown. Confirm that 10.0.4 supports it.",
	)

	// an older release lists its packages for no framework
	const readReleaseEngines = (): { dotnet: NugetDependencyGroup[] } => ({ dotnet: [{ dependencies: [] }] })
	expect(toSteps({ dependencyFields: { readReleaseEngines } })).toEndWith(
		" 10.0.4 names no target framework. Confirm that it runs on net10.0.",
	)
	expect(toSteps({ dependencyFields: { readReleaseEngines: undefined } })).toEndWith("Confirm that it runs on net10.0.")
})

test("an older project changes its packages in Visual Studio", () => {
	const configFields = { declarationPath: "backend/src/Api/packages.config" }
	const consoleStep = (...consoleCommands: string[]): string =>
		`The version is set at \`backend/src/Api/packages.config:12\`. The \`dotnet\` command does not change a packages.config, so run ${consoleCommands.map((consoleCommand) => `\`${consoleCommand}\``).join(" and ")} in the Package Manager Console of Visual Studio. Then build and test the solution there.`
	expect(toSteps({ dependencyFields: configFields })).toBe(
		consoleStep(`Update-Package ${PACKAGE_NAME} -Version 10.0.4`),
	)
	const packageChangeFields = { replacementPackageName: "Npgsql", replacementPackageVersion: "10.0.2" }
	expect(toSteps({ dependencyFields: configFields, packageChangeFields })).toBe(
		consoleStep("Install-Package Npgsql -Version 10.0.2", `Uninstall-Package ${PACKAGE_NAME}`),
	)
	expect(toSteps({ dependencyFields: configFields, packageChangeFields: { targetPackageVersion: undefined } })).toBe(
		"The version is set at `backend/src/Api/packages.config:12`.",
	)
})
