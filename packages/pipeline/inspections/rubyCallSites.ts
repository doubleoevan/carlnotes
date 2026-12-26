// bind each use of a gem in Ruby code to the declared gem that the file's project has it from
import { posix } from "node:path"
import type { SourceReaderPackageCallSite } from "@carlnotes/contracts/sourceReader"
import { appendItems } from "./appendItems"
import { findNearestFile } from "./folderChain"
import type { PackageUsage } from "./packageCallSites"
import { UNREAD_FILE_REASON } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import type { RubyDependencies } from "./rubyDependencies"
import { isGemManifest, isRubyPath, isRubyTemplate } from "./rubyFilePaths"
import { createGemOriginFinder, type GemOriginFinder } from "./rubyGemOrigins"
import { type RubyProjectGroup, toGemspecName } from "./rubyProjects"
import { setNewestEntry } from "./setNewestEntry"

type BindRubyCallSitesOptions = {
	snapshotFiles: ReadonlyMap<string, string>
	packageUsage: PackageUsage
	// bindRubyCallSites fills the call sites of each dependency and adds a gap for each file that can't be read
	rubyDependencies: RubyDependencies
}

// the gems that the code of one project can use
type ProjectGems = {
	projectGroup: RubyProjectGroup
	// the gems that the project declares, and those of every project with the same lock
	projectDependencies: Map<string, PackageDependency>
	groupDependencies: Map<string, PackageDependency>
	// a project uses one gem on many lines, so the origin of each use is found once
	dependenciesByUse: Map<string, PackageDependency | undefined>
}

// the most lookups of gem origins that stay in memory. one takes up to 120 KB, and the files of most projects follow each
// other
const MAX_OPEN_ORIGIN_FINDERS = 200

