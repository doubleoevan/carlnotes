// find the version of Ruby that a project runs on
import { posix } from "node:path"
import { RUBY_VERSION_FILE_NAMES } from "./rubyFilePaths"
import { toLowestGemVersion } from "./rubyGemVersions"
import type { RubyProject, RubyProjectGroup } from "./rubyProjects"

type SnapshotFiles = ReadonlyMap<string, string>

/** Returns the Ruby version of a project, or undefined if no file names one. */
export type RubyVersionFinder = (rubyProject: RubyProject) => string | undefined

// a .ruby-version names one version, such as ruby-3.3.0. a .tool-versions names one tool on each line. JRuby's own
// number is no version of Ruby, and a preview such as 3.3.0-preview1 comes before the release of its number
const VERSION_FILE_PATTERN = /^\s*(?:ruby-)?(\d+(?:\.\d+)*)(?![\d.]|-(?:dev|preview|rc))/
const TOOL_LINE_PATTERN = /^ruby[ \t]+(\d+(?:\.\d+)*)(?![\d.]|-(?:dev|preview|rc))/m

// a release of Ruby, such as 3.3 or 3.3.6. it reaches a Fix Prompt, so no other text is accepted
const RUBY_VERSION_PATTERN = /^\d{1,3}(?:\.\d{1,3}){0,2}$/

// the version that the files of a folder and of the folders above it name, found once for each folder of a snapshot
const versionsBySnapshot = new WeakMap<SnapshotFiles, Map<string, string | undefined>>()

/**
 * Creates the lookup of the Ruby version that a project's version file, its Gemfile or its lock names, or the lowest one
 * that its gemspec allows. The projects of a group share the first project's Gemfile.
 */
export function createRubyVersionFinder(
	{ gemfileLock, rubyProjects }: RubyProjectGroup,
	snapshotFiles: SnapshotFiles,
): RubyVersionFinder {
	// the Gemfile can name a version file in another folder
	const gemfileManifests = rubyProjects[0]?.gemfileManifests ?? []
	const gemfileVersionPaths = gemfileManifests.flatMap(({ rubyVersionPath }) => rubyVersionPath ?? [])
	const versionFileVersion = findReadableVersion(gemfileVersionPaths, snapshotFiles)

	// take the version of the Gemfile, or else the one of the lock. a version file counts before both
	const gemfileVersion = toLowestGemVersion(gemfileManifests.flatMap(({ rubyRequirements }) => rubyRequirements))
	const groupVersion = [gemfileVersion, gemfileLock?.rubyVersion].find(isRubyVersion)
	return ({ projectFolder, gemspecManifests }) => {
		const projectVersion = versionFileVersion ?? findFolderVersion(projectFolder, snapshotFiles) ?? groupVersion
		if (projectVersion) {
			return projectVersion
		}

		// then take the version that a gem promises to run on
		const gemspecVersion = toLowestGemVersion(gemspecManifests.flatMap(({ rubyRequirements }) => rubyRequirements))
		return isRubyVersion(gemspecVersion) ? gemspecVersion : undefined
	}
}

// find the version that the nearest version file names, in the folder itself or above it
function findFolderVersion(startFolder: string, snapshotFiles: SnapshotFiles): string | undefined {
	const versionsByFolder = versionsBySnapshot.getOrInsertComputed(snapshotFiles, () => new Map())
	return versionsByFolder.getOrInsertComputed(startFolder, () => {
		const versionPaths = RUBY_VERSION_FILE_NAMES.map((fileName) => posix.join(startFolder, fileName))
		const folderVersion = findReadableVersion(versionPaths, snapshotFiles)

		// look in the folder above if this one names no version
		const isRootFolder = startFolder === "."
		return folderVersion ?? (isRootFolder ? undefined : findFolderVersion(posix.dirname(startFolder), snapshotFiles))
	})
}

// take the first version file that names a release of Ruby
function findReadableVersion(versionPaths: string[], snapshotFiles: SnapshotFiles): string | undefined {
	const fileVersions = versionPaths.map((versionPath) => {
		const isToolList = posix.basename(versionPath) === ".tool-versions"
		return snapshotFiles.get(versionPath)?.match(isToolList ? TOOL_LINE_PATTERN : VERSION_FILE_PATTERN)?.[1]
	})
	return fileVersions.find(isRubyVersion)
}

function isRubyVersion(rubyVersion: string | undefined): boolean {
	return !!rubyVersion && RUBY_VERSION_PATTERN.test(rubyVersion)
}
