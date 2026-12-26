// write the steps of a Fix Prompt for a Ruby project. the steps name each line whose requirement has to change, Bundler's
// commands, and the gems that can hold the release back
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toCodeLabel, toFolderLabel, toListLabel } from "./fixPromptLabels"
import { type GemUpgrade, listBlockedGems, listBlockingGems, listGemDeclarations } from "./gemReleaseBlockers"
import type { PackageDependency } from "./packageDependencies"
import { satisfiesGemRequirements, toExactGemVersion, toSeriesRequirement } from "./rubyGemVersions"
import { type GemDeclaration, isForDevelopment, type RubyProjectGroup } from "./rubyProjects"
import { toRuntimeVersionNote } from "./runtimeVersionNote"

// how long a list of lines or gems gets, and how many gems that hold a release back it names. a Fix Prompt has 1,000
// characters
const MAX_LIST_LENGTH = 240
const MAX_LISTED_BLOCKERS = 3

/**
 * Returns the steps that move a gem to the release of a change. One lock can install the gems of several projects, so the
 * steps cover the lines of each of them.
 */
export function toBundlerUpgradeSteps(
	packageChange: InspectionPackageChange,
	packageDependency: PackageDependency,
): string {
	const { rubyProjectGroup, rubyVersion, readReleaseEngines } = packageDependency
	if (!rubyProjectGroup) {
		return ""
	}

	// collect the lines that declare the gem and what the release needs
	const { packageName: gemName, targetPackageVersion: releaseVersion = "" } = packageChange
	const gemDeclarations = listGemDeclarations(rubyProjectGroup, gemName)
	const { neededGems = [], versionRequirements = [] } = readReleaseEngines?.(packageChange)?.ruby ?? {}
	const gemUpgrade = { gemName, releaseVersion, neededGems }

	// put what has to be done before what is good to know
	const upgradeSteps = [
		toRequirementStep(gemDeclarations, releaseVersion),
		toBlockedGemsStep(rubyProjectGroup, gemUpgrade),
		toCommandStep(packageDependency, rubyProjectGroup),
		toBlockingGemsNote(rubyProjectGroup, gemUpgrade),
		gemDeclarations.every(isForDevelopment) ? "Only development and tests use this gem." : "",
		toRuntimeVersionNote({
			runtimeName: "Ruby",
			releaseVersion,
			releaseRequirement: versionRequirements.join(", "),
			projectVersion: rubyVersion,
		}),
	]
	return upgradeSteps.filter((upgradeStep) => !!upgradeStep).join(" ")
}

function toLinesLabel(gemDeclarations: GemDeclaration[]): string {
	const lineLabels = gemDeclarations.map(({ filePath, line }) => toCodeLabel(`${filePath}:${line}`))
	return toListLabel(lineLabels, { maxLength: MAX_LIST_LENGTH })
}

// Bundler installs no release that a line does not allow, so each such line changes first
function toRequirementStep(gemDeclarations: GemDeclaration[], releaseVersion: string): string {
	const blockingDeclarations = gemDeclarations.filter(
		({ versionRequirements }) => !satisfiesGemRequirements(releaseVersion, versionRequirements),
	)
	if (!blockingDeclarations.length) {
		return `The requirement at ${toLinesLabel(gemDeclarations)} allows ${releaseVersion}.`
	}

	// keep a requirement of one exact version exact, because nothing else pins a project with no lock
	const declarationsByRequirement = Map.groupBy(blockingDeclarations, ({ versionRequirements }) =>
		toExactGemVersion(versionRequirements) ? releaseVersion : toSeriesRequirement(releaseVersion),
	)
	const requirementSteps = [...declarationsByRequirement].map(
		([newRequirement, changedDeclarations]) =>
			`Set the requirement at ${toLinesLabel(changedDeclarations)} to ${toCodeLabel(newRequirement)}.`,
	)
	return requirementSteps.join(" ")
}

// the release can need a version of another gem that a line of the project rules out
function toBlockedGemsStep(projectGroup: RubyProjectGroup, gemUpgrade: GemUpgrade): string {
	const gemLabels = listBlockedGems(projectGroup, gemUpgrade).map(
		({ gemName, versionRequirements, blockingDeclarations }) =>
			`${toCodeLabel(gemName)} to ${toCodeLabel(versionRequirements.join(", "))} at ${toLinesLabel(blockingDeclarations)}`,
	)
	return gemLabels.length
		? `The release needs other gems too, so set ${toListLabel(gemLabels, { maxLength: MAX_LIST_LENGTH })}.`
		: ""
}

// a project with no Gemfile has no check commands, because Bundler does not run there. a project with no lock gets one
// from an install
function toCommandStep(
	{ packageName: gemName, workspaceCheckCommands }: PackageDependency,
	{ installFolder, gemfileLock }: RubyProjectGroup,
): string {
	const folderLabel = toFolderLabel(installFolder)
	if (!workspaceCheckCommands.length) {
		return `In ${folderLabel}, install the gems and run the tests. It has no Gemfile, so Bundler can’t do either.`
	}

	// move the lock to the release and check the project
	const updateCommand = gemfileLock ? `bundle update ${gemName} --conservative` : "bundle install"
	const commandsLabel = toListLabel([updateCommand, ...workspaceCheckCommands].map(toCodeLabel))
	return `In ${folderLabel}, run ${commandsLabel}.`
}

// Bundler reports no error if another gem holds the release back
function toBlockingGemsNote(projectGroup: RubyProjectGroup, gemUpgrade: GemUpgrade): string {
	const { gemfileLock, lockName } = projectGroup
	const { gemName, releaseVersion } = gemUpgrade
	if (!gemfileLock) {
		return ""
	}

	// say what the lock has to show, and what else to look for in it
	const lockNote = `Check that ${lockName} shows ${gemName} ${releaseVersion}, because Bundler also succeeds with an older version. Read its other changes too, because a gem can go down to an older release.`
	const gemLabels = listBlockingGems(projectGroup, gemUpgrade).map(
		({ blockingGemName, neededGemName, blockingRequirement }) => {
			const needLabel = `${toCodeLabel(blockingGemName)} needs ${toCodeLabel(`${neededGemName} ${blockingRequirement}`)}`
			return neededGemName === gemName ? needLabel : `${needLabel}, which ${releaseVersion} rules out`
		},
	)
	const gemsLabel = toListLabel(gemLabels, { maxItems: MAX_LISTED_BLOCKERS, maxLength: MAX_LIST_LENGTH })
	return gemLabels.length
		? `${lockNote} ${gemsLabel}. Bundler moves such a gem along if a newer release of it allows ${releaseVersion}. If the lock still shows the old version, upgrade or remove that gem first.`
		: lockNote
}