// a name of letters, digits and the signs of a path. Ruby also allows wide spaces in a name, and a report would repeat
// the words between them
const PLAIN_API_NAME_PATTERN = /^[\p{L}\p{N}_:.#/?!-]+$/u

// a member that is an operator, such as [], or the sign of a method that writes a value. the code has a space before the
// sign, and a release note leaves it out
const OPERATOR_ENDING_PATTERN = /[.#][^\p{L}\p{N}_]+$|=$/u

/**
 * Attaches each use to the gem that the file's project declares, or to the declared gem that brings the used one in. A
 * use that two declared gems can have attaches to neither.
 */
export function bindRubyCallSites({ snapshotFiles, packageUsage, rubyDependencies }: BindRubyCallSitesOptions): void {
	const gemsByProjectFolder = readProjectGems(rubyDependencies)
	const openOriginFinders = new Map<string, GemOriginFinder>()

	const findFileGems = (filePath: string): ProjectGems | undefined => {
		// a file has the gems of the nearest folder that declares some
		const gemManifestPath = snapshotFiles.has(filePath)
			? findNearestFile(filePath, snapshotFiles, isGemManifest)
			: undefined
		return gemManifestPath === undefined ? undefined : gemsByProjectFolder.get(posix.dirname(gemManifestPath))
	}

	// a large app has millions of uses. the uses of one file follow each other, so find the gems of each file once
	let currentFilePath: string | undefined
	let currentFileGems: ProjectGems | undefined
	for (const packageCallSite of packageUsage.packageCallSites) {
		if (packageCallSite.filePath !== currentFilePath) {
			currentFilePath = packageCallSite.filePath
			currentFileGems = findFileGems(currentFilePath)
		}

		// other languages in the same file have their own packages
		if (currentFileGems && packageCallSite.ecosystem === "rubygems") {
			attachCallSite(packageCallSite, currentFileGems, openOriginFinders)
		}
	}

	// a manifest that can't be read has a gap of its own
	const unreadFiles = packageUsage.unreadPaths.filter(
		(unreadPath) => (isRubyPath(unreadPath) || isRubyTemplate(unreadPath)) && !isGemManifest(unreadPath),
	)
	appendItems(
		rubyDependencies.packageCoverageGaps,
		unreadFiles.map((filePath) => ({ filePath, packageCoverageReason: UNREAD_FILE_REASON })),
	)
}

// read what the code of each project folder can use. an app and its engines share their gems
function readProjectGems({ projectGroups, dependenciesByPackageKey }: RubyDependencies): Map<string, ProjectGems> {
	const dependenciesByFolder = Map.groupBy(dependenciesByPackageKey.values(), ({ workspace }) => workspace)
	const toDependenciesByGem = (packageDependencies: PackageDependency[]): Map<string, PackageDependency> =>
		new Map(packageDependencies.map((packageDependency) => [packageDependency.packageName, packageDependency]))

	const gemsByProjectFolder = new Map<string, ProjectGems>()
	for (const projectGroup of projectGroups) {
		// a later entry replaces an earlier one, so list the project of the lock last
		const { rubyProjects } = projectGroup
		const groupDependencies = toDependenciesByGem(
			rubyProjects.toReversed().flatMap(({ projectFolder }) => dependenciesByFolder.get(projectFolder) ?? []),
		)

		// let each project look at its own dependencies first
		for (const { projectFolder } of rubyProjects) {
			const projectDependencies = toDependenciesByGem(dependenciesByFolder.get(projectFolder) ?? [])
			const projectGems = {
				projectGroup,
				projectDependencies,
				groupDependencies,
				dependenciesByUse: new Map(),
			}
			gemsByProjectFolder.set(projectFolder, projectGems)
		}
	}
	return gemsByProjectFolder
}

function attachCallSite(
	{ packageName: joinedGemNames, filePath, line: callLine, api: calledApi }: SourceReaderPackageCallSite,
	projectGems: ProjectGems,
	openOriginFinders: Map<string, GemOriginFinder>,
): void {
	// find the dependency of each used name once. getOrInsertComputed needs a new function for each of millions of uses,
	// which would fill the memory
	if (!projectGems.dependenciesByUse.has(joinedGemNames)) {
		const findGemOrigins = openGemOriginFinder(projectGems.projectGroup, openOriginFinders)
		projectGems.dependenciesByUse.set(joinedGemNames, findUsedDependency(joinedGemNames, projectGems, findGemOrigins))
	}
	const usedDependency = projectGems.dependenciesByUse.get(joinedGemNames)

	// leave out a use that no report can name
	const apiName = usedDependency && calledApi.replace(OPERATOR_ENDING_PATTERN, "")
	if (apiName && PLAIN_API_NAME_PATTERN.test(apiName)) {
		usedDependency.packageCallSites.push({ filePath, symbolName: apiName, line: callLine, api: apiName })
	}
}

// create the lookup of a project at the first use of a gem in its code, and close the oldest one past the limit
function openGemOriginFinder(
	{ installFolder, gemfileLock, rubyProjects }: RubyProjectGroup,
	openOriginFinders: Map<string, GemOriginFinder>,
): GemOriginFinder {
	const openOriginFinder = openOriginFinders.get(installFolder)
	if (openOriginFinder) {
		return openOriginFinder
	}

	// a gem of these projects brings in only what its own gemspec declares, and that is in the list already
	const projectGemNames = new Set(rubyProjects.flatMap(({ gemspecManifests }) => gemspecManifests.map(toGemspecName)))
	const declaredGemNames = new Set(rubyProjects.flatMap(({ declarationsByGem }) => [...declarationsByGem.keys()]))
	const findGemOrigins = createGemOriginFinder({
		declaredGemNames: declaredGemNames.difference(projectGemNames),
		gemfileLock,
	})
	setNewestEntry({
		entries: openOriginFinders,
		maxEntries: MAX_OPEN_ORIGIN_FINDERS,
		key: installFolder,
		value: findGemOrigins,
	})
	return findGemOrigins
}

// find the dependency that a use belongs to. joinedGemNames lists the gems that declare the used name, with a space
// between them
function findUsedDependency(
	joinedGemNames: string,
	{ projectDependencies, groupDependencies }: ProjectGems,
	findGemOrigins: GemOriginFinder,
): PackageDependency | undefined {
	// two declared gems can have the use, and then neither has it
	const [gemOrigin, otherOrigin] = findGemOrigins(joinedGemNames.split(" "))
	return gemOrigin && !otherOrigin
		? (projectDependencies.get(gemOrigin) ?? groupDependencies.get(gemOrigin))
		: undefined
}
