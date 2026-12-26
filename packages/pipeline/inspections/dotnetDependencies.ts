// read the packages of each .NET project at the version that NuGet installs, with the line that decides the version
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { DotnetBuildFile, SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { appendItems } from "./appendItems"
import { toDotnetFramework } from "./dotnetFrameworks"
import { isDotnetProject, isUnreadDotnetManifest, toDotnetLockPath } from "./dotnetManifestPaths"
import { evaluateDotnetProject, type FrameworkPackages, type ProjectPackage } from "./dotnetProjectPackages"
import type { BuildFileLine } from "./dotnetProjectProperties"
import { createDotnetWorkspaceReader, type DotnetWorkspace } from "./dotnetWorkspaces"
import { listFoldersAbove } from "./folderChain"
import { isCsharpPath, isDotnetTest } from "./inspectionFileRules"
import { findLockedFramework, type LockedFramework, readNugetLock } from "./nugetLock"
import { createOtherSourceCheck, type OtherSourceCheck } from "./nugetSourceMapping"
import { isNugetRange, isNugetVersion, isSameNugetRange, toLowestNugetVersion } from "./nugetVersions"
import { toWorkspacePackageKey } from "./packageCallSites"
import { ROW_LIMIT_REASON, toDeclarationGap } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { spendSteps, type WorkBudget } from "./workBudget"

type ReadDotnetDependenciesOptions = {
	files: Map<string, string>
	packageManifests: SourceReaderPackageManifest[]
}

export type DotnetDependencies = {
	// each package of a project folder at one version. two target frameworks can install two versions
	dependencies: Map<string, PackageDependency>
	// the lower-case names of the packages that a project folder declares and that dependencies lacks. their version is
	// unknown, or they come from another source than nuget.org
	skippedPackagesByFolder: Map<string, Set<string>>
	// what each project's lock resolves, by the project's folder
	lockedFrameworksByFolder: Map<string, LockedFramework[]>
	packageCoverageGaps: PackageCoverageGap[]
}

// how many rows and texts the projects of one snapshot can read together, which takes two seconds at most. a public
// repository with 539 projects takes a quarter of it
const MAX_READ_STEPS = 10_000_000
// how many steps a package takes for each target framework, because its version and its source are decided each time
const PACKAGE_STEPS = 16
// how many steps each framework of a lock takes in a search, because its name and version are compared each time
const LOCKED_FRAMEWORK_STEPS = 4
// how many packages and gaps the projects of one snapshot can list. the largest public repository lists 745, and the
// limit keeps those of a crafted one under 200 MB
const MAX_LISTED_ROWS = 100_000

const OTHER_SOURCE_REASON = "This package comes from another source, so NuGet releases don’t apply."

// why a declared package has no installed version to compare
const UNDECIDED_CONDITION_REASON =
	"A condition in the project files decides the version of this package, and Carl couldn’t tell whether it applies."
const MISSING_VERSION_REASON =
	"The project files name no version of this package, and Carl couldn’t read a packages.lock.json for the project."
const VERSION_RANGE_REASON =
	"The project asks for a range of versions, and Carl couldn’t read a packages.lock.json for it."
const STALE_LOCK_REASON = "packages.lock.json is out of date for this package, so the installed version is unknown."

// the reasons for a line or a file that says too little
const UNREADABLE_VERSION_REASON = "Carl couldn’t read the version of this package from the project files."
const UNREADABLE_NAME_REASON = "Carl couldn’t read which package this line adds."
const UNREAD_LINES_REASON = "Carl couldn’t read the rest of this file."
const UNREAD_MANIFEST_REASON = "Carl doesn’t read the packages of this file. He reads the packages that NuGet restores."

/**
 * Reads the packages that each .NET project ships. A tool of the build and the packages of a test project are left out.
 * A package with no known version leaves a gap.
 */
export function readDotnetDependencies({
	files: snapshotFiles,
	packageManifests,
}: ReadDotnetDependenciesOptions): DotnetDependencies {
	// a manifest that a later read lists again replaces its earlier entry
	const buildFiles = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "dotnetBuildFile")
	const buildFilesByPath = new Map(buildFiles.map((buildFile) => [buildFile.path, buildFile]))
	const dotnetDependencies: DotnetDependencies = {
		dependencies: new Map(),
		skippedPackagesByFolder: new Map(),
		lockedFrameworksByFolder: new Map(),
		packageCoverageGaps: listUnreadManifestGaps(snapshotFiles, buildFilesByPath),
	}

	// read each project that can ship
	const workBudget: WorkBudget = { remainingSteps: MAX_READ_STEPS }
	const readWorkspace = createDotnetWorkspaceReader(snapshotFiles, packageManifests)
	const isFromOtherSource = createOtherSourceCheck(snapshotFiles, workBudget)
	const packageNames = new Map<string, string>()
	for (const projectFile of buildFilesByPath.values().filter((buildFile) => isShippedProject(buildFile.path))) {
		addProjectDependencies(dotnetDependencies, {
			files: snapshotFiles,
			buildFilesByPath,
			projectFile,
			workBudget,
			packageNames,
			isFromOtherSource,
			dotnetWorkspace: readWorkspace(projectFile.path),
		})

		// stop once the work or the list reaches its limit
		if (isLimitReached(dotnetDependencies, workBudget)) {
			dotnetDependencies.packageCoverageGaps.push({
				filePath: projectFile.path,
				packageCoverageReason: ROW_LIMIT_REASON,
			})
			break
		}
	}

	// let each package find the packages of its whole solution
	joinSolutionPackages(dotnetDependencies.dependencies)
	return dotnetDependencies
}

