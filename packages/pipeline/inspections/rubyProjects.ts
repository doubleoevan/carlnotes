// find the Ruby projects of a repository: the folders that declare gems, and the lock that installs the gems of each one
import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { listFolderChain } from "./folderChain"
import { type GemfileLock, readGemfileLock } from "./gemfileLock"
import { ROW_LIMIT_REASON } from "./packageCoverage"
import { isGemManifest, toGemLockPath } from "./rubyFilePaths"
import { spendSteps, type WorkBudget } from "./workBudget"

/** The rows of a Gemfile, a gems.rb, a gemspec or a file that a Gemfile evaluates. */
export type GemManifest = Extract<SourceReaderPackageManifest, { manifestKind: "bundler" }>

/** A line that declares a gem. */
export type GemDeclaration = GemManifest["requires"][number] & { filePath: string }

/** A folder that declares gems. */
export type RubyProject = {
	projectFolder: string
	// the Gemfile or the gems.rb with the files that it evaluates, and the gemspecs
	gemfileManifests: GemManifest[]
	gemspecManifests: GemManifest[]
	// the lines of each gem, those of the Gemfile first
	declarationsByGem: Map<string, GemDeclaration[]>
}

/** The projects whose gems one Gemfile installs: an app with its engines, or a project alone. */
export type RubyProjectGroup = {
	// the folder that Bundler runs in, and the name of the lock beside its Gemfile
	installFolder: string
	lockName: string
	// the lock, or undefined if there is none or if it does not parse
	gemfileLock?: GemfileLock
	// the project of the install folder first
	rubyProjects: RubyProject[]
}

type ReadRubyProjectsOptions = {
	snapshotFiles: ReadonlyMap<string, string>
	packageManifests: SourceReaderPackageManifest[]
	// readRubyProjects adds a gap for each lock that does not parse
	packageCoverageGaps: PackageCoverageGap[]
}

// Ruby and Bundler run a project and are no gems of it
const RUBY_TOOL_NAMES = ["ruby", "bundler"]

// the groups whose gems no user of the project runs
const DEVELOPMENT_GROUPS = ["development", "test"]

// how many apps that load one gem are compared to find the nearest one
const MAX_COMPARED_APPS = 100

// how many characters the locks of one snapshot can have together, which take a second at most. the lock of a large
// Rails app has 200,000
const MAX_LOCK_CHARACTERS = 10_000_000

// how many rows the projects of one snapshot can have together. a file that several Gemfiles evaluate counts for each
// of them. a public repository with 500 gemspecs has 5,000 rows
const MAX_DECLARED_ROWS = 100_000

/**
 * Reads the projects and groups them by the lock that installs their gems. An engine has no lock of its own, so its
 * gems take the versions of the nearest app that loads the engine. The projects past the limit of rows leave one gap.
 */
export function readRubyProjects(readOptions: ReadRubyProjectsOptions): RubyProjectGroup[] {
	const { packageManifests, packageCoverageGaps } = readOptions
	const listedProjects = listRubyProjects(packageManifests)

	// keep the projects within the limit
	const rowBudget: WorkBudget = { remainingSteps: MAX_DECLARED_ROWS }
	const rubyProjects = listedProjects
		.filter((listedProject) => spendSteps(rowBudget, countRows(listedProject)))
		.map((listedProject) => ({ ...listedProject, declarationsByGem: groupDeclarations(listedProject) }))
	if (rubyProjects.length < listedProjects.length) {
		packageCoverageGaps.push({ packageCoverageReason: ROW_LIMIT_REASON })
	}

	// read the lock of each project
	const lockBudget: WorkBudget = { remainingSteps: MAX_LOCK_CHARACTERS }
	const projectGroups = rubyProjects.map((rubyProject) => toProjectGroup(rubyProject, { ...readOptions, lockBudget }))
	const findAppGroup = createAppGroupFinder(projectGroups)

	// move each project with no lock to the group of its app
	return projectGroups.filter((projectGroup) => {
		const appGroup = projectGroup.gemfileLock ? undefined : findAppGroup(projectGroup)
		appGroup?.rubyProjects.push(...projectGroup.rubyProjects)
		return !appGroup
	})
}

/**
 * Returns the name of the gem that a gemspec describes. Returns the name of the file if code puts the gem's name
 * together.
 */
export function toGemspecName({ path: gemspecPath, gemName }: GemManifest): string {
	return gemName ?? posix.basename(gemspecPath, ".gemspec")
}

/**
 * Checks whether a line declares a gem for the work on the project alone.
 */
export function isForDevelopment({ groups }: GemDeclaration): boolean {
	return groups.length > 0 && groups.every((groupName) => DEVELOPMENT_GROUPS.includes(groupName))
}

// a project before its lines are grouped by gem
type ListedProject = Omit<RubyProject, "declarationsByGem">

