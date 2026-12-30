import { z } from "zod"
import { inspectionSkillEntry } from "./inspectionSkills"
import { swiftRepository } from "./swiftPackage"

// Share the file policy with older package rows that predate the current snapshot rules.
const exclusions: [string, RegExp][] = [
	["specs", /(^|\/)(openspec|specs|rfcs?|adrs?|design(?:[-_]?docs?)?|proposals?)\//i],
	[
		"evals",
		/(^|\/)(evals?|evaluations?|bench(?:marks?)?s?|__fixtures__|fixtures?|goldens?|__goldens__|recorded[-_]?results|test[-_]?results|__snapshots__|snapshots?)\/|[._-](?:snap|golden|bench|benchmark|fixture|eval)\b/i,
	],
	["examples", /(^|\/)(examples?|samples?|demos?)\//i],
	["editor", /(^|\/)\.(claude|codex|cursor|vscode|idea|worktrees?)\//i],
	[
		"generated",
		/(^|\/)(\.build|DerivedData|Pods|Carthage|SourcePackages|[^/]+\.xcassets|vendor(?:ed)?|third[-_]?party|dist|target|build|node_modules|__generated__|generated|generated-(?:test-)?sources|coverage|out|__pycache__|\.?venv|env|site-packages|\.(?:tox|nox|mypy_cache|pytest_cache|ruff_cache|gradle)|[^/]+\.egg-info|\.next|\.nuxt|\.output|\.svelte-kit|\.cache|bootstrap\/cache|\.phpstorm\.meta\.php)\/|\.(?:min|gen|generated|pb)\.|_pb2\.|(^|\/)(?:_ide_helper[^/]*|\.phpstorm\.meta)\.php$|\.(?:designer|g(?:\.i)?)\.cs$|(?:(?:context|db)|(^|\/)migrations\/[^/]+)modelsnapshot\.cs$|(^|\/)(?:bin|obj)\/.*\.cs$/i,
	],
	[
		"data",
		/\.(?:storyboard|xib|csv|tsv|ndjson|jsonl|dump|sqlite3?|db|bin|map|zip|gz|pdf|png|webp|svg|ico|jpe?g|gif|avif|mp[34]|ogg|wav|webm|mov|ttf|otf|woff2?)$/i,
	],
	["docs", /(^|\/)(docs?|documentation)\/.*\.(?:mdx?|rst|txt|adoc)$/i],
]

// the files of Ruby code and the templates with Ruby in them
const RUBY_FILE_PATTERN = /\.(?:rb|rake|erb|haml|slim|jbuilder|rabl|arb|builder|prawn)$/i

// the source roots whose folders are packages or namespaces. rootPattern matches a path up to the end of its root.
// categoryPattern matches the folders below the root that the folder rules still read
const SOURCE_ROOT_RULES: { filePattern?: RegExp; rootPattern: RegExp; categoryPattern: RegExp }[] = [
	// a Java or Kotlin source root is src, then a source set, then the language's folder. the folders of generated source
	// and of Gradle's cache keep their rule
	{
		rootPattern: /(?:^|\/)src\/[^/]+\/(?:java|kotlin)\//,
		categoryPattern: /^(?:__generated__|generated(?:-(?:test-)?sources)?|\.gradle)$/i,
	},
	// Rails loads classes and templates from each folder of app
	{
		filePattern: RUBY_FILE_PATTERN,
		rootPattern: /(?:^|\/)app\/[^/]+\//,
		categoryPattern: /^(?:__generated__|generated|(?:__)?(?:fixtures?|snapshots?)(?:__)?|tests?|specs?)$/i,
	},
	// a gem has its code in lib, beside a copy of another gem at times
	{
		filePattern: RUBY_FILE_PATTERN,
		rootPattern: /(?:^|\/)lib\//,
		categoryPattern:
			/^(?:__generated__|generated|(?:__)?(?:fixtures?|snapshots?)(?:__)?|tests?|specs?|vendor(?:ed)?)$/i,
	},
]

// the files of .NET: C# code, pages and windows, and the files that build and set up a project
const DOTNET_PATH_PATTERN =
	/\.(?:cs|cshtml|razor|as[cp]x|master|a?xaml|csproj|props|targets|projitems|slnx?|config)$|(?:^|\/)(?:packages\.lock|appsettings(?:\.[^/]+)?)\.json$/i
// the category in the name of a .NET folder. the folder of a project has the project's name, such as Clinic.Samples
const DOTNET_CATEGORY_PATTERN =
	/(?:^|\.)(?:(generated|fixtures?|mocks?|snapshots?|examples?|samples?|demos?|migrations)$|(bench(?:marks?)?s?)(?:\.|$))/i

// the groups of files whose folders can be namespaces. namespacePattern matches a folder that is a namespace.
// categoryPattern matches the part of its name that the folder rules still read
const NAMESPACE_FOLDER_RULES: { filePattern: RegExp; namespacePattern: RegExp; categoryPattern: RegExp }[] = [
	{
		filePattern: /\.(?:php|phtml)$/i,
		namespacePattern: /^[A-Z]/,
		categoryPattern: /^(generated|fixtures?|snapshots?|tests?)$/i,
	},
	// a folder named build holds the settings that projects import, by the convention of .NET
	{
		filePattern: /\.(?:props|targets|projitems)$/i,
		namespacePattern: /^(?:[A-Z]|build$)/,
		categoryPattern: DOTNET_CATEGORY_PATTERN,
	},
	{ filePattern: DOTNET_PATH_PATTERN, namespacePattern: /^[A-Z]/, categoryPattern: DOTNET_CATEGORY_PATTERN },
]

// replace each namespace folder of a path with the category in its name. leave out a namespace folder that names no
// category
function withoutNamespaceFolders(filePath: string): string {
	const folderRule = NAMESPACE_FOLDER_RULES.find(({ filePattern }) => filePattern.test(filePath))
	if (!folderRule) {
		return filePath
	}
	// keep the file name and each folder that is no namespace
	const folderNames = filePath.split("/")
	const fileName = folderNames.pop() ?? ""

	// read a namespace folder as its category or as nothing
	const keptFolderNames = folderNames.flatMap((folderName) => {
		if (!folderRule.namespacePattern.test(folderName)) {
			return [folderName]
		}
		return folderRule.categoryPattern.exec(folderName)?.slice(1).filter(Boolean) ?? []
	})
	return [...keptFolderNames, fileName].join("/")
}

/**
 * Checks whether a path names a file of .NET: C# code, a page, a window, or a file that builds or sets up a project.
 */
export function isDotnetPath(filePath: string): boolean {
	return DOTNET_PATH_PATTERN.test(filePath)
}

/**
 * Returns a path as the folder rules read it, without the package folders below a source root of Java, Kotlin or Ruby
 * and without the namespace folders of a PHP or .NET file.
 */
export function toSourceRootPath(path: string): string {
	for (const { filePattern, rootPattern, categoryPattern } of SOURCE_ROOT_RULES) {
		const sourceRootMatch = filePattern?.test(path) === false ? null : rootPattern.exec(path)
		if (!sourceRootMatch) {
			continue
		}

		// split the package folders from the file name below the source root
		const sourceRootEnd = sourceRootMatch.index + sourceRootMatch[0].length
		const packageFolderNames = path.slice(sourceRootEnd).split("/")
		const fileName = packageFolderNames.pop() ?? ""
		// keep a folder that holds no written source of the app
		const keptFolderNames = packageFolderNames.filter((folderName) => categoryPattern.test(folderName))
		return path.slice(0, sourceRootEnd) + [...keptFolderNames, fileName].join("/")
	}
	return withoutNamespaceFolders(path)
}

/**
 * Returns the selection rule that excludes a package path.
 */
export function inspectionPathExclusion(path: string): string | undefined {
	const sourceRootPath = toSourceRootPath(path)
	return exclusions.find(([, exclusionPattern]) => exclusionPattern.test(sourceRootPath))?.[0]
}

// where a package is published. the ecosystem decides the package's manifest, registry and commands
export const packageEcosystems = [
	"npm",
	"go",
	"pypi",
	"cargo",
	"maven",
	"composer",
	"nuget",
	"rubygems",
	"swift",
	"cocoapods",
] as const
export type PackageEcosystem = (typeof packageEcosystems)[number]

// the manifest that declares a package of each ecosystem and the start of each package's page on the registry's site.
// a Gradle workspace names its own build file as the declaration path, and a .NET project its own project file
const ECOSYSTEM_MANIFEST_NAMES = {
	npm: "package.json",
	go: "go.mod",
	pypi: "pyproject.toml",
	cargo: "Cargo.toml",
	maven: "pom.xml",
	composer: "composer.json",
	nuget: "Directory.Packages.props",
	rubygems: "Gemfile",
	swift: "Package.swift",
	cocoapods: "Podfile",
} as const
const PACKAGE_PAGE_URL_PREFIXES = {
	npm: "https://www.npmjs.com/package/",
	go: "https://pkg.go.dev/",
	pypi: "https://pypi.org/project/",
	cargo: "https://crates.io/crates/",
	maven: "https://central.sonatype.com/artifact/",
	composer: "https://packagist.org/packages/",
	nuget: "https://www.nuget.org/packages/",
	rubygems: "https://rubygems.org/gems/",
	swift: "https://github.com/",
	cocoapods: "https://cocoapods.org/pods/",
} as const

/**
 * Returns the name of the manifest that declares a package of the ecosystem, or npm's if no ecosystem is named.
 */
export function toEcosystemManifestName(ecosystem: PackageEcosystem = "npm"): string {
	return ECOSYSTEM_MANIFEST_NAMES[ecosystem]
}

/**
 * Returns the url of a package's page on its registry's site.
 */
export function toPackagePageUrl(ecosystem: PackageEcosystem, packageName: string): string {
	if (ecosystem === "swift") {
		return PACKAGE_PAGE_URL_PREFIXES.swift + packageName.replace(/^github\.com\//, "")
	}
	if (ecosystem === "cocoapods") {
		return PACKAGE_PAGE_URL_PREFIXES.cocoapods + packageName.split("/")[0]
	}
	// a Maven package is named group:artifact and its page is at group/artifact
	const pagePath = ecosystem === "maven" ? packageName.replace(":", "/") : packageName
	return `${PACKAGE_PAGE_URL_PREFIXES[ecosystem]}${pagePath}`
}

// Distinguish a package's home page from release notes hosted on the same site.
export function isPackagePageUrl(url: string): boolean {
	if (url.startsWith(PACKAGE_PAGE_URL_PREFIXES.swift)) {
		return !!swiftRepository(url.replace(/[?#].*$/, "").replace(/\/$/, ""))
	}
	return Object.values(PACKAGE_PAGE_URL_PREFIXES).some((prefix) => url.startsWith(prefix))
}

// a failed check can identify a package, a file, or both
export const packageCoverageGap = z.object({
	packageName: z.string().optional(),
	filePath: z.string().optional(),
	packageCoverageReason: z.string(),
})
export type PackageCoverageGap = z.infer<typeof packageCoverageGap>

// the package coverage gap's reason for a manifest that cannot be parsed
export const MANIFEST_PARSE_FAILURE_REASON = "Couldn’t parse the package manifest."

export const packageChangeKinds = ["New features", "Breaking changes", "Replacements", "Deprecations"] as const
export const packageChangeSortOptions = ["Most impact", "Most workspaces", "Newest release", "Alphabetical"] as const
const packageCallSite = z.object({
	filePath: z.string(),
	symbolName: z.string(),
	line: z.number(),
	api: z.string(),
	subpath: z.string().optional(),
	simpleFetch: z.boolean().optional(),
})
export const inspectionPackageChange = z.object({
	// a change with no ecosystem is an npm package
	ecosystem: z.enum(packageEcosystems).optional(),
	packageName: z.string(),
	installedPackageVersion: z.string(),
	// set if the build only asks for the version and no lockfile confirms what it installs
	isDeclaredPackageVersion: z.boolean().optional(),
	latestStablePackageVersion: z.string(),
	targetPackageVersion: z.string().optional(),
	replacementPackageName: z.string().optional(),
	replacementPackageVersion: z.string().optional(),
	replacementBuiltInApiName: z.string().optional(),
	packageVersionPublishedAt: z.string(),
	declaringWorkspacePaths: z.array(z.string()),
	declarationPath: z.string().optional(),
	// the first line of the declaration that decides the version. set for a Composer, Maven, NuGet or RubyGems package.
	// the version of a Maven or NuGet package can come from a declaration that names no package
	declarationLine: z.number().optional(),
	packageCallSites: z.array(packageCallSite),
	packageChangeKinds: z.array(z.enum(packageChangeKinds)),
	packageChangeReason: z.string(),
	packageChangeSummary: z.string(),
	packageEvidenceUrl: z.string(),
	packageRepositoryUrl: z.string().optional(),
	packageChangeImpactScore: z.number(),
	isPackageMigrationPlanRequired: z.boolean(),
	migrationEntries: z
		.array(
			inspectionSkillEntry.extend({
				sites: z.array(packageCallSite),
				complete: z.boolean(),
			}),
		)
		.optional(),
	inspectionFindingFingerprint: z.string().optional(),
	packageChangeActionId: z.string().optional(),
	inspectionFindingId: z.string().optional(),
})
// Only the encrypted publication needs the old manifest reviews covered by a rename.
export type InspectionPackageChange = z.infer<typeof inspectionPackageChange> & {
	replacedReviewFingerprints?: string[]
}

/**
 * Returns the current version's label, which says declared if no lockfile confirms what the build installs.
 */
export function toCurrentPackageVersionLabel({
	installedPackageVersion,
	isDeclaredPackageVersion,
}: Pick<InspectionPackageChange, "installedPackageVersion" | "isDeclaredPackageVersion">): string {
	return `${isDeclaredPackageVersion ? "Declared" : "Installed"} ${installedPackageVersion}`
}

/**
 * Returns the matching package changes in deterministic order before pagination.
 */
export function selectInspectionPackageChanges(
	rows: InspectionPackageChange[],
	query = "",
	packageChangeKinds: string[] = [],
	order = "Most impact",
): InspectionPackageChange[] {
	// filter the supplied selection before ranking
	const search = query.trim().toLowerCase()
	const selectedKinds = packageChangeKinds.map(toPackageChangeKind)
	const matchingPackageChanges = rows.filter(
		(row) =>
			row.packageName.toLowerCase().includes(search) &&
			(!selectedKinds.length || row.packageChangeKinds.some((kind) => selectedKinds.includes(kind))),
	)
	return matchingPackageChanges.sort((a, b) => {
		// keep ties stable across refreshes
		const alphabeticalOrder =
			a.packageName.localeCompare(b.packageName) || a.packageChangeSummary.localeCompare(b.packageChangeSummary)
		if (order === "Alphabetical") {
			return alphabeticalOrder
		}
		// order by workspace count or publication date
		if (order === "Most workspaces") {
			return b.declaringWorkspacePaths.length - a.declaringWorkspacePaths.length || alphabeticalOrder
		}
		if (order === "Newest release") {
			return b.packageVersionPublishedAt.localeCompare(a.packageVersionPublishedAt) || alphabeticalOrder
		}
		// break priority ties by impact and package name
		return (
			packageChangePriority(a) - packageChangePriority(b) ||
			b.packageChangeImpactScore - a.packageChangeImpactScore ||
			alphabeticalOrder
		)
	})
}

function packageChangePriority(row: InspectionPackageChange): number {
	if (row.packageChangeKinds.includes("Replacements")) {
		return 2
	}
	return row.packageChangeKinds.includes("New features") ? 1 : 3
}

// Keep saved selections and encrypted inspections readable across the naming change.
function toPackageChangeKind(kind: string): string {
	return kind === "Deprecated calls in this repo" ? "Deprecations" : kind
}

const previousPackageChangeKeys: Record<string, string> = {
	current: "installedPackageVersion",
	latest: "latestStablePackageVersion",
	target: "targetPackageVersion",
	released: "packageVersionPublishedAt",
	workspaces: "declaringWorkspacePaths",
	sites: "packageCallSites",
	kinds: "packageChangeKinds",
	reason: "packageChangeReason",
	change: "packageChangeSummary",
	releaseUrl: "packageEvidenceUrl",
	score: "packageChangeImpactScore",
	migration: "isPackageMigrationPlanRequired",
	entries: "migrationEntries",
	fingerprint: "inspectionFindingFingerprint",
	upgradeActionId: "packageChangeActionId",
}

/**
 * Reads the previous encrypted shape without modifying the stored report.
 */
export function toStoredPackageChanges(value: unknown): unknown {
	if (!value || typeof value !== "object" || !("rows" in value) || !Array.isArray(value.rows)) {
		return value
	}
	// Never expose the private prompt guidance on a public row.
	const { rows, actionFixes, ...publication } = value as {
		rows: Record<string, unknown>[]
		actionFixes?: Record<string, string>
	}
	// A damaged older entry should leave the rest of the report readable with a visible coverage gap.
	const changes = rows.flatMap((row) => {
		if (!row || typeof row !== "object") {
			return []
		}
		if (!Object.hasOwn(row, "current")) {
			return [row]
		}
		// The original target repeated the installed version on replacements and deprecations.
		const fields = Object.entries(row).map(([key, entry]) => [previousPackageChangeKeys[key] ?? key, entry])
		const converted = Object.fromEntries(fields)
		if (converted.targetPackageVersion === converted.installedPackageVersion) {
			delete converted.targetPackageVersion
		}
		// normalize the package change kinds
		if (Array.isArray(converted.packageChangeKinds)) {
			converted.packageChangeKinds = converted.packageChangeKinds.map(toPackageChangeKind)
		}
		// keep only rows that match the contract
		const parsed = inspectionPackageChange.safeParse(converted)
		return parsed.success ? [parsed.data] : []
	})
	return {
		...(actionFixes ? { fixGuidanceByPackageChangeActionId: actionFixes } : {}),
		...publication,
		...(changes.length < rows.length ? { incomplete: true } : {}),
		rows: changes,
	}
}

// Keep the checkpoint input stable so an already charged ranking survives a worker update.
const checkpointKeys = new Map(Object.entries(previousPackageChangeKeys).map(([key, field]) => [field, key]))

/**
 * Returns the ordered fields used by the original ranking digest.
 */
export function toPackageRankingInput(candidate: InspectionPackageChange): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(candidate)
			.filter(([key]) => key !== "packageRepositoryUrl")
			.map(([key, value]) => {
				const entry =
					key === "packageChangeKinds"
						? candidate.packageChangeKinds.map((kind) =>
								kind === "Deprecations" ? "Deprecated calls in this repo" : kind,
							)
						: value
				return [checkpointKeys.get(key) ?? key, entry]
			}),
	)
}
