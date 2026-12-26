// work out the packages of a .NET project for each of its target frameworks, in the order in which MSBuild reads the
// build files: every property first and then every package item
import type { DotnetBuildFile } from "@carlnotes/contracts/sourceReaderManifests"
import {
	addPossibleTexts,
	type BuildFileLine,
	canSettingBeOn,
	type DotnetProjectScope,
	expandProjectText,
	type FrameworkScope,
	findOnlyFrameworkName,
	isRowConditionMet,
	listBuildFileRows,
	listFrameworkNames,
	listPossibleTexts,
	type PossibleText,
	readProjectProperties,
	readProjectProperty,
} from "./dotnetProjectProperties"
import { isTestPackage, isTestSdk } from "./dotnetTestProjects"
import { isNugetPackageName } from "./nugetLock"
import { spendSteps } from "./workBudget"

// how many steps a package item takes beside those of its row
const PACKAGE_ROW_STEPS = 4

/** A package that a project declares, as one target framework sees it. */
export type ProjectPackage = {
	packageName: string
	declaredAt: BuildFileLine
	// the versions that the build files can give the package. a condition that stays undecided can leave more than one
	versions: PossibleText[]
}

/** The packages that a project ships for one target framework. */
export type FrameworkPackages = {
	// the framework, or undefined if the build files don't name it
	frameworkName: string | undefined
	isTestProject: boolean
	// whether NuGet holds each package at its central version, even one that another package brings in
	areVersionsPinned: boolean
	projectPackages: ProjectPackage[]
	// the items whose package name needs more than the build files
	unnamedPackageLines: BuildFileLine[]
}

/**
 * Works out the packages that a project declares for each of its target frameworks, with the line that decides each
 * version. A package that never leaves the build, such as an analyzer, is left out.
 */
export function* evaluateDotnetProject(projectScope: DotnetProjectScope): Generator<FrameworkPackages> {
	const outerScope = readProjectProperties(projectScope)
	const targetFrameworkNames = listFrameworkNames(outerScope, "TargetFrameworks")
	if (!targetFrameworkNames.length) {
		yield readFrameworkPackages(outerScope, findOnlyFrameworkName(outerScope))
		return
	}

	// the build reads the files once more for each framework
	for (const frameworkName of targetFrameworkNames) {
		yield readFrameworkPackages(readProjectProperties(projectScope, frameworkName), frameworkName)
	}
}

function readFrameworkPackages(frameworkScope: FrameworkScope, frameworkName: string | undefined): FrameworkPackages {
	const { hasTestPackage, projectPackages, unnamedPackageLines } = readPackages(frameworkScope)

	// the setting decides if the project has it. a test package or a test SDK decides otherwise
	const testSetting = readProjectProperty(frameworkScope, "IsTestProject")?.toLowerCase()
	const hasTestRunner = hasTestPackage || isTestSdk(frameworkScope.projectFile.sdk ?? "")
	const isTestProject = testSetting === "true" || (testSetting !== "false" && hasTestRunner)
	const areVersionsPinned =
		canSettingBeOn(frameworkScope, "ManagePackageVersionsCentrally") &&
		canSettingBeOn(frameworkScope, "CentralPackageTransitivePinningEnabled")
	return { frameworkName, isTestProject, areVersionsPinned, projectPackages, unnamedPackageLines }
}

// a package item while its rows are read. a reference can override the central version. an item is certain once a row
// with a met condition adds it
type PackageItem = ProjectPackage & {
	overrideVersions: PossibleText[]
	hasPrivateAssets: boolean
	isCertainlyAdded: boolean
}
type PackageRow = DotnetBuildFile["packages"][number] & BuildFileLine

type PackageReadResult = Pick<FrameworkPackages, "projectPackages" | "unnamedPackageLines"> & {
	// whether the project certainly has the package of a test runner. a package with an undecided condition does not turn
	// the project into a test project
	hasTestPackage: boolean
}