function listRubyProjects(packageManifests: SourceReaderPackageManifest[]): ListedProject[] {
	// keep the later entry of a manifest that two reads list
	const gemManifests = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "bundler")
	const manifestsByPath = new Map(gemManifests.map((gemManifest) => [gemManifest.path, gemManifest]))

	// leave out a file that only a Gemfile evaluates, and a Gemfile beside a gems.rb, which Bundler ignores
	const projectManifests = [...manifestsByPath.values()].filter(({ path: manifestPath }) => {
		const gemsFilePath = posix.join(posix.dirname(manifestPath), "gems.rb")
		const isIgnoredGemfile = posix.basename(manifestPath) === "Gemfile" && manifestsByPath.has(gemsFilePath)
		return isGemManifest(manifestPath) && !isIgnoredGemfile
	})

	const manifestsByFolder = Map.groupBy(projectManifests, ({ path: manifestPath }) => posix.dirname(manifestPath))
	return [...manifestsByFolder].map(([projectFolder, folderManifests]) => {
		// add the files that the Gemfile evaluates to its own rows
		const isGemspec = ({ path: manifestPath }: GemManifest): boolean => manifestPath.endsWith(".gemspec")
		const folderGemfiles = folderManifests.filter((gemManifest) => !isGemspec(gemManifest))
		const evaluatedManifests = folderGemfiles.flatMap(({ evaluatedPaths }) =>
			evaluatedPaths.flatMap((evaluatedPath) => manifestsByPath.get(evaluatedPath) ?? []),
		)
		const gemfileManifests = [...new Set([...folderGemfiles, ...evaluatedManifests])]
		return { projectFolder, gemfileManifests, gemspecManifests: folderManifests.filter(isGemspec) }
	})
}

// count a row for each file, each declared gem and each requirement for Ruby
function countRows({ gemfileManifests, gemspecManifests }: ListedProject): number {
	return [...gemfileManifests, ...gemspecManifests].reduce(
		(rowCount, { requires, rubyRequirements }) => rowCount + 1 + requires.length + rubyRequirements.length,
		0,
	)
}

function groupDeclarations({ gemfileManifests, gemspecManifests }: ListedProject): Map<string, GemDeclaration[]> {
	const gemDeclarations = [...gemfileManifests, ...gemspecManifests].flatMap(({ path: filePath, requires }) =>
		requires.map((gemRequire) => ({ ...gemRequire, filePath })),
	)
	return Map.groupBy(
		gemDeclarations.filter(({ gemName }) => !RUBY_TOOL_NAMES.includes(gemName)),
		({ gemName }) => gemName,
	)
}

// read the lock beside a project's Gemfile. a project with a gemspec alone has none
function toProjectGroup(
	rubyProject: RubyProject,
	{ snapshotFiles, packageCoverageGaps, lockBudget }: ReadRubyProjectsOptions & { lockBudget: WorkBudget },
): RubyProjectGroup {
	const { projectFolder: installFolder, gemfileManifests } = rubyProject
	const lockPath = toGemLockPath(gemfileManifests[0]?.path ?? "Gemfile")
	const lockName = posix.basename(lockPath)
	const lockText = gemfileManifests.length ? snapshotFiles.get(lockPath) : undefined

	// report a lock that does not parse and a lock that is past the limit
	const isWithinLimit = spendSteps(lockBudget, lockText?.length ?? 0)
	const gemfileLock = lockText && isWithinLimit ? readGemfileLock(lockText) : undefined
	if (lockText && !gemfileLock) {
		const packageCoverageReason = isWithinLimit ? `Couldn’t parse ${lockName}.` : ROW_LIMIT_REASON
		packageCoverageGaps.push({ filePath: lockPath, packageCoverageReason })
	}
	return { installFolder, lockName, gemfileLock, rubyProjects: [rubyProject] }
}

// find the nearest app whose Gemfile loads the gem of a project from its folder. the lock of the app lists such gems
function createAppGroupFinder(
	projectGroups: RubyProjectGroup[],
): (projectGroup: RubyProjectGroup) => RubyProjectGroup | undefined {
	const appGroupsByGem = new Map<string, { appGroup: RubyProjectGroup; loadedFolders: Set<string> }[]>()
	for (const appGroup of projectGroups) {
		// list the gems that the app loads from folders
		const { installFolder, gemfileLock } = appGroup
		const loadedFolders = new Set(gemfileLock?.gemFolders.map((gemFolder) => posix.join(installFolder, gemFolder)))
		const folderGems = [...(gemfileLock?.gemsByName ?? [])].filter(([, { gemSource }]) => gemSource === "folder")

		// keep the app beside the name of each gem
		for (const [gemName] of folderGems) {
			const appGroups = appGroupsByGem.getOrInsertComputed(gemName, () => [])
			if (appGroups.length < MAX_COMPARED_APPS) {
				appGroups.push({ appGroup, loadedFolders })
			}
		}
	}

	// a lock can name a folder above the gems that it loads
	return ({ installFolder: projectFolder, rubyProjects }) => {
		const gemspecManifests = rubyProjects.flatMap((rubyProject) => rubyProject.gemspecManifests)
		const possibleAppGroups = gemspecManifests.flatMap(
			(gemspecManifest) => appGroupsByGem.get(toGemspecName(gemspecManifest)) ?? [],
		)
		const folderChain = possibleAppGroups.length ? listFolderChain(projectFolder) : []

		// take the app with the fewest folders between
		const appGroups = possibleAppGroups
			.filter(({ loadedFolders }) => folderChain.some((outerFolder) => loadedFolders.has(outerFolder)))
			.map(({ appGroup }) => ({
				appGroup,
				stepCount: posix.relative(projectFolder, appGroup.installFolder).split("/").length,
			}))
		return appGroups.sort((firstAppGroup, secondAppGroup) => firstAppGroup.stepCount - secondAppGroup.stepCount)[0]
			?.appGroup
	}
}
