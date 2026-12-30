import { inspectionPathExclusion, isDotnetPath, toSourceRootPath } from "@carlnotes/contracts/inspectionPackageChanges"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { isGemManifest, isRubyPath, isRubyTest } from "./rubyFilePaths"
import { isSwiftTest, swiftProjectLimit, swiftProjectPattern } from "./swiftPaths"

// Match the reader’s supported source and configuration formats.
const sourceExtensions = new Set([
	"ts",
	"tsx",
	"mts",
	"cts",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"py",
	"go",
	"rs",
	// Ruby code and the templates with Ruby in them
	"rb",
	"rake",
	"gemspec",
	"erb",
	"haml",
	"slim",
	"jbuilder",
	"rabl",
	"prawn",
	// other languages
	"java",
	"kt",
	"kts",
	"scala",
	"swift",
	"m",
	"mm",
	"c",
	"h",
	"cc",
	"cpp",
	"cxx",
	"hpp",
	"cs",
	// pages of ASP.NET, which hold markup with C# in it, and windows of a .NET app
	"cshtml",
	"razor",
	"aspx",
	"ascx",
	"master",
	"xaml",
	"axaml",
	"fs",
	"php",
	"phtml",
	"twig",
	// the PHP files of a Drupal extension. a selection reads them only in or below the extension's folder
	"module",
	"install",
	"theme",
	"profile",
	"engine",
	"inc",
	"ex",
	"exs",
	"erl",
	"clj",
	"dart",
	"lua",
	"zig",
	"sh",
	"bash",
	"zsh",
	"vue",
	"svelte",
	"astro",
	"html",
	"css",
	"scss",
	"sass",
	"less",
])

/**
 * Checks whether a path names a source file by its extension, or by the name of a file with Ruby code.
 */
export function isInspectableSource(filePath: string): boolean {
	const fileExtension = filePath.slice(filePath.lastIndexOf(".") + 1).toLowerCase()
	return (
		(fileExtension !== filePath && sourceExtensions.has(fileExtension)) ||
		/\.(?:sql|pl|r)$/i.test(filePath) ||
		isRubyPath(filePath)
	)
}

/**
 * Checks whether a path names C# source that the source reader parses.
 */
export function isCsharpPath(filePath: string): boolean {
	return /\.cs$/i.test(filePath)
}

/**
 * Checks whether a path names a page of ASP.NET. The source reader's dotnetPagePath pattern names the same files.
 */
export function isDotnetPagePath(filePath: string): boolean {
	return /\.(?:ascx|aspx|cshtml|master|razor)$/i.test(filePath)
}

// the largest designer file that a snapshot keeps. a file of this size declares about 85 database tables
const DESIGNER_FILE_SIZE_LIMIT_BYTES = 1_000_000

/**
 * Checks whether a path names C# code that a .NET designer writes. A snapshot holds such a file only to link the code
 * that uses its classes.
 */
export function isDesignerFile(filePath: string): boolean {
	return /\.designer\.cs$/i.test(filePath)
}

/**
 * Returns the size of the largest file that a snapshot keeps at the path.
 */
export function toFileSizeLimitBytes(filePath: string): number {
	return (
		swiftProjectLimit(filePath) ??
		(isDesignerFile(filePath) ? DESIGNER_FILE_SIZE_LIMIT_BYTES : INSPECTABLE_FILE_SIZE_LIMIT_BYTES)
	)
}

export const INSPECTABLE_EXTENSIONS = new Set([
	...sourceExtensions,
	// Configuration
	"json",
	"jsonc",
	"plist",
	"xcconfig",
	"yaml",
	"yml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"xml",
	"properties",
	"gradle",
	"mod",
	"work",
	// the files that build and set up a .NET project
	"csproj",
	"props",
	"targets",
	"projitems",
	"sln",
	"slnx",
	"config",
	// Schema
	"sql",
	"graphql",
	"gql",
	"proto",
	"prisma",
	"thrift",
	"avsc",
])

// Exclude dependency stores and build output at any depth.
const EXCLUDED_FOLDER_NAMES = new Set([
	".nuxt",
	".output",
	".svelte-kit",
	"node_modules",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".git",
	"__pycache__",
	".gradle",
	"generated-sources",
	"generated-test-sources",
])

const TEST_FOLDER_NAMES = new Set(["test", "tests", "__tests__"])
const SNAPSHOT_FOLDER_NAME = "__snapshots__"
const GENERATED_FOLDER_NAMES = new Set(["generated", "__generated__"])

