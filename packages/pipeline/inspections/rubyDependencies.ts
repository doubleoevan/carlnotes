// read the gems that each Gemfile and gemspec declares at the versions that the project's lock installs
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { GemSource, SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { isListedGem } from "./gemDependencies"
import { isGemName, type LockedGem } from "./gemfileLock"
import { toWorkspacePackageKey } from "./packageCallSites"
import type { PackageDependency } from "./packageDependencies"
import { createRubyVersionFinder } from "./projectRubyVersion"
import { isGemManifest } from "./rubyFilePaths"
import { satisfiesGemRequirements, toExactGemVersion } from "./rubyGemVersions"
import {
	type GemDeclaration,
	isForDevelopment,
	type RubyProject,
	type RubyProjectGroup,
	readRubyProjects,
	toGemspecName,
} from "./rubyProjects"

type ReadRubyDependenciesOptions = {
	snapshotFiles: ReadonlyMap<string, string>
	packageManifests: SourceReaderPackageManifest[]
}

export type RubyDependencies = {
	// each gem that a project declares at a known version, by toWorkspacePackageKey
	dependenciesByPackageKey: Map<string, PackageDependency>
	projectGroups: RubyProjectGroup[]
	packageCoverageGaps: PackageCoverageGap[]
}

// the gems of RSpec, and those whose tests a Rakefile runs
const RSPEC_NAMES = ["rspec-rails", "rspec", "rspec-core"]
const RAKE_TEST_NAMES = ["minitest", "test-unit"]

// checks that every gem of the lock is installed
const CHECK_COMMAND = "bundle check"

// why no release of a gem is looked up
const INVALID_NAME_REASON = "RubyGems.org can’t list a package with this name."
const UNREADABLE_REQUIREMENT_REASON = "Couldn’t read the versions that this requirement allows."

/** Why no use of a gem is known if the list of public gems lacks it. */
export const UNLISTED_GEM_REASON =
	"Couldn’t tell which code uses this package, because Carl doesn’t know the names that it defines."

/** Why the gems of a file are not complete if code chooses some of them. */
export const UNREAD_GEMS_REASON =
	"Couldn’t read every package that this file declares, because code names some of them."

// what the lock says about a gem that comes from another place than RubyGems.org
const OTHER_SOURCE_REASONS: Record<Exclude<GemSource, "rubyGems">, string> = {
	git: "installs this package from a Git repository, so its releases don’t apply.",
	folder: "installs this package from a folder, so its releases don’t apply.",
	otherServer: "installs this package from another server than RubyGems.org.",
	unknown: "names several servers that this package can come from.",
}

/**
 * Reads each project's direct gems. A gem that the project loads from this repository is left out. A gem with no single
 * installed release leaves a gap.
 */
export function readRubyDependencies({
	snapshotFiles,
	packageManifests,
}: ReadRubyDependenciesOptions): RubyDependencies {
	const packageCoverageGaps: PackageCoverageGap[] = []
	const projectGroups = readRubyProjects({ snapshotFiles, packageManifests, packageCoverageGaps })
	const rubyDependencies = { dependenciesByPackageKey: new Map(), projectGroups, packageCoverageGaps }

	// report each manifest that does not parse, because the source reader lists no rows for it
	const manifestPaths = new Set(packageManifests.map(({ path: manifestPath }) => manifestPath))
	for (const [filePath, fileText] of snapshotFiles) {
		if (fileText && isGemManifest(filePath) && !manifestPaths.has(filePath)) {
			packageCoverageGaps.push({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON })
		}
	}

	// read each project against the lock of its group
	const allProjects = projectGroups.flatMap(({ rubyProjects }) => rubyProjects)
	const repositoryGems = new Set(allProjects.flatMap(({ gemspecManifests }) => gemspecManifests.map(toGemspecName)))
	for (const projectGroup of projectGroups) {
		addGroupGems(rubyDependencies, { projectGroup, repositoryGems, snapshotFiles })
	}
	return rubyDependencies
}

type AddGroupGemsOptions = Pick<ReadRubyDependenciesOptions, "snapshotFiles"> & {
	projectGroup: RubyProjectGroup
	// the gems whose gemspecs this repository holds
	repositoryGems: ReadonlySet<string>
}

function addGroupGems(
	{ dependenciesByPackageKey, packageCoverageGaps }: RubyDependencies,
	{ projectGroup, repositoryGems, snapshotFiles }: AddGroupGemsOptions,
): void {
	const { installFolder, gemfileLock, rubyProjects } = projectGroup
	const workspaceCheckCommands = listCheckCommands(projectGroup, snapshotFiles)
	const findRubyVersion = createRubyVersionFinder(projectGroup, snapshotFiles)
	for (const rubyProject of rubyProjects) {
		addUnreadGemsGaps(rubyProject, packageCoverageGaps)
		const rubyVersion = findRubyVersion(rubyProject)
		for (const [gemName, ownDeclarations] of rubyProject.declarationsByGem) {
			// leave out the repository's own code
			const isFromFolder = ({ source: gemSource }: GemDeclaration): boolean => gemSource === "folder"
			const lockedSource = gemfileLock?.gemsByName.get(gemName)?.gemSource
			if (repositoryGems.has(gemName) && (lockedSource === "folder" || ownDeclarations.every(isFromFolder))) {
				continue
			}

			// leave a gap for a gem that is never looked up
			const installedGemOrReason = findInstalledGem({ gemName, ownDeclarations, rubyProject, projectGroup })
			if (typeof installedGemOrReason === "string") {
				const filePath = ownDeclarations[0]?.filePath
				packageCoverageGaps.push({ packageName: gemName, filePath, packageCoverageReason: installedGemOrReason })
				continue
			}

			// test code is not read, so a gem for development leaves no gap about its uses
			const { gemDeclaration, gemVersion: installedPackageVersion, lockChecksum } = installedGemOrReason
			if (!isListedGem(gemName) && !ownDeclarations.every(isForDevelopment)) {
				const { filePath } = gemDeclaration
				packageCoverageGaps.push({ packageName: gemName, filePath, packageCoverageReason: UNLISTED_GEM_REASON })
			}

			// describe the gem by the declaration that allows the installed version
			const rubyDependency: PackageDependency = {
				ecosystem: "rubygems",
				packageName: gemName,
				installedPackageVersion,
				workspace: rubyProject.projectFolder,
				packageCallSites: [],
				lockChecksum,
				declarationPath: gemDeclaration.filePath,
				declarationLine: gemDeclaration.line,
				rubyProjectGroup: projectGroup,
				rubyVersion,
				// Bundler has no peers. the repository writes its own lock, so the lock proves no gem public
				buildRootFolder: installFolder,
				workspaceCheckCommands,
				node: null,
				packageManager: "bundler",
				peers: {},
				hasPublicPackageArchive: false,
			}
			dependenciesByPackageKey.set(toWorkspacePackageKey(rubyDependency), rubyDependency)
		}
	}
}

// say that code declares more gems. a file that a Gemfile evaluates can be missing too
function addUnreadGemsGaps(
	{ gemfileManifests, gemspecManifests }: RubyProject,
	packageCoverageGaps: PackageCoverageGap[],
): void {
	const readPaths = new Set(gemfileManifests.map(({ path: manifestPath }) => manifestPath))
	for (const { path: filePath, hasUnreadGems, evaluatedPaths } of [...gemfileManifests, ...gemspecManifests]) {
		if (hasUnreadGems || evaluatedPaths.some((evaluatedPath) => !readPaths.has(evaluatedPath))) {
			packageCoverageGaps.push({ filePath, packageCoverageReason: UNREAD_GEMS_REASON })
		}
	}
}

type InstalledGem = Pick<LockedGem, "gemVersion" | "lockChecksum"> & { gemDeclaration: GemDeclaration }

type FindInstalledGemOptions = {
	gemName: string
	ownDeclarations: GemDeclaration[]
	rubyProject: RubyProject
	projectGroup: RubyProjectGroup
}

// find the release of a gem that the project installs from RubyGems.org, or return why none is known
function findInstalledGem({
	gemName,
	ownDeclarations,
	rubyProject: { gemfileManifests },
	projectGroup: { gemfileLock, lockName },
}: FindInstalledGemOptions): InstalledGem | string {
	if (!isGemName(gemName)) {
		return INVALID_NAME_REASON
	}

	// with no lock, trust only one line with one exact version
	if (!gemfileLock) {
		const [gemDeclaration, secondDeclaration] = ownDeclarations
		const gemVersion = gemDeclaration && toExactGemVersion(gemDeclaration.versionRequirements)
		const isCertainVersion = gemVersion && !secondDeclaration && !gemDeclaration.isConditional

		// a gemspec names no server, and Bundler then asks RubyGems.org
		const isPublic = gemDeclaration?.source === "rubyGems" || !gemfileManifests.length
		return isCertainVersion && isPublic
			? { gemDeclaration, gemVersion }
			: `Couldn’t read a ${lockName} for this project, so the installed version or its source is unknown.`
	}

	// a broken merge can leave a gem in the lock at two versions
	const lockedGem = gemfileLock.gemsByName.get(gemName)
	const noSingleVersionReason = `Couldn’t match this requirement to one version in ${lockName}.`
	if (!lockedGem || lockedGem.hasSecondVersion) {
		return noSingleVersionReason
	}

	// refuse a gem from another source, because its releases can differ from the public ones
	const { gemVersion, gemSource, lockChecksum } = lockedGem
	if (gemSource !== "rubyGems") {
		return `${lockName} ${OTHER_SOURCE_REASONS[gemSource]}`
	}

	// take the line that allows the installed version, because a condition can choose between two lines
	const allowedVersions = ownDeclarations.map(({ versionRequirements }) =>
		satisfiesGemRequirements(gemVersion, versionRequirements),
	)
	const gemDeclaration = ownDeclarations[allowedVersions.indexOf(true)]
	if (!gemDeclaration) {
		return allowedVersions.includes(undefined) ? UNREADABLE_REQUIREMENT_REASON : noSingleVersionReason
	}
	return { gemDeclaration, gemVersion, lockChecksum }
}

// list the commands that check the projects of a lock. Bundler runs nothing with no Gemfile. a Rails application with no
// RSpec runs its tests through Rails
function listCheckCommands(
	{ installFolder, rubyProjects }: RubyProjectGroup,
	snapshotFiles: ReadonlyMap<string, string>,
): string[] {
	if (!rubyProjects[0]?.gemfileManifests.length) {
		return []
	}

	// run RSpec if a project of the lock declares it
	const isDeclaredGem = (gemName: string): boolean =>
		rubyProjects.some(({ declarationsByGem }) => declarationsByGem.has(gemName))
	if (RSPEC_NAMES.some(isDeclaredGem)) {
		return [CHECK_COMMAND, "bundle exec rspec"]
	}

	// run the tests of Rails or those of a Rakefile
	const hasProjectFile = (fileName: string): boolean => snapshotFiles.has(posix.join(installFolder, fileName))
	if (hasProjectFile("config/application.rb")) {
		return [CHECK_COMMAND, "bin/rails test"]
	}
	const hasRakeTests = hasProjectFile("Rakefile") && RAKE_TEST_NAMES.some(isDeclaredGem)
	return hasRakeTests ? [CHECK_COMMAND, "bundle exec rake test"] : [CHECK_COMMAND]
}