function isLimitReached(
	{ dependencies: packageDependencies, packageCoverageGaps }: DotnetDependencies,
	{ remainingSteps }: WorkBudget,
): boolean {
	return packageDependencies.size + packageCoverageGaps.length >= MAX_LISTED_ROWS || remainingSteps <= 0
}

// give each package a lookup of the packages of its solution
function joinSolutionPackages(packageDependencies: Map<string, PackageDependency>): void {
	const dependenciesByBuildFolder = Map.groupBy(packageDependencies.values(), ({ buildRootFolder }) => buildRootFolder)
	for (const solutionDependencies of dependenciesByBuildFolder.values()) {
		// group the packages of the solution by name
		const dependenciesByName = Map.groupBy(solutionDependencies, ({ packageName }) => packageName.toLowerCase())
		const findSolutionPackages = (packageName: string): PackageDependency[] =>
			dependenciesByName.get(packageName.toLowerCase()) ?? []

		// every project of the solution shares the one lookup
		for (const solutionDependency of solutionDependencies) {
			solutionDependency.findSolutionPackages = findSolutionPackages
		}
	}
}

// a project that is named as a test ships nothing
function isShippedProject(projectPath: string): boolean {
	return isDotnetProject(projectPath) && !isDotnetTest(projectPath)
}

// name the project files that do not parse and the package files of other tools
function listUnreadManifestGaps(
	snapshotFiles: Map<string, string>,
	buildFilesByPath: Map<string, DotnetBuildFile>,
): PackageCoverageGap[] {
	const projectGaps = [...snapshotFiles]
		.filter(([filePath, fileText]) => fileText && isShippedProject(filePath) && !buildFilesByPath.has(filePath))
		.map(([filePath]) => ({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON }))
	const otherManifestPaths = [...snapshotFiles.keys()].filter(isUnreadDotnetManifest)
	if (!otherManifestPaths.length) {
		return projectGaps
	}

	// list the folders with C# code in them or below them
	const csharpPaths = [...snapshotFiles.keys()].filter(isCsharpPath)
	const csharpFolders = listFoldersAbove(csharpPaths.map((filePath) => posix.dirname(filePath)))

	// the package file of another tool counts in such a folder. Unity keeps its file one folder down
	const otherGaps = otherManifestPaths
		.filter((filePath) => {
			const isUnityFile = posix.basename(filePath) === "manifest.json"
			return csharpFolders.has(posix.dirname(isUnityFile ? posix.dirname(filePath) : filePath))
		})
		.map((filePath) => ({ filePath, packageCoverageReason: UNREAD_MANIFEST_REASON }))
	return [...projectGaps, ...otherGaps]
}

type ProjectOptions = {
	files: Map<string, string>
	buildFilesByPath: ReadonlyMap<string, DotnetBuildFile>
	projectFile: DotnetBuildFile
	workBudget: WorkBudget
	// how the snapshot first writes the name of each package. NuGet reads a name in any letter case
	packageNames: Map<string, string>
	isFromOtherSource: OtherSourceCheck
	dotnetWorkspace: DotnetWorkspace
}