const LOCKFILE_NAMES = new Set([
	"package-lock.json",
	"npm-shrinkwrap.json",
	"yarn.lock",
	"pnpm-lock.yaml",
	"bun.lock",
	"bun.lockb",
	"Cargo.lock",
	"go.sum",
	"poetry.lock",
	"Pipfile.lock",
	"uv.lock",
	"Gemfile.lock",
	"gems.locked",
	"composer.lock",
	"pubspec.lock",
	"mix.lock",
	"Package.resolved",
	"gradle.lockfile",
	"packages.lock.json",
])

const MINIFIED_NAME_PART = ".min."
const TEST_NAME_PARTS = [".test.", ".spec.", ".stories.", ".story."]
const GENERATED_NAME_PARTS = [".gen.", ".generated.", "_pb2.", ".pb."]

const MIGRATIONS_FOLDER_NAME = "migrations"

// a test source set of a Maven or Gradle build. it is a folder directly below src that is named test, androidTest or
// testFixtures, or whose name ends in Test
const JVM_TEST_SOURCE_SET_PATTERN = /(?:^|\/)src\/(?:test|androidTest|testFixtures|[^/]*Test)\//
// a Java or Kotlin test class by the end of its base name. IT counts only after a lowercase letter or a digit, so
// OrderIT is a test and KIT is not
const JVM_TEST_NAME_PATTERN = /(?:^|\/)[^/]*(?:Tests?|TestCase|(?<=[a-z0-9])IT(?:Case)?)\.(?:java|kt)$/
// a PHPUnit or Codeception class by the end of its name. a class that is named Test alone is production code
const PHP_TEST_NAME_PATTERN = /(?:[^/]Test|TestCase|[^/]Ce[sp]t)\.php$/
// a .NET test folder by the end of its name. the word counts after a separator, a digit or a lowercase letter, and its
// plural after a capital letter too. so UITests is a test, and Contest and ABTest are not
const DOTNET_TEST_FOLDER_PATTERN =
	/(?:^|\/)(?:[Tt]ests?|[^/]*(?:[._-](?:[Tt]ests?|[Ss]pecs?)|[a-z0-9](?:Test|Spec)|[A-Za-z0-9](?:Tests|Specs)))\//

export type SplitPath = { folderNames: string[]; folderPath: string; fileName: string }

export function toSplitPath(filePath: string): SplitPath {
	// Use the current directory for root files.
	const pathParts = filePath.split("/")
	const folderNames = pathParts.slice(0, -1)
	const fileName = pathParts.at(-1) ?? ""
	const folderPath = folderNames.length === 0 ? "." : folderNames.join("/")
	return { folderNames, folderPath, fileName }
}

