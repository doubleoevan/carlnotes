// write the steps of a Fix Prompt for a Composer project. the steps name the requirement, the commands to run and what
// is not known about PHP
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { satisfiesComposerConstraint, toCaretConstraint, toExactComposerVersion } from "./composerVersions"
import { toCodeLabel, toFolderLabel } from "./fixPromptLabels"
import type { PackageDependency } from "./packageDependencies"

/**
 * Returns the steps that move a package to the version or the replacement of a change.
 */
export function toComposerUpgradeSteps(
	packageChange: InspectionPackageChange,
	packageDependency: PackageDependency,
): string {
	const { requirementStep, composerCommands } = toUpgradeCommands(packageChange, packageDependency)
	const checkCommands = packageDependency.workspaceCheckCommands.map(toCodeLabel).join(" and ")
	const commandLabels = [...composerCommands.map(toCodeLabel), checkCommands].join(", ")
	return [
		requirementStep,
		`In ${toFolderLabel(toInstallFolder(packageDependency))}, run ${commandLabels}.`,
		composerCommands.length ? toBlockedReleaseNote(packageChange) : "",
		toPhpVersionNote(packageChange, packageDependency),
	]
		.filter((upgradeStep) => !!upgradeStep)
		.join(" ")
}

// an installed package can rule a release out. Composer then reports a conflict, or it keeps the old version and
// reports no error. a release is only suggested for a package that the code uses, and only a lock tells which code
// uses it, so `--locked` always finds a lock
function toBlockedReleaseNote(packageChange: InspectionPackageChange): string {
	const { packageName, targetPackageVersion, replacementPackageName } = packageChange
	const allDependenciesOption = "with `--with-all-dependencies` instead of `--with-dependencies`"

	// leave out `composer why-not` for a replacement, because it fails for a package that is not installed yet
	if (replacementPackageName) {
		return `If Composer reports a conflict, upgrade the packages that cause it too, ${allDependenciesOption}.`
	}
	const whyNotCommand = toCodeLabel(`composer why-not ${packageName} ${targetPackageVersion} --locked`)
	return `If Composer reports a conflict or keeps the old version, ${whyNotCommand} names the packages that hold it back. Upgrade them too, ${allDependenciesOption}.`
}

type UpgradeCommands = {
	requirementStep?: string
	composerCommands: string[]
}

// name the commands that move a package, or none for a deprecation that names no version and no replacement
function toUpgradeCommands(
	packageChange: InspectionPackageChange,
	packageDependency: PackageDependency,
): UpgradeCommands {
	const { packageName, targetPackageVersion, replacementPackageName, replacementPackageVersion } = packageChange
	const { workspace: packageWorkspace, declarationPath, declarationLine, composerRequirement } = packageDependency
	const { versionConstraint = "", isForDevelopment = false } = composerRequirement ?? {}
	const lineLabel = toCodeLabel(`${declarationPath}:${declarationLine}`)
	const developmentOption = isForDevelopment ? " --dev" : ""

	// change the requirement of a module by hand if it shares the lock of a project above it, because `composer require`
	// writes to the composer.json of its own folder
	const isProjectModule = toInstallFolder(packageDependency) !== packageWorkspace
	if (replacementPackageName && replacementPackageVersion) {
		const replacementConstraint = toCaretConstraint(replacementPackageVersion)
		return isProjectModule
			? {
					requirementStep: `Replace the requirement at ${lineLabel} with ${toCodeLabel(replacementPackageName)} at ${toCodeLabel(replacementConstraint)} and change each use.`,
					composerCommands: [`composer update ${replacementPackageName} --with-dependencies`],
				}
			: {
					// a replacement such as fakerphp/faker conflicts with the old package, so one update takes the old one out
					// and puts the new one in
					requirementStep: `Change each use of ${packageName}.`,
					composerCommands: [
						`composer remove ${packageName} --no-update${developmentOption}`,
						`composer require "${replacementPackageName}:${replacementConstraint}" --with-dependencies${developmentOption}`,
					],
				}
	}
	if (!targetPackageVersion) {
		return { composerCommands: [] }
	}

	// move the lock alone if the requirement allows the release
	const updateCommands = [`composer update ${packageName} --with-dependencies`]
	if (satisfiesComposerConstraint(targetPackageVersion, versionConstraint)) {
		return {
			requirementStep: `The requirement at ${lineLabel} allows ${targetPackageVersion}.`,
			composerCommands: updateCommands,
		}
	}

	// keep a requirement of one exact version exact, because nothing else pins a project with no lock
	const targetConstraint = toExactComposerVersion(versionConstraint)
		? targetPackageVersion
		: toCaretConstraint(targetPackageVersion)
	return isProjectModule
		? {
				requirementStep: `Set the requirement at ${lineLabel} to ${toCodeLabel(targetConstraint)}.`,
				composerCommands: updateCommands,
			}
		: {
				requirementStep: `The requirement at ${lineLabel} does not allow ${targetPackageVersion}.`,
				composerCommands: [
					`composer require "${packageName}:${targetConstraint}" --with-dependencies${developmentOption}`,
				],
			}
}

// the folder whose composer.lock installs the package
function toInstallFolder(packageDependency: PackageDependency): string {
	return packageDependency.buildRootFolder ?? packageDependency.workspace
}

// a release can need a newer PHP than the project is known to run on
function toPhpVersionNote(
	packageChange: InspectionPackageChange,
	{ phpVersion, readReleaseEngines }: PackageDependency,
): string {
	const releaseVersion = packageChange.replacementPackageVersion ?? packageChange.targetPackageVersion
	if (!releaseVersion) {
		return ""
	}

	// say that the release's own requirement is unknown
	const requiredPhpVersions = readReleaseEngines?.(packageChange)?.php
	if (!requiredPhpVersions) {
		const projectPhpNote = phpVersion ? `Confirm that it runs on PHP ${phpVersion}.` : "This project names none either."
		return `${releaseVersion} names no PHP version. ${projectPhpNote}`
	}

	// expect a known pair to fit, because a release that does not allow the project's PHP version is no candidate
	return phpVersion
		? ""
		: `${releaseVersion} needs PHP ${toCodeLabel(requiredPhpVersions)}, and this project names no PHP version.`
}