function addProjectDependencies(dotnetDependencies: DotnetDependencies, projectOptions: ProjectOptions): void {
	const { files: snapshotFiles, buildFilesByPath, projectFile, workBudget } = projectOptions

	// an older project lists its packages in a file beside it
	const configPath = posix.join(posix.dirname(projectFile.path), "packages.config")
	const configParts = buildFilesByPath.has(configPath) ? [{ path: configPath }] : []
	const buildFileParts = [...projectFile.buildFileParts, ...configParts]

	// name each build file whose rows end too early. a project that the source reader's limit leaves out has no parts
	const buildFilePaths = new Set([projectFile.path, ...buildFileParts.map((buildFilePart) => buildFilePart.path)])
	const projectGaps = [...buildFilePaths].flatMap((filePath) => {
		const unreadLine = buildFilesByPath.get(filePath)?.firstUnreadLine
		return unreadLine
			? toDeclarationGap({ declaredAt: { filePath, line: unreadLine }, packageCoverageReason: UNREAD_LINES_REASON })
			: []
	})

	// read the lock one time for all frameworks of the project
	const lockPath = toDotnetLockPath(projectFile.path)
	const lockText = snapshotFiles.get(lockPath)
	const lockedFrameworks = lockText
		? readNugetLock({ lockPath, lockText, workBudget, packageCoverageGaps: projectGaps })
		: undefined
	if (lockedFrameworks) {
		dotnetDependencies.lockedFrameworksByFolder.set(posix.dirname(projectFile.path), lockedFrameworks)
	}

	// add the packages that each framework ships. a test project ships none, so its gaps don't count
	let hasShippedFramework = false
	for (const frameworkPackages of evaluateDotnetProject({
		projectFile: { ...projectFile, buildFileParts },
		buildFilesByPath,
		workBudget,
	})) {
		// the packages of a framework are not complete if the work ran out
		if (isLimitReached(dotnetDependencies, workBudget)) {
			break
		}

		// add them for each framework of an app or a library
		if (!frameworkPackages.isTestProject) {
			hasShippedFramework = true
			addFrameworkDependencies(dotnetDependencies, { ...projectOptions, frameworkPackages, lockedFrameworks })
		}
	}
	appendItems(dotnetDependencies.packageCoverageGaps, hasShippedFramework ? projectGaps : [])
}

type FrameworkOptions = ProjectOptions & {
	frameworkPackages: FrameworkPackages
	// the frameworks of the project's lock, or undefined if the project has no lock that can be read
	lockedFrameworks: LockedFramework[] | undefined
}

