// the paths of a Ruby project: its code, its tests, its templates and the files that declare its gems
import { posix } from "node:path"
import { listFoldersAbove, listProjectFolders } from "./folderChain"

/**
 * Matches a path of Ruby code by its ending or its name. A page in Russian such as index.html.ru, a Dockerfile.builder
 * and the translations of a Flutter app such as app_en.arb are none.
 */
export const RUBY_PATH_PATTERN =
	/\.(?:rb|rake|gemspec|jbuilder|rabl|prawn|html\.arb)$|\.arb$(?<=(?:^|\/)views\/.*)|(?:^|\/)(?:Capfile|Gemfile|Rakefile|[^/.]+\.ru|(?!dockerfile)[^/]+\.builder)$/i

// the tests of RSpec, Minitest and Cucumber. a folder app/features holds an app's own code
const RUBY_TEST_PATTERN =
	/(?:^|\/)(?:tests?|specs?|(?<!(?:^|\/)app\/)features\/(?:step_definitions|support))\/|_(?:spec|test)\.rb$/i

/** The files that can name the Ruby version of a folder and the folders below it. The first one counts first. */
export const RUBY_VERSION_FILE_NAMES = [".ruby-version", ".tool-versions"]

/**
 * Checks whether a path names Ruby code that the source reader parses. The reader's is_ruby_file names the same files.
 */
export function isRubyPath(filePath: string): boolean {
	return RUBY_PATH_PATTERN.test(filePath)
}

/**
 * Checks whether a path names a template that prints text around its Ruby code.
 */
export function isRubyTemplate(filePath: string): boolean {
	return /\.(?:erb|haml|slim)$/i.test(filePath)
}

/**
 * Checks whether a path names a Ruby file of a test suite.
 */
export function isRubyTest(filePath: string): boolean {
	return isRubyPath(filePath) && RUBY_TEST_PATTERN.test(filePath)
}

/**
 * Checks whether a path names the description of a database that Rails writes.
 */
export function isRailsSchema(filePath: string): boolean {
	return /(?:^|\/)db\/(?:\w+_)?(?:schema\.rb|structure\.sql)$/.test(filePath)
}

/**
 * Checks whether a path names a file that declares gems. A gems.rb below lib or app/models is code with a class Gems.
 */
export function isGemManifest(filePath: string): boolean {
	if (/(?:^|\/)gems\.rb$/.test(filePath)) {
		return !/(?:^|\/)(?:app\/[^/]+|lib)\//.test(filePath)
	}
	return /(?:^|\/)(?:Gemfile|[^/]*\.gemspec)$/.test(filePath)
}

/**
 * Checks whether a path names a file that declares the gems of a project or its commands.
 */
export function isRubyManifest(filePath: string): boolean {
	return isGemManifest(filePath) || /(?:^|\/)Rakefile$/i.test(filePath)
}

/**
 * Checks whether a path names Ruby code that a Gemfile or a gemspec governs. The code below fastlane builds a phone app,
 * and a template needs no project of its own.
 */
export function isRubySourcePath(filePath: string): boolean {
	return (
		isRubyPath(filePath) &&
		/\.(?:rb|rake|ru)$/i.test(filePath) &&
		!isGemManifest(filePath) &&
		!/(?:^|\/)fastlane\//.test(filePath)
	)
}

/**
 * Lists the Gemfiles and gemspecs whose gems the Ruby files can use, up to the first folder with a lock above each file.
 */
export function listGemManifestPaths(selectedPaths: string[], filePaths: Iterable<string>): string[] {
	const rubyFolders = new Set(selectedPaths.filter(isRubySourcePath).map((selectedPath) => posix.dirname(selectedPath)))
	if (!rubyFolders.size) {
		return []
	}

	// find the manifests of each folder and the folders with a lock
	const bundlerPaths = [...filePaths].filter((filePath) => isGemManifest(filePath) || isGemLock(filePath))
	const manifestsByFolder = Map.groupBy(bundlerPaths.filter(isGemManifest), (filePath) => posix.dirname(filePath))
	const lockedFolders = new Set(bundlerPaths.filter(isGemLock).map((filePath) => posix.dirname(filePath)))
	const projectFolders = [...rubyFolders].flatMap((rubyFolder) =>
		listProjectFolders({
			fileFolder: rubyFolder,
			hasManifest: (projectFolder) => manifestsByFolder.has(projectFolder),
			hasLock: (projectFolder) => lockedFolders.has(projectFolder),
		}),
	)
	return [...new Set(projectFolders)].flatMap((projectFolder) => manifestsByFolder.get(projectFolder) ?? [])
}

/**
 * Checks whether a path names a lock that Bundler writes.
 */
export function isGemLock(filePath: string): boolean {
	return /(?:^|\/)(?:Gemfile\.lock|gems\.locked)$/.test(filePath)
}

/**
 * Creates the check for the files that say which gems and which Ruby the projects of the manifests install: the lock
 * beside a Gemfile, and the version files of its folder and the folders above.
 */
export function createGemMetadataCheck(gemManifestPaths: string[]): (filePath: string) => boolean {
	const lockPaths = new Set(
		gemManifestPaths.filter((manifestPath) => !manifestPath.endsWith(".gemspec")).map(toGemLockPath),
	)
	const manifestFolders = listFoldersAbove(gemManifestPaths.map((manifestPath) => posix.dirname(manifestPath)))
	return (filePath) =>
		lockPaths.has(filePath) ||
		(RUBY_VERSION_FILE_NAMES.includes(posix.basename(filePath)) && manifestFolders.has(posix.dirname(filePath)))
}

/**
 * Returns the path of the lock that Bundler writes beside a Gemfile or a gems.rb.
 */
export function toGemLockPath(gemfilePath: string): string {
	const lockName = posix.basename(gemfilePath) === "gems.rb" ? "gems.locked" : "Gemfile.lock"
	return posix.join(posix.dirname(gemfilePath), lockName)
}
