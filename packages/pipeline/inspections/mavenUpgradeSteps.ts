// write the steps of a Fix Prompt for a Maven or Gradle build. the steps name the declaration to change, the commands
// to run and the facts that nobody has confirmed
import { posix } from "node:path"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toCodeLabel, toFolderLabel } from "./fixPromptLabels"
import type { PackageDependency } from "./packageDependencies"

/**
 * Returns the steps that move a package to the version or the artifact of a change.
 */
export function toMavenUpgradeSteps(packageChange: InspectionPackageChange, dependency: PackageDependency): string {
	return [
		toDeclarationStep(packageChange, dependency),
		toCheckStep(dependency),
		toDeclaredVersionNote(dependency),
		toJavaReleaseNote(packageChange, dependency),
	]
		.filter((upgradeStep) => !!upgradeStep)
		.join(" ")
}

// name the declaration that decides the version, and both ways to change a version that a parent or a BOM decides
function toDeclarationStep(
	{ targetPackageVersion }: InspectionPackageChange,
	{ declarationPath, declarationLine, versionManager }: PackageDependency,
): string {
	const lineLabel = toCodeLabel(`${declarationPath}:${declarationLine}`)
	if (!versionManager) {
		return targetPackageVersion
			? `Set ${targetPackageVersion} in the declaration at ${lineLabel}, which decides the version.`
			: `The declaration at ${lineLabel} decides the version.`
	}

	// say which parent or BOM decides the version
	const { managerKind, packageName, packageVersion, versionPropertyName } = versionManager
	const managerName = managerKind === "bom" ? "BOM" : "parent"
	const managerStep = `The ${managerName} ${packageName} ${packageVersion} at ${lineLabel} decides the version.`
	if (!targetPackageVersion) {
		return managerStep
	}

	// a build can also set the property that the parent reads, or name the version itself
	const otherStep = versionPropertyName
		? `set the ${toCodeLabel(versionPropertyName)} property`
		: `declare ${targetPackageVersion} on the dependency`
	return `${managerStep} Raise the ${managerName} to a version that includes ${targetPackageVersion}, or ${otherStep}.`
}

// a check runs in the root folder of the build. a lock belongs to one project, so its refresh runs in that folder
function toCheckStep(dependency: PackageDependency): string {
	const { workspace, workspaceCheckCommands, buildRootFolder = ".", hasGradleLock } = dependency
	const checkCommands = workspaceCheckCommands.map(toCodeLabel).join(" and ")
	const checkStep = `In ${toFolderLabel(buildRootFolder)}, run ${checkCommands}.`
	if (!hasGradleLock) {
		return checkStep
	}

	// refresh the lock before the check reads it
	const lockCommand = toCodeLabel(toProjectCommand(dependency, "dependencies --write-locks"))
	return `In ${toFolderLabel(workspace)}, run ${lockCommand} to refresh the gradle.lockfile. ${checkStep}`
}

// Gradle can install a higher version than a build asks for
function toDeclaredVersionNote(dependency: PackageDependency): string {
	const { workspace, isDeclaredPackageVersion, packageName, installedPackageVersion } = dependency
	if (!isDeclaredPackageVersion) {
		return ""
	}

	// name the command that prints the version Gradle picks. only a project with the Java plugin has a default configuration
	const [, artifactId = packageName] = packageName.split(":")
	const insightCommand = toCodeLabel(toProjectCommand(dependency, `dependencyInsight --dependency ${artifactId}`))
	const insightStep = `In ${toFolderLabel(workspace)}, ${insightCommand} shows what Gradle resolves. An Android module also needs \`--configuration releaseRuntimeClasspath\`.`
	return `${installedPackageVersion} is the declared version and no gradle.lockfile confirms it. ${insightStep}`
}

// a task that starts in a project's folder runs for that project. the wrapper stays in the root folder of the build
function toProjectCommand(
	{ workspace, buildRootFolder = ".", workspaceCheckCommands }: PackageDependency,
	taskArguments: string,
): string {
	const [commandName = "gradle"] = workspaceCheckCommands[0]?.split(" ") ?? []
	const wrapperFolder = posix.relative(workspace, buildRootFolder)
	const projectCommandName = wrapperFolder ? commandName.replace(/^\.\//, `${wrapperFolder}/`) : commandName
	return `${projectCommandName} ${taskArguments}`
}

// a release can need a newer Java than the build is known to run on
function toJavaReleaseNote(
	packageChange: InspectionPackageChange,
	{ javaRelease, readRequiredJavaRelease }: PackageDependency,
): string {
	const releaseVersion = packageChange.replacementPackageVersion ?? packageChange.targetPackageVersion
	if (!releaseVersion) {
		return ""
	}

	// say that the release's own requirement is unknown
	const requiredJavaRelease = readRequiredJavaRelease?.(packageChange)
	if (requiredJavaRelease === undefined) {
		const buildNote = javaRelease ? `Confirm that it runs on Java ${javaRelease}.` : "This build sets no Java release."
		return `The Java requirement of ${releaseVersion} is unknown. ${buildNote}`
	}

	// a release that needs a newer Java than the build names is no candidate, so a known pair fits
	return javaRelease
		? ""
		: `${releaseVersion} needs Java ${requiredJavaRelease} or later, and this build sets no Java release.`
}
