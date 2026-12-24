// the selection rules that read a PHP repository's path by the files beside it. a storage folder is Laravel's only
// beside artisan, and a .module file is Drupal's only below the extension that it belongs to
import { posix } from "node:path"
import { listFolderChain } from "./packageManifestPaths"
import type { RepositoryTreeEntry } from "./repositoryReader"

// the folders that a framework fills or ships, Composer's credential files and the folders of Drupal's extensions
export type PhpTreeRules = {
	frameworkFolders: ReadonlySet<string>
	credentialPaths: ReadonlySet<string>
	drupalFolders: ReadonlySet<string>
}

// a framework that an app can commit to its own repository. the marker path and the shipped folders start at the same
// folder, and only an app's own code matches the last pattern. each pattern reads a path in linear time
type CommittedFramework = { markerPath: string; shippedFolders: string[]; ownCodePattern: RegExp }

const COMMITTED_FRAMEWORKS: CommittedFramework[] = [
	// WordPress ships akismet, hello.php, the theme ipsum and the themes named twenty…
	{
		markerPath: "wp-load.php",
		shippedFolders: ["wp-admin", "wp-includes"],
		ownCodePattern:
			/(?:^|\/)wp-content\/(?:plugins|themes|mu-plugins)\/(?!(?:akismet|ipsum|twenty[a-z]+)\/|(?:hello|index)\.php$)(?:[^/]+\/|[^/]+\.php$)/,
	},
	// CodeIgniter 2 and 3 ship one controller. some apps keep code of their own beside these folders
	{
		markerPath: "core/CodeIgniter.php",
		shippedFolders: ["core", "database", "fonts", "helpers", "language", "libraries"],
		ownCodePattern: /^(?=.*\.php$)(?:.*\/)?controllers\/(?!welcome\.php$)./i,
	},
	// CodeIgniter 4 ships two controllers
	{
		markerPath: "system/CodeIgniter.php",
		shippedFolders: ["system"],
		ownCodePattern: /^(?=.*\.php$)(?:.*\/)?app\/Controllers\/(?!(?:BaseController|Home)\.php$)./,
	},
	// Yii 1 ships whole apps below build and demos
	{
		markerPath: "framework/yii.php",
		shippedFolders: ["framework"],
		ownCodePattern: /^(?=.*\.php$)(?!(?:.*\/)?(?:build|demos)\/)(?:.*\/)?protected\/./,
	},
	// CakePHP 2 ships two controllers and the parent of every model
	{
		markerPath: "lib/Cake/bootstrap.php",
		shippedFolders: ["lib/Cake"],
		ownCodePattern: /^(?=.*\.php$)(?:.*\/)?(?:Controller|Model)\/(?!(?:AppController|AppModel|PagesController)\.php$)./,
	},
	// Drupal ships its own extensions below core
	{ markerPath: "core/lib/Drupal.php", shippedFolders: ["core"], ownCodePattern: /\.info\.yml$/ },
]

// the endings that only a Drupal extension uses for PHP. other languages use some of them for files of their own
const DRUPAL_ENDING_PATTERN = /\.(?:module|install|theme|profile|engine|inc)$/i

/**
 * Finds the framework folders, the credential files and the Drupal extensions of a repository from its whole tree.
 */
export function toPhpTreeRules(treeEntries: RepositoryTreeEntry[]): PhpTreeRules {
	// find each folder that holds a marker file
	const filePaths = treeEntries.map((treeEntry) => treeEntry.path)
	const findFoldersWithMarker = (markerPattern: RegExp): string[] =>
		filePaths.filter((filePath) => markerPattern.test(filePath)).map((filePath) => posix.dirname(filePath))
	const laravelFolders = findFoldersWithMarker(/(?:^|\/)artisan$/)
	const composerFolders = findFoldersWithMarker(/(?:^|\/)composer\.json$/)

	// leave out what Laravel and Symfony write while they run, and a committed framework beside an app's own code
	const frameworkFolders = new Set([
		...laravelFolders.map((laravelFolder) => posix.join(laravelFolder, "storage")),
		...composerFolders.map((composerFolder) => posix.join(composerFolder, "var/cache")),
		...COMMITTED_FRAMEWORKS.flatMap((committedFramework) => listFrameworkFolders(filePaths, committedFramework)),
	])

	// find Composer's credentials beside each project, and the folder of each Drupal extension
	return {
		frameworkFolders,
		credentialPaths: new Set(composerFolders.map((composerFolder) => posix.join(composerFolder, "auth.json"))),
		drupalFolders: new Set(findFoldersWithMarker(/\.info\.yml$/)),
	}
}

/**
 * Checks whether a file sits in a folder that a framework fills or ships.
 */
export function isFrameworkOutput(filePath: string, { frameworkFolders }: PhpTreeRules): boolean {
	return isBelowFolder(filePath, frameworkFolders)
}

/**
 * Checks whether a file is a framework's output, Composer's credentials or a file with a Drupal ending outside every
 * Drupal extension.
 */
export function isExcludedByPhpTree(filePath: string, phpTreeRules: PhpTreeRules): boolean {
	return (
		isFrameworkOutput(filePath, phpTreeRules) ||
		phpTreeRules.credentialPaths.has(filePath) ||
		(DRUPAL_ENDING_PATTERN.test(filePath) && !isBelowFolder(filePath, phpTreeRules.drupalFolders))
	)
}

// list the folders that a framework ships beside an app's own code. the framework's own repository has no such code,
// so it is read whole
function listFrameworkFolders(
	filePaths: string[],
	{ markerPath, shippedFolders, ownCodePattern }: CommittedFramework,
): string[] {
	const markerPaths = filePaths.filter((filePath) => filePath === markerPath || filePath.endsWith(`/${markerPath}`))
	const frameworkFolders = new Set(
		markerPaths.flatMap((filePath) =>
			shippedFolders.map((shippedFolder) => posix.join(filePath.slice(0, -markerPath.length), shippedFolder)),
		),
	)
	const hasOwnCode =
		frameworkFolders.size > 0 &&
		filePaths.some((filePath) => ownCodePattern.test(filePath) && !isBelowFolder(filePath, frameworkFolders))
	return hasOwnCode ? [...frameworkFolders] : []
}

// check a file's own folder and each folder above it
function isBelowFolder(filePath: string, folderPaths: ReadonlySet<string>): boolean {
	return (
		folderPaths.size > 0 && listFolderChain(posix.dirname(filePath)).some((folderPath) => folderPaths.has(folderPath))
	)
}
