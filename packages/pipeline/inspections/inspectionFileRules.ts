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
	"rb",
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
	"fs",
	"php",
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

/** Keep operation checks in sync with the sources admitted by the archive reader. */
export function isInspectableSource(filePath: string): boolean {
	const fileExtension = filePath.slice(filePath.lastIndexOf(".") + 1).toLowerCase()
	return (fileExtension !== filePath && sourceExtensions.has(fileExtension)) || /\.(?:sql|pl|r)$/i.test(filePath)
}

export const INSPECTABLE_EXTENSIONS = new Set([
	...sourceExtensions,
	// Configuration
	"json",
	"jsonc",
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
	"node_modules",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".git",
	"__pycache__",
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
	"composer.lock",
	"pubspec.lock",
	"mix.lock",
	"Package.resolved",
])

const MINIFIED_NAME_PART = ".min."
const TEST_NAME_PARTS = [".test.", ".spec."]
const GENERATED_NAME_PARTS = [".gen.", ".generated.", "_pb2.", ".pb."]

const MIGRATIONS_FOLDER_NAME = "migrations"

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
	// Reject excluded ancestors anywhere in the path.
	const isUnderExcludedFolder = folderNames.some(
		(folderName) =>
			EXCLUDED_FOLDER_NAMES.has(folderName) ||
			(!shouldIncludeTests && TEST_FOLDER_NAMES.has(folderName)) ||
			GENERATED_FOLDER_NAMES.has(folderName) ||
			folderName === SNAPSHOT_FOLDER_NAME,
	)
	if (isUnderExcludedFolder) {
		return true
	}

	// Keep migration code while excluding generated schema snapshots.
	return fileName.endsWith(".json") && folderNames.includes(MIGRATIONS_FOLDER_NAME)
}

export function isExcludedByName({ fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// Exclude lockfiles, minified files and snapshots.
	if (LOCKFILE_NAMES.has(fileName) || fileName.includes(MINIFIED_NAME_PART) || fileName.endsWith(".snap")) {
		return true
	}

	// Respect the kind’s test and generated file policy.
	return [...(shouldIncludeTests ? [] : TEST_NAME_PARTS), ...GENERATED_NAME_PARTS].some((namePart) =>
		fileName.includes(namePart),
	)
}

export function hasInspectableExtension(fileName: string): boolean {
	// Ignore a leading dot when finding the extension.
	const extensionStart = fileName.lastIndexOf(".")
	if (extensionStart <= 0) {
		return false
	}

	// Treat extension case consistently across filesystems.
	return INSPECTABLE_EXTENSIONS.has(fileName.slice(extensionStart + 1).toLowerCase())
}