// read every package item of the project in the order of the build
function readPackages(frameworkScope: FrameworkScope): PackageReadResult {
	const packageReferences = new Map<string, PackageItem>()
	const centralVersions = new Map<string, PackageItem>()
	const unnamedPackageLines: BuildFileLine[] = []
	for (const packageRow of listBuildFileRows(frameworkScope, (buildFile) => buildFile.packages)) {
		// a global reference is a tool of the build for every project
		const isConditionMet = isRowConditionMet(frameworkScope, packageRow.condition)
		if (isConditionMet === false || packageRow.itemKind === "globalPackageReference") {
			continue
		}

		// stop once no work is left
		if (!spendSteps(frameworkScope.workBudget, PACKAGE_ROW_STEPS)) {
			break
		}

		// a name can hold a property too
		const isReference = packageRow.itemKind === "packageReference"
		const packageName = expandProjectText(frameworkScope, packageRow.packageName)?.trim()

		// keep a named item with the others of its kind. only a reference with no known name is worth a gap
		if (packageName && isNugetPackageName(packageName)) {
			const packageItems = isReference ? packageReferences : centralVersions
			applyPackageRow({ frameworkScope, packageItems, packageRow, packageName, isConditionMet: !!isConditionMet })
		} else if (isReference && packageRow.action === "include") {
			unnamedPackageLines.push({ filePath: packageRow.filePath, line: packageRow.line })
		}
	}

	// give each reference its versions
	const hasTestPackage = packageReferences
		.values()
		.some(({ packageName, isCertainlyAdded }) => isCertainlyAdded && isTestPackage(packageName))
	const projectPackages = [...packageReferences.values()]
		.filter(({ hasPrivateAssets }) => !hasPrivateAssets)
		.map(({ packageName, declaredAt, versions: writtenVersions, overrideVersions }) => ({
			packageName,
			declaredAt,
			versions: chooseVersions(frameworkScope, {
				versions: writtenVersions,
				overrideVersions,
				centralVersions: centralVersions.get(packageName.toLowerCase())?.versions,
			}),
		}))
	return { projectPackages, hasTestPackage, unnamedPackageLines }
}

type ApplyPackageRowOptions = {
	frameworkScope: FrameworkScope
	packageItems: Map<string, PackageItem>
	packageRow: PackageRow
	packageName: string
	// false if the row's condition stays undecided
	isConditionMet: boolean
}

function applyPackageRow({
	frameworkScope,
	packageItems,
	packageRow,
	packageName,
	isConditionMet,
}: ApplyPackageRowOptions): void {
	// an item that may stay is kept
	const {
		action: itemAction,
		version: itemVersion,
		versionOverride,
		privateAssets,
		filePath,
		line: rowLine,
	} = packageRow
	const packageKey = packageName.toLowerCase()
	if (itemAction === "remove") {
		if (isConditionMet) {
			packageItems.delete(packageKey)
		}
		return
	}

	// an update changes only a package that the project has already
	const declaredAt = { filePath, line: rowLine }
	const newPackageItem: PackageItem = {
		packageName,
		declaredAt,
		versions: [],
		overrideVersions: [],
		hasPrivateAssets: hasPrivateAssets(privateAssets),
		isCertainlyAdded: false,
	}
	const packageItem = packageItems.get(packageKey) ?? (itemAction === "include" ? newPackageItem : undefined)
	if (!packageItem) {
		return
	}
	packageItems.set(packageKey, packageItem)
	packageItem.isCertainlyAdded ||= isConditionMet && itemAction === "include"

	// add the versions that the row can give. an update that certainly counts replaces what the package had
	const addVersions = (currentVersions: PossibleText[], writtenVersion: string | undefined): PossibleText[] => {
		if (writtenVersion === undefined) {
			return currentVersions
		}
		const changedVersions = isConditionMet && itemAction === "update" ? [] : currentVersions
		addPossibleTexts(changedVersions, listWrittenVersions(frameworkScope, writtenVersion, declaredAt))
		return changedVersions
	}

	// a value that the row leaves out stays as it was
	packageItem.versions = addVersions(packageItem.versions, itemVersion)
	packageItem.overrideVersions = addVersions(packageItem.overrideVersions, versionOverride)
	packageItem.hasPrivateAssets =
		privateAssets !== undefined && isConditionMet ? hasPrivateAssets(privateAssets) : packageItem.hasPrivateAssets
}

// a package whose assets all stay private is an analyzer, a generator or another tool of the build in nearly every project
function hasPrivateAssets(privateAssets = ""): boolean {
	return /(?:^|;)\s*all\s*(?:;|$)/i.test(privateAssets)
}

// list the versions that a written version can be. an empty text means that the version has a condition of its own, so
// the version is unknown
function listWrittenVersions(
	frameworkScope: FrameworkScope,
	writtenVersion: string,
	writtenAt: BuildFileLine,
): PossibleText[] {
	return writtenVersion
		? listPossibleTexts(frameworkScope, writtenVersion, writtenAt)
		: [{ ...writtenAt, text: undefined }]
}

type ChooseVersionsOptions = {
	versions: PossibleText[]
	overrideVersions: PossibleText[]
	centralVersions: PossibleText[] | undefined
}

// with central versions on, an override wins over the central version. a version of the project itself counts only if
// the package has no central version
function chooseVersions(
	frameworkScope: FrameworkScope,
	{ versions: writtenVersions, overrideVersions, centralVersions }: ChooseVersionsOptions,
): PossibleText[] {
	if (!canSettingBeOn(frameworkScope, "ManagePackageVersionsCentrally")) {
		return writtenVersions
	}
	const canOverrideVersion =
		readProjectProperty(frameworkScope, "CentralPackageVersionOverrideEnabled")?.toLowerCase() !== "false"
	return overrideVersions.length && canOverrideVersion ? overrideVersions : (centralVersions ?? writtenVersions)
}
