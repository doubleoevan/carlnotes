// the selection rules that read a Ruby repository's path by the files beside it. a tmp or a log folder holds what Rails
// writes only beside the Gemfile or the gemspec of a project with Ruby code
import { posix } from "node:path"
import { isBelowFolder, listFoldersAbove } from "./folderChain"
import { sharedExclusion } from "./inspectionFileRules"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { isGemManifest, isRubySourcePath } from "./rubyFilePaths"

// the folders that Rails fills while it runs or builds its assets
export type RubyTreeRules = { railsOutputFolders: ReadonlySet<string> }

const RAILS_OUTPUT_FOLDERS = ["tmp", "log", "public/assets", "public/packs", "public/packs-test"]

/**
 * Finds the folders that Rails fills beside each Gemfile and gemspec from a repository's whole tree. A Gemfile with no
 * Ruby code in its folder or below it installs tools for another language, so its neighbors are ordinary folders.
 */
export function toRubyTreeRules(treeEntries: RepositoryTreeEntry[]): RubyTreeRules {
	const manifestPaths = treeEntries.map((treeEntry) => treeEntry.path).filter(isGemManifest)
	if (!manifestPaths.length) {
		return { railsOutputFolders: new Set() }
	}

	// list each folder with Ruby code and the folders above it
	const rubyEntries = treeEntries.filter(({ path }) => isRubySourcePath(path))
	const sourceFolders = new Set(
		rubyEntries.filter((treeEntry) => !sharedExclusion(treeEntry)).map(({ path }) => posix.dirname(path)),
	)
	const foldersWithCode = listFoldersAbove(sourceFolders)

	// name the output folders of each project with code
	const projectFolders = manifestPaths.map((manifestPath) => posix.dirname(manifestPath))
	return {
		railsOutputFolders: new Set(
			projectFolders
				.filter((projectFolder) => foldersWithCode.has(projectFolder))
				.flatMap((projectFolder) =>
					RAILS_OUTPUT_FOLDERS.map((outputFolder) => posix.join(projectFolder, outputFolder)),
				),
		),
	}
}

/**
 * Checks whether a file sits in a folder that Rails fills.
 */
export function isRailsOutput(filePath: string, { railsOutputFolders }: RubyTreeRules): boolean {
	return isBelowFolder(filePath, railsOutputFolders)
}