export function isExcludedByFolder({ folderNames, fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// Read the folders of the path without the packages of Java or Kotlin and the namespaces of PHP, .NET and Ruby.
	const sourceRootPath = toSourceRootPath([...folderNames, fileName].join("/"))
	const sourceRootFolderPath = sourceRootPath.slice(0, sourceRootPath.lastIndexOf("/") + 1)
	const sourceRootFolderNames = sourceRootFolderPath.split("/").slice(0, -1)
	// Reject excluded ancestors anywhere in the path.
	const isUnderExcludedFolder = sourceRootFolderNames.some(
		(folderName) =>
			EXCLUDED_FOLDER_NAMES.has(folderName) ||
			(!shouldIncludeTests && TEST_FOLDER_NAMES.has(folderName)) ||
			GENERATED_FOLDER_NAMES.has(folderName) ||
			folderName === SNAPSHOT_FOLDER_NAME,
	)
	if (isUnderExcludedFolder || inspectionPathExclusion(sourceRootFolderPath) === "generated") {
		return true
	}
	// Leave out a Maven or Gradle test source set that no test folder name matches.
	if (!shouldIncludeTests && isJvmTest(sourceRootFolderPath)) {
		return true
	}

	// Keep migration code while excluding generated schema snapshots.
	return fileName.endsWith(".json") && sourceRootFolderNames.includes(MIGRATIONS_FOLDER_NAME)
}

/** Match the Python test filenames outside conventional test folders too. */
export function isPythonTest(fileName: string): boolean {
	return /(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/i.test(fileName)
}

/**
 * Matches a Rust file under a benches folder, a tests.rs module file and a file named with a _test or _tests suffix.
 */
export function isRustTest(filePath: string): boolean {
	return /(?:^|\/)(?:benches\/.*|tests|[^/]*_tests?)\.rs$/i.test(filePath)
}

/** Match a file in a Maven or Gradle test source set, and a Java or Kotlin test class by its name in any folder. */
export function isJvmTest(filePath: string): boolean {
	return JVM_TEST_SOURCE_SET_PATTERN.test(filePath) || JVM_TEST_NAME_PATTERN.test(filePath)
}

// the endings of the files that the source reader parses as PHP, Drupal's among them. a Blade template is no PHP source
export const PHP_PATH_PATTERN = /(?<!\.blade)\.(?:php|phtml|module|install|theme|profile|engine|inc)$/i

/**
 * Checks whether a path names PHP source that the source reader parses.
 */
export function isPhpPath(filePath: string): boolean {
	return PHP_PATH_PATTERN.test(filePath)
}

/**
 * Matches a PHP file in a test or tests folder in any letter case, and a PHPUnit or Codeception class by its name.
 */
export function isPhpTest(filePath: string): boolean {
	return isPhpPath(filePath) && (/(?:^|\/)tests?\//i.test(filePath) || PHP_TEST_NAME_PATTERN.test(filePath))
}

/**
 * Matches a .NET file in a folder that is named as a test, such as Clinic.Api.Tests.
 */
export function isDotnetTest(filePath: string): boolean {
	return isDotnetPath(filePath) && DOTNET_TEST_FOLDER_PATTERN.test(filePath)
}

export function isExcludedByName({ folderPath, fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// Exclude lockfiles, minified files and snapshots.
	if (LOCKFILE_NAMES.has(fileName) || fileName.includes(MINIFIED_NAME_PART) || fileName.endsWith(".snap")) {
		return true
	}

	// Respect the kind’s test and generated file policy.
	const filePath = `${folderPath}/${fileName}`
	const isTestByName =
		isPythonTest(fileName) ||
		isJvmTest(fileName) ||
		[isRustTest, isPhpTest, isDotnetTest, isRubyTest, isSwiftTest].some((isTest) => isTest(filePath))
	if (!shouldIncludeTests && isTestByName) {
		return true
	}

	// Match a part of the name of a test or a generated file.
	return [...(shouldIncludeTests ? [] : TEST_NAME_PARTS), ...GENERATED_NAME_PARTS].some((namePart) =>
		fileName.includes(namePart),
	)
}

/**
 * Checks whether an Inspection reads a file by its extension, or by the name of a file with Ruby code.
 */
export function hasInspectableName({ folderPath, fileName }: SplitPath): boolean {
	if (isRubyPath(`${folderPath}/${fileName}`) || swiftProjectPattern.test(fileName) || fileName === "Podfile") {
		return true
	}
	// Ignore a leading dot when finding the extension.
	const extensionStart = fileName.lastIndexOf(".")
	if (extensionStart <= 0) {
		return false
	}

	// Treat extension case consistently across filesystems.
	return INSPECTABLE_EXTENSIONS.has(fileName.slice(extensionStart + 1).toLowerCase())
}

/**
 * Returns the first exclusion common to every Inspection kind.
 */
export function sharedExclusion(entry: RepositoryTreeEntry): string | undefined {
	if (entry.linguistExcluded || entry.isAttributeScopeMissing) {
		return "attributes"
	}
	// Preserve metadata needed by package resolution.
	if (
		entry.size > 256_000 &&
		/\.json$/i.test(entry.path) &&
		!/(^|\/)(package|package-lock|npm-shrinkwrap|composer|packages\.lock)\.json$/.test(entry.path)
	) {
		return "data"
	}
	// Match whole folder names independently of case.
	return inspectionPathExclusion(entry.path)
}

// a README file name, with or without an extension, in any case
const README_FILE_NAME = /^readme(\.[^.]+)?$/i

/**
 * Returns whether a path names a README, with or without an extension, in any case.
 */
export function isReadmePath(path: string): boolean {
	return README_FILE_NAME.test(path.split("/").at(-1) ?? "")
}

// Keep the same manifest names for scope selection and priority.
export function isProjectManifest(path: string): boolean {
	return (
		swiftProjectPattern.test(path) ||
		/(?:^|\/)Podfile$/.test(path) ||
		isGemManifest(path) ||
		/(^|\/)(package\.json|pnpm-workspace\.yaml|go\.work|go\.mod|pom\.xml|Cargo\.toml|pyproject\.toml|composer\.json|(build|settings)\.gradle(\.kts)?|[^/]+\.csproj)$/.test(
			path,
		)
	)
}
