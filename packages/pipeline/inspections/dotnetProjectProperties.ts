// read the properties of a .NET project as one target framework sees them, in the order in which MSBuild reads the build
// files, and put their values into conditions and texts
import { posix } from "node:path"
import type { DotnetBuildFile } from "@carlnotes/contracts/sourceReaderManifests"
import { toDotnetFramework } from "./dotnetFrameworks"
import { evaluateMsbuildCondition } from "./msbuildConditions"
import { expandMsbuildText } from "./msbuildExpressions"
import { spendSteps, type WorkBudget } from "./workBudget"

/** A line of a build file. */
export type BuildFileLine = { filePath: string; line: number }

/** A text that the build files can give a version or a property, with the line that writes it. Undefined is unknown. */
export type PossibleText = BuildFileLine & { text: string | undefined }

/** A project with the build files of its repository and the work that is left for all projects. */
export type DotnetProjectScope = {
	projectFile: DotnetBuildFile
	buildFilesByPath: ReadonlyMap<string, DotnetBuildFile>
	workBudget: WorkBudget
}

/** A project as one target framework sees it. */
export type FrameworkScope = DotnetProjectScope & {
	// the framework, if the build sets it from outside because the project has several
	outerFrameworkName?: string
	// each property by its lower-case name
	propertyTexts: Map<string, PossibleText[]>
	// whether the properties are read, so that a package item sees their last values
	arePropertiesRead: boolean
}

// how many texts of one property or version are kept. two different ones already leave it undecided
const MAX_POSSIBLE_TEXTS = 8

// how many characters of a repeated value, of a text with an expression and of a condition take one step. a condition is
// read character by character
const VALUE_LENGTH_OF_STEP = 64
const EXPRESSION_LENGTH_OF_STEP = 8
const CONDITION_LENGTH_OF_STEP = 2
// how many steps each target framework takes even with no row
const FRAMEWORK_STEPS = 10

// the properties that MSBuild, the SDK or the machine sets. the build files don't hold their values
const OUTSIDE_PROPERTY_PATTERN =
	/^(?:msbuild\w*|configuration|platform|os|outputtype|assemblyname|rootnamespace|solution\w*|runtimeidentifiers?|visualstudioversion|targetframework(?:identifier|version|moniker)|targetplatform\w*|bundlednet\w*|netcoresdk\w*|usingmicrosoftnetsdk\w*)$/

/**
 * Reads every property of the project in the order of the build. The build sets the framework from outside if the project
 * has several.
 */
export function readProjectProperties(projectScope: DotnetProjectScope, outerFrameworkName?: string): FrameworkScope {
	spendSteps(projectScope.workBudget, FRAMEWORK_STEPS)
	const propertyTexts: FrameworkScope["propertyTexts"] = new Map()
	const frameworkScope: FrameworkScope = {
		...projectScope,
		outerFrameworkName,
		propertyTexts,
		arePropertiesRead: false,
	}
	if (outerFrameworkName) {
		propertyTexts.set("targetframework", [
			{ text: outerFrameworkName, filePath: projectScope.projectFile.path, line: 1 },
		])
	}

	for (const {
		name: writtenName,
		value: writtenValue,
		condition: rowCondition,
		filePath,
		line: rowLine,
	} of listBuildFileRows(frameworkScope, (buildFile) => buildFile.properties)) {
		// a framework that the build sets from outside wins over the files
		const propertyName = writtenName.toLowerCase()
		const isConditionMet = isRowConditionMet(frameworkScope, rowCondition)
		if (isConditionMet === false || (outerFrameworkName && propertyName === "targetframework")) {
			continue
		}

		// a property that stays undecided can keep what it had. one that nothing has set yet is empty
		const possibleTexts = isConditionMet
			? []
			: (propertyTexts.get(propertyName) ?? [{ text: "", filePath, line: rowLine }])

		// add each text that the row can give it
		propertyTexts.set(propertyName, possibleTexts)
		addPossibleTexts(possibleTexts, listPossibleTexts(frameworkScope, writtenValue, { filePath, line: rowLine }))
	}
	frameworkScope.arePropertiesRead = true
	return frameworkScope
}

/**
 * Checks whether a setting can be on. A condition that stays undecided can leave it on or off.
 */
export function canSettingBeOn({ propertyTexts }: FrameworkScope, propertyName: string): boolean {
	const possibleTexts = propertyTexts.get(propertyName.toLowerCase()) ?? []
	return possibleTexts.some((possibleText) => possibleText.text?.toLowerCase() === "true")
}

/**
 * Lists the frameworks that a property names. A condition that stays undecided can add to them.
 */
export function listFrameworkNames(frameworkScope: FrameworkScope, propertyName: string): string[] {
	const possibleTexts = frameworkScope.propertyTexts.get(propertyName.toLowerCase()) ?? []
	const frameworkNames = possibleTexts.flatMap(({ text: listText = "" }) =>
		listText.split(";").map((listedName) => listedName.trim()),
	)
	return [...new Set(frameworkNames.filter((frameworkName) => !!frameworkName))]
}

/**
 * Finds the framework of a project with one. An older project names the version of .NET Framework, such as v4.7.2.
 */