function addFrameworkDependencies(
	dotnetDependencies: DotnetDependencies,
	{
		frameworkPackages,
		lockedFrameworks,
		workBudget,
		packageNames,
		isFromOtherSource,
		projectFile,
		dotnetWorkspace,
	}: FrameworkOptions,
): void {
	// a crafted lock can hold very many frameworks, and the search below reads each of them
	const { dependencies: packageDependencies, skippedPackagesByFolder, packageCoverageGaps } = dotnetDependencies
	const { projectPackages, unnamedPackageLines } = frameworkPackages
	const searchSteps = (lockedFrameworks?.length ?? 0) * LOCKED_FRAMEWORK_STEPS
	spendSteps(workBudget, projectPackages.length * PACKAGE_STEPS + searchSteps)

	// name each item whose package is not known
	for (const declaredAt of unnamedPackageLines.slice(0, MAX_LISTED_ROWS)) {
		packageCoverageGaps.push(toDeclarationGap({ declaredAt, packageCoverageReason: UNREADABLE_NAME_REASON }))
	}

	// the names of frameworks reach a Fix Prompt, so one that is no name of .NET is left out
	const lockedFramework = lockedFrameworks && findLockedFramework(lockedFrameworks, frameworkPackages.frameworkName)
	const frameworkName = frameworkPackages.frameworkName ?? lockedFramework?.frameworkName ?? ""
	const isKnownFramework = !!toDotnetFramework(frameworkName)
	const { sdkVersion, ...workspaceFacts } = dotnetWorkspace
	const workspaceFolder = posix.dirname(projectFile.path)
	for (const projectPackage of projectPackages) {
		// one spelling joins the rows of a package across projects
		const { packageName: declaredPackageName } = projectPackage
		const packageName = packageNames.getOrInsert(declaredPackageName.toLowerCase(), declaredPackageName)

		// name what keeps a package from being compared
		const versionDecision = isFromOtherSource(workspaceFolder, packageName)
			? { declaredAt: projectPackage.declaredAt, packageCoverageReason: OTHER_SOURCE_REASON }
			: decideVersion(projectPackage, { lockedFramework, hasNugetLock: !!lockedFrameworks })

		// a decision can miss the package's source once no work is left
		if (isLimitReached(dotnetDependencies, workBudget)) {
			return
		}
		if ("packageCoverageReason" in versionDecision) {
			skippedPackagesByFolder.getOrInsertComputed(workspaceFolder, () => new Set()).add(packageName.toLowerCase())
			packageCoverageGaps.push(toDeclarationGap({ packageName, ...versionDecision }))
			continue
		}

		// another framework or another project of the folder can have the same version
		const workspaceKey = toWorkspacePackageKey({ ecosystem: "nuget", workspace: workspaceFolder, packageName })
		const packageDependency = packageDependencies.getOrInsertComputed(
			`${workspaceKey}:${versionDecision.packageVersion}`,
			() => ({
				ecosystem: "nuget",
				packageName,
				declaredPackageName,
				installedPackageVersion: versionDecision.packageVersion,
				packageCallSites: [],
				declarationPath: versionDecision.declaredAt.filePath,
				declarationLine: versionDecision.declaredAt.line,
				workspace: workspaceFolder,
				...workspaceFacts,
				dotnetProject: {
					targetFrameworks: [],
					hasNugetLock: !!lockedFrameworks,
					areVersionsPinned: frameworkPackages.areVersionsPinned || undefined,
					sdkVersion,
				},
				// a NuGet package has no Node runtime and no peers. nothing here proves that the package is public
				node: null,
				packageManager: "nuget",
				peers: {},
				hasPublicPackageArchive: false,
			}),
		)
		if (isKnownFramework && !packageDependency.dotnetProject?.targetFrameworks.includes(frameworkName)) {
			packageDependency.dotnetProject?.targetFrameworks.push(frameworkName)
		}
	}
}

// the installed version or the reason that it is unknown, with the line that decides it
type VersionDecision = { declaredAt: BuildFileLine } & ({ packageVersion: string } | { packageCoverageReason: string })

type DecideVersionOptions = { lockedFramework: LockedFramework | undefined; hasNugetLock: boolean }

function decideVersion(
	{ packageName, versions: writtenVersions, declaredAt }: ProjectPackage,
	{ lockedFramework, hasNugetLock }: DecideVersionOptions,
): VersionDecision {
	const [firstVersion, otherVersion] = writtenVersions
	const decidedAt = firstVersion ?? declaredAt

	// NuGet follows its lock unless the project asks for other versions than it did when the lock was written. a version
	// that the project files leave open can't be compared, so the lock counts
	const lockedPackage = lockedFramework?.packagesByName.get(packageName.toLowerCase())
	const { requested: requestedRange = "", resolved: resolvedVersion = "" } = lockedPackage?.isDirectPackage
		? lockedPackage
		: {}
	const requestedVersion = writtenVersions.find(({ text: versionText = "" }) =>
		isSameNugetRange(versionText, requestedRange),
	)
	const areVersionsKnown =
		writtenVersions.length > 0 && writtenVersions.every(({ text: versionText = "" }) => isNugetRange(versionText))
	if (isNugetVersion(resolvedVersion) && (requestedVersion || !areVersionsKnown)) {
		return { declaredAt: requestedVersion ?? decidedAt, packageVersion: resolvedVersion }
	}

	// name what leaves the version open
	if (!firstVersion) {
		return { declaredAt, packageCoverageReason: MISSING_VERSION_REASON }
	}

	// more than one possible version comes from a condition
	if (otherVersion) {
		return { declaredAt: decidedAt, packageCoverageReason: UNDECIDED_CONDITION_REASON }
	}
	if (!areVersionsKnown) {
		return { declaredAt: decidedAt, packageCoverageReason: UNREADABLE_VERSION_REASON }
	}

	// without a lock NuGet installs the lowest version that fits
	const packageVersion = toLowestNugetVersion(firstVersion.text ?? "")
	return packageVersion
		? { declaredAt: decidedAt, packageVersion }
		: { declaredAt: decidedAt, packageCoverageReason: hasNugetLock ? STALE_LOCK_REASON : VERSION_RANGE_REASON }
}
