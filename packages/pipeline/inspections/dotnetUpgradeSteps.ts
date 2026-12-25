// write the steps of a Fix Prompt for a .NET project. the steps name each line that sets the version, the packages that
// the release needs at a later version and the commands to run
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toDotnetFramework } from "./dotnetFrameworks"
import { toCodeLabel, toFolderLabel } from "./fixPromptLabels"
import { findNugetDependencyGroup, type NugetDependencyGroup } from "./nugetDependencyGroups"
import { compareNugetVersions, toLowestNugetVersion } from "./nugetVersions"
import type { PackageDependency } from "./packageDependencies"

// how many lines or packages one step names, and how long a list of them gets. a hundred projects of a solution can
// declare one package, and a Fix Prompt has 1,000 characters. a package that has to move with the release lists fewer
// lines, because a search for its name finds the rest
const MAX_LISTED_ITEMS = 5
const MAX_NEEDED_PACKAGE_LINES = 2
const MAX_LINE_LIST_LENGTH = 240
const MAX_PACKAGE_LIST_LENGTH = 400

/**
 * Returns the steps that move a package to the version or the replacement of a change. One solution builds several
 * projects, so the steps cover each of them that has the package at this version.
 */
export function toDotnetUpgradeSteps(
	packageChange: InspectionPackageChange,
	packageDependency: PackageDependency,
): string {
	// start with the project of the change, because a long list ends after a few lines
	const solutionPackages = packageDependency.findSolutionPackages?.(packageDependency.packageName) ?? []
	const upgradedDependencies = [
		packageDependency,
		...solutionPackages.filter(
			({ installedPackageVersion }) => installedPackageVersion === packageDependency.installedPackageVersion,
		),
	]
	const versionLineLabels = new Set(upgradedDependencies.map(toLineLabel))
	if (versionLineLabels.values().some((lineLabel) => PACKAGES_CONFIG_LINE_PATTERN.test(lineLabel))) {
		return toConsoleSteps(packageChange, [...versionLineLabels])
	}

	// name the packages of these projects that would hold the release back
	const dependencyGroups = packageDependency.readReleaseEngines?.(packageChange)?.dotnet ?? []
	return [
		toVersionStep(packageChange, [...versionLineLabels]),
		toNeededPackagesStep({ packageDependency, dependencyGroups, upgradedDependencies, versionLineLabels }),
		toCheckStep(packageDependency, upgradedDependencies),
		toConflictNote(packageChange),
		toFrameworkNote(packageChange, packageDependency),
	]
		.filter((upgradeStep) => !!upgradeStep)
		.join(" ")
}

// the option of a restore that reports each package at an older version than another one needs
const UNPINNED_OPTION = "-p:CentralPackageTransitivePinningEnabled=false"