export function findOnlyFrameworkName(frameworkScope: FrameworkScope): string | undefined {
	const [frameworkName] = listFrameworkNames(frameworkScope, "TargetFramework")
	const [, versionText] = listFrameworkNames(frameworkScope, "TargetFrameworkVersion")[0]?.match(/^v([\d.]+)$/i) ?? []
	return frameworkName ?? (versionText && `net${versionText.replaceAll(".", "")}`)
}

/**
 * Lists the rows of the project's build files in the order of the build, until no work is left.
 */
export function* listBuildFileRows<Row extends { line: number }>(
	{ projectFile, buildFilesByPath, workBudget }: FrameworkScope,
	toBuildFileRows: (buildFile: DotnetBuildFile) => Row[],
): Generator<Row & BuildFileLine> {
	for (const { path: filePath, firstLine = 1, lastLine = Number.POSITIVE_INFINITY } of projectFile.buildFileParts) {
		const buildFile = buildFilesByPath.get(filePath)
		for (const buildFileRow of buildFile ? toBuildFileRows(buildFile) : []) {
			if (!spendSteps(workBudget, 1)) {
				return
			}

			// an import stands between two parts of its file
			if (buildFileRow.line >= firstLine && buildFileRow.line <= lastLine) {
				yield { ...buildFileRow, filePath }
			}
		}
	}
}

/**
 * Decides a row's condition. A row with none always counts, and an empty one could not be read.
 */
export function isRowConditionMet(
	frameworkScope: FrameworkScope,
	conditionText: string | undefined,
): boolean | undefined {
	if (conditionText === undefined) {
		return true
	}

	// leave the condition open once no work is left
	const canReadCondition =
		conditionText && spendSteps(frameworkScope.workBudget, conditionText.length / CONDITION_LENGTH_OF_STEP)
	return canReadCondition
		? evaluateMsbuildCondition(conditionText, (propertyName) => readProjectProperty(frameworkScope, propertyName))
		: undefined
}

/**
 * Puts the values of the properties into a text. An expression takes work by the length of the text.
 */
export function expandProjectText(frameworkScope: FrameworkScope, writtenText: string): string | undefined {
	const expressionSteps = writtenText.includes("$(") ? writtenText.length / EXPRESSION_LENGTH_OF_STEP : 0
	return spendSteps(frameworkScope.workBudget, expressionSteps)
		? expandMsbuildText(writtenText, (propertyName) => readProjectProperty(frameworkScope, propertyName))
		: undefined
}

/**
 * Lists what a written text can be. A text that is one property has the lines that set this property.
 */
export function listPossibleTexts(
	frameworkScope: FrameworkScope,
	writtenText: string,
	writtenAt: BuildFileLine,
): PossibleText[] {
	const [, propertyName = ""] = writtenText.match(/^\s*\$\(([\w-]+)\)\s*$/) ?? []
	const propertyTexts = frameworkScope.propertyTexts.get(propertyName.toLowerCase())
	return propertyTexts ?? [{ ...writtenAt, text: expandProjectText(frameworkScope, writtenText)?.trim() }]
}

/**
 * Adds the texts that are not listed yet, up to the limit.
 */
export function addPossibleTexts(possibleTexts: PossibleText[], addedTexts: PossibleText[]): void {
	for (const addedText of addedTexts) {
		const isListedText = possibleTexts.some((possibleText) => possibleText.text === addedText.text)
		if (!isListedText && possibleTexts.length < MAX_POSSIBLE_TEXTS) {
			possibleTexts.push(addedText)
		}
	}
}

/**
 * Reads the value of a property. A property that nothing sets is empty, unless something outside the files sets it.
 */
export function readProjectProperty(frameworkScope: FrameworkScope, propertyName: string): string | undefined {
	const { projectFile, propertyTexts, workBudget, arePropertiesRead } = frameworkScope
	const lowerCaseName = propertyName.toLowerCase()
	const possibleTexts = propertyTexts.get(lowerCaseName)
	const [firstPossibleText, otherPossibleText] = possibleTexts ?? []

	// a repeated value takes work by its length
	if (!spendSteps(workBudget, 1 + (firstPossibleText?.text?.length ?? 0) / VALUE_LENGTH_OF_STEP)) {
		return undefined
	}
	if (possibleTexts) {
		return otherPossibleText ? undefined : firstPossibleText?.text
	}

	// the project's path gives its name and its folder. the family of the framework is known once the properties are read
	if (lowerCaseName === "targetframeworkidentifier" && arePropertiesRead) {
		return toDotnetFramework(findOnlyFrameworkName(frameworkScope) ?? "")?.family
	}
	const isSetOutside = OUTSIDE_PROPERTY_PATTERN.test(lowerCaseName)
	return readPathProperty(projectFile.path, lowerCaseName) ?? (isSetOutside ? undefined : "")
}

// read a property that follows from the path of the project. a full path starts at the repository here, which is enough
// for a condition that looks for a folder in it
function readPathProperty(projectPath: string, lowerCaseName: string): string | undefined {
	const { name: projectName, base: projectFileName, dir: projectFolder } = posix.parse(`/${projectPath}`)
	const pathProperties = new Map([
		["msbuildprojectname", projectName],
		["msbuildprojectfile", projectFileName],
		["msbuildprojectdirectory", projectFolder],
		["msbuildprojectfullpath", `/${projectPath}`],
	])
	return pathProperties.get(lowerCaseName)
}