// an older project lists its packages in packages.config, which the dotnet command neither restores nor changes
const PACKAGES_CONFIG_LINE_PATTERN = /(?:^`|\/)packages\.config:\d+`$/i

function toLineLabel({ declarationPath, declarationLine }: PackageDependency): string {
	return toCodeLabel(`${declarationPath}:${declarationLine}`)
}

type ListLabelOptions = { maxItems?: number; maxLength?: number }

// name the first items of a list and how many more there are. the first item always stands there
function toListLabel(
	itemLabels: string[],
	{ maxItems = MAX_LISTED_ITEMS, maxLength = Number.POSITIVE_INFINITY }: ListLabelOptions = {},
): string {
	let listLength = 0
	const listedLabels = itemLabels.slice(0, maxItems).filter((itemLabel, itemIndex) => {
		listLength += itemLabel.length
		return itemIndex === 0 || listLength <= maxLength
	})

	// count the items that have no room
	const otherItemCount = itemLabels.length - listedLabels.length
	if (otherItemCount > 0) {
		return `${listedLabels.join(", ")} and ${otherItemCount} more`
	}
	const lastLabel = listedLabels.pop()
	return listedLabels.length ? `${listedLabels.join(", ")} and ${lastLabel}` : `${lastLabel}`
}

// the line of a property or of a central file can set the version of several projects. a project that keeps the older
// version gets a downgrade error if another project of its build moves
function toVersionStep(packageChange: InspectionPackageChange, versionLineLabels: string[]): string {
	const { packageName, targetPackageVersion, replacementPackageName, replacementPackageVersion } = packageChange
	const linesLabel = toListLabel(versionLineLabels, { maxLength: MAX_LINE_LIST_LENGTH })
	if (replacementPackageName && replacementPackageVersion) {
		return `Replace each reference to ${packageName} with ${toCodeLabel(replacementPackageName)} ${replacementPackageVersion} and change each use. The version of ${packageName} is set at ${linesLabel}.`
	}
	return targetPackageVersion ? `Set ${targetPackageVersion} at ${linesLabel}.` : `The version is set at ${linesLabel}.`
}

type NeededPackagesStepOptions = {
	packageDependency: PackageDependency
	// what the release needs for each framework
	dependencyGroups: NugetDependencyGroup[]
	upgradedDependencies: PackageDependency[]
	versionLineLabels: ReadonlySet<string>
}

// a project's own version of a package wins over the later one that a release needs. NuGet then reports a downgrade, or
// nothing at all if the versions of a solution are pinned
function toNeededPackagesStep({
	packageDependency: { findSolutionPackages },
	dependencyGroups,
	upgradedDependencies,
	versionLineLabels,
}: NeededPackagesStepOptions): string {
	// look up the packages that the release names, in the projects that move
	const upgradedWorkspaces = new Set(upgradedDependencies.map((upgradedDependency) => upgradedDependency.workspace))
	const releaseDependencies = dependencyGroups.flatMap(({ dependencies }) => dependencies)
	const neededNames = new Set(releaseDependencies.map(({ packageName }) => packageName.toLowerCase()))
	const projectPackages = [...neededNames]
		.flatMap((neededName) => findSolutionPackages?.(neededName) ?? [])
		.filter(({ workspace }) => upgradedWorkspaces.has(workspace))

	// find what the release needs for each framework of a project
	const rangesByFramework = new Map<string, Map<string, string>>()
	const neededPackages = new Map<string, { neededVersion: string; lineLabels: Set<string> }>()
	for (const projectPackage of projectPackages) {
		const { packageName, installedPackageVersion, dotnetProject } = projectPackage
		const lineLabel = toLineLabel(projectPackage)
		for (const frameworkName of dotnetProject?.targetFrameworks ?? []) {
			const rangesByName = rangesByFramework.getOrInsertComputed(frameworkName, () =>
				readNeededRanges(dependencyGroups, frameworkName),
			)
			const neededRange = rangesByName.get(packageName.toLowerCase()) ?? ""
			const neededVersion = toLowestNugetVersion(neededRange) ?? installedPackageVersion

			// a line that already moves with the release needs no step
			if (compareNugetVersions(neededVersion, installedPackageVersion) <= 0 || versionLineLabels.has(lineLabel)) {
				continue
			}

			// one framework can need a later version than another
			const neededPackage = neededPackages.getOrInsertComputed(packageName, () => ({
				neededVersion,
				lineLabels: new Set(),
			}))
			neededPackage.lineLabels.add(lineLabel)
			if (compareNugetVersions(neededVersion, neededPackage.neededVersion) > 0) {
				neededPackage.neededVersion = neededVersion
			}
		}
	}

	// such as `Microsoft.EntityFrameworkCore` to 10.0.4 at `src/Api/Api.csproj:12`
	const lineListOptions = { maxItems: MAX_NEEDED_PACKAGE_LINES, maxLength: MAX_LINE_LIST_LENGTH }
	const packageLabels = [...neededPackages].map(
		([packageName, { neededVersion, lineLabels }]) =>
			`${toCodeLabel(packageName)} to ${neededVersion} at ${toListLabel([...lineLabels], lineListOptions)}`,
	)
	const packagesLabel = toListLabel(packageLabels, { maxLength: MAX_PACKAGE_LIST_LENGTH })
	return packageLabels.length ? `The release needs later packages, so raise ${packagesLabel}.` : ""
}

// read the versions that a release allows of each package that it needs for a framework
function readNeededRanges(dependencyGroups: NugetDependencyGroup[], frameworkName: string): Map<string, string> {
	const projectFramework = toDotnetFramework(frameworkName)
	const dependencyGroup = projectFramework && findNugetDependencyGroup(dependencyGroups, projectFramework)
	return new Map(
		dependencyGroup?.dependencies.map(({ packageName, versionRange }) => [packageName.toLowerCase(), versionRange]),
	)
}

// a check runs in the folder of the solution. a restore comes first for a locked or a pinned project. a locked build
// refuses a new version, and pinned versions hide a package that is too old for the release
function toCheckStep(
	{ buildRootFolder = ".", workspaceCheckCommands }: PackageDependency,
	upgradedDependencies: PackageDependency[],
): string {
	const hasNugetLock = upgradedDependencies.some(({ dotnetProject }) => dotnetProject?.hasNugetLock)
	const areVersionsPinned = upgradedDependencies.some(({ dotnetProject }) => dotnetProject?.areVersionsPinned)
	const [buildCommand = "dotnet build"] = workspaceCheckCommands
	const lockOption = hasNugetLock ? " --force-evaluate" : ""
	const restoreCommand = `${buildCommand.replace("dotnet build", "dotnet restore")}${lockOption}`
	const upgradeCommands = [
		...(areVersionsPinned ? [`${restoreCommand} ${UNPINNED_OPTION}`] : []),
		...(hasNugetLock ? [restoreCommand] : []),
		...workspaceCheckCommands,
	]
	return [
		`In ${toFolderLabel(buildRootFolder)}, run ${toListLabel(upgradeCommands.map(toCodeLabel))}.`,
		areVersionsPinned ? "The first one shows conflicts that pinned versions hide." : "",
		hasNugetLock ? "Commit each changed packages.lock.json." : "",
	]
		.filter((checkSentence) => !!checkSentence)
		.join(" ")
}

// NuGet names the package that is too old for the release. NU1608 is only a warning
function toConflictNote(packageChange: InspectionPackageChange): string {
	const { packageName, installedPackageVersion, targetPackageVersion, replacementPackageVersion } = packageChange
	if (!replacementPackageVersion && !targetPackageVersion) {
		return ""
	}
	const currentPackage = replacementPackageVersion ? packageName : installedPackageVersion
	return `If NuGet reports NU1605, NU1107, NU1109 or NU1608, raise the older package that it names too, or keep ${currentPackage} if that one has no release that fits.`
}

// a release can name no framework, and a project file can hide its own
function toFrameworkNote(
	packageChange: InspectionPackageChange,
	{ dotnetProject, readReleaseEngines }: PackageDependency,
): string {
	const releaseVersion = packageChange.replacementPackageVersion ?? packageChange.targetPackageVersion
	if (!releaseVersion) {
		return ""
	}

	// name what the reader has to confirm
	if (!dotnetProject?.targetFrameworks.length) {
		return `This project’s target framework is unknown. Confirm that ${releaseVersion} supports it.`
	}
	const dependencyGroups = readReleaseEngines?.(packageChange)?.dotnet ?? []
	return dependencyGroups.some(({ targetFramework }) => !!targetFramework)
		? ""
		: `${releaseVersion} names no target framework. Confirm that it runs on ${toListLabel(dotnetProject.targetFrameworks)}.`
}

// Visual Studio changes packages.config together with the references and the binding redirects of the project
function toConsoleSteps(packageChange: InspectionPackageChange, versionLineLabels: string[]): string {
	const { packageName, targetPackageVersion, replacementPackageName, replacementPackageVersion } = packageChange
	const versionStep = `The version is set at ${toListLabel(versionLineLabels, { maxLength: MAX_LINE_LIST_LENGTH })}.`

	// a replacement goes in before the old package goes out
	const consoleCommands =
		replacementPackageName && replacementPackageVersion
			? [
					`Install-Package ${replacementPackageName} -Version ${replacementPackageVersion}`,
					`Uninstall-Package ${packageName}`,
				]
			: targetPackageVersion
				? [`Update-Package ${packageName} -Version ${targetPackageVersion}`]
				: []
	if (!consoleCommands.length) {
		return versionStep
	}

	return `${versionStep} The \`dotnet\` command does not change a packages.config, so run ${consoleCommands.map(toCodeLabel).join(" and ")} in the Package Manager Console of Visual Studio. Then build and test the solution there.`
}
