// find the constants that a gem declares and the paths that an app can require. many gems open a class of another gem,
// so each constant has a sign of how surely the gem owns it
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { isListedGem } from "@carlnotes/pipeline/inspections/gemDependencies"
import { readInspectionSource } from "@carlnotes/pipeline/inspections/inspectionSourceReader"
import { toPlainName } from "@carlnotes/pipeline/inspections/packageTagNames"
import type { GemFiles } from "./gemFile"

/** The signs that a gem owns a constant: only the constant's text, a folder with its name or a file with its name. */
export const OWNERSHIP_SIGNS = { text: 0, folder: 1, file: 2 } as const

/** A constant of a gem, as the file that says most about it declares it. */
export type DeclaredConstant = {
	ownershipSign: number
	// a class with no parent class can open the class of another gem
	isOpenClass: boolean
	// a constant that holds a value and is written in capitals, such as VERSION
	isPlainValue: boolean
}

/** What a gem's files say about the names that belong to it. */
export type GemDeclarations = {
	constants: Map<string, DeclaredConstant>
	requirePaths: string[]
}

// folders with code that is copied into an app, copied from another gem or run by the gem's own tests. a folder such as
// lib/test holds the library of test-unit
const UNLOADED_FOLDER_PATTERN = /(?:^|\/)(?:generators|templates|vendor)\/|^(?:spec|test)\/|^[^/]+\/.+\/(?:spec|test)\//

// the part of a path that Rails leaves out of a constant's name
const APP_FOLDER_PATTERN = /^app\/[^/]+\/(?:concerns\/)?/

// a constant that gets a value, a constant that Ruby loads on its first use, a type whose name starts at the top, and a
// class that names no parent class
const CONSTANT_VALUE_PATTERN = /^\s*([A-Z]\w*(?:::[A-Z]\w*)*)\s*=(?![=~>])/
const AUTOLOAD_PATTERN = /^\s*autoload[ (]+[:"']([A-Z]\w*)/
const TOP_LEVEL_TYPE_PATTERN = /^\s*(?:class|module)\s+::/
const OPEN_CLASS_PATTERN = /^\s*class\s+[\w:]+\s*(?:[;#]|$)/

// what gems add to the name of their library
const LANGUAGE_NAME_PATTERN = /^(?:ruby[-_]|rb-)|[-_](?:ruby|rb|rails|gem)$/g

/**
 * Reads the names that a gem declares, and lists the files that the source reader could not read.
 */
export async function readGemDeclarations(gemFiles: GemFiles): Promise<GemDeclarations & { unreadPaths: string[] }> {
	const loadedFiles = new Map([...gemFiles.rubyFiles].filter(([filePath]) => !UNLOADED_FOLDER_PATTERN.test(filePath)))
	const { map: repositoryMap, unreadPaths } = await readInspectionSource({
		files: loadedFiles,
		inspectionKind: "performance",
		metrics: {},
	})

	// keep the file that says most about each constant
	const constants: GemDeclarations["constants"] = new Map()
	for (const mapFile of repositoryMap.files) {
		const fileLines = (loadedFiles.get(mapFile.path) ?? "").split("\n")
		for (const [constantName, declaredConstant] of listFileConstants({ gemFiles, mapFile, fileLines })) {
			const knownConstant = constants.get(constantName)
			constants.set(constantName, joinConstants(declaredConstant, knownConstant))
		}
	}

	// list a path for each file that `require` finds
	const requirePaths = listRequirePaths([...loadedFiles.keys()], gemFiles.requireFolders)
	return { constants, requirePaths, unreadPaths }
}

function joinConstants(
	declaredConstant: DeclaredConstant,
	knownConstant: DeclaredConstant | undefined,
): DeclaredConstant {
	if (!knownConstant) {
		return declaredConstant
	}
	const strongerConstant =
		declaredConstant.ownershipSign > knownConstant.ownershipSign ? declaredConstant : knownConstant
	return {
		...strongerConstant,
		isOpenClass: declaredConstant.isOpenClass && knownConstant.isOpenClass,
		isPlainValue: declaredConstant.isPlainValue && knownConstant.isPlainValue,
	}
}

type ListedConstant = [constantName: string, declaredConstant: DeclaredConstant]
type TypeScope = { fullName: string; endLine: number }
type ListFileConstantsOptions = { gemFiles: GemFiles; mapFile: SourceReaderFile; fileLines: string[] }

function listFileConstants({ gemFiles, mapFile, fileLines }: ListFileConstantsOptions): ListedConstant[] {
	const findOwnershipSign = createOwnershipSignFinder(gemFiles, mapFile.path)
	const typesByLine = Map.groupBy(
		mapFile.symbols.filter(({ kind: symbolKind }) => symbolKind === "class" || symbolKind === "module"),
		({ line }) => line,
	)

	// list each constant with its sign
	const listedConstants: ListedConstant[] = []
	const addConstant = (constantName: string, constantForm: ConstantForm): void => {
		const ownershipSign = findOwnershipSign(constantName, constantForm.isOpenClass)
		listedConstants.push([constantName, { ownershipSign, ...constantForm }])
	}

	// go through the lines with the types that are open at each one
	let openScopes: TypeScope[] = []
	for (const [lineIndex, fileLine] of fileLines.entries()) {
		const lineNumber = lineIndex + 1
		openScopes = openScopes.filter(({ endLine }) => endLine >= lineNumber)
		const toFullName = (writtenName: string): string =>
			[openScopes.at(-1)?.fullName, writtenName].filter(Boolean).join("::")

		// a type is written inside the types that are open. one line can also close a type and open the next one
		const typesOnLine = typesByLine.get(lineNumber) ?? []
		for (const { name: typeName, container, endLine } of typesOnLine) {
			const fullName = !container || TOP_LEVEL_TYPE_PATTERN.test(fileLine) ? typeName : toFullName(typeName)
			addConstant(fullName, { isOpenClass: OPEN_CLASS_PATTERN.test(fileLine), isPlainValue: false })
			openScopes.push({ fullName, endLine })
		}

		// a line such as Entry = Struct.new(:name) is a type and has a value
		const constantOnLine = typesOnLine.length ? undefined : readLineConstant(fileLine)
		if (constantOnLine) {
			const { writtenName, ...constantForm } = constantOnLine
			addConstant(toFullName(writtenName), constantForm)
		}
	}
	return listedConstants
}

type ConstantForm = Pick<DeclaredConstant, "isOpenClass" | "isPlainValue">
type LineConstant = ConstantForm & { writtenName: string }

function readLineConstant(fileLine: string): LineConstant | undefined {
	const [, autoloadedName] = fileLine.match(AUTOLOAD_PATTERN) ?? []
	if (autoloadedName) {
		return { writtenName: autoloadedName, isOpenClass: true, isPlainValue: false }
	}

	// a constant with a value names a module if it is not written in capitals
	const [, valueName] = fileLine.match(CONSTANT_VALUE_PATTERN) ?? []
	const isPlainValue = !/[a-z]/.test(valueName?.split("::").at(-1) ?? "")
	return valueName ? { writtenName: valueName, isOpenClass: false, isPlainValue } : undefined
}

function createOwnershipSignFinder(
	{ gemName, requireFolders }: GemFiles,
	filePath: string,
): (constantName: string, isOpenClass: boolean) => number {
	const pathParts = toConstantPath(filePath, requireFolders).split("/")
	const plainPathNames = pathParts.map((_, partIndex) => toPlainName(pathParts.slice(0, partIndex + 1).join("")))
	// rspec-rails is not named after RSpec, because the gem rspec is
	const shortGemName = gemName.replace(LANGUAGE_NAME_PATTERN, "")
	const plainGemNames = [gemName, isListedGem(shortGemName) ? gemName : shortGemName].map(toPlainName)
	return (constantName, isOpenClass) => {
		// the gem or the file has the whole name
		const plainConstantName = toPlainName(constantName)
		const wholeNames = [...plainGemNames, toPlainName(gemName.replace("-sdk-", "-")), plainPathNames.at(-1)]
		if (wholeNames.includes(plainConstantName)) {
			return OWNERSHIP_SIGNS.file
		}
		if (plainPathNames.includes(plainConstantName) || plainGemNames.includes(plainPathNames.at(-1) ?? "")) {
			return OWNERSHIP_SIGNS.folder
		}

		// a folder or the file has the last part of the name. only the file counts for a class that can open the class of
		// another gem
		const [, lastConstantName] = constantName.match(/::([^:]+)$/) ?? []
		const comparedParts = isOpenClass ? pathParts.slice(-1) : pathParts
		return lastConstantName && comparedParts.some((pathPart) => toPlainName(pathPart) === toPlainName(lastConstantName))
			? OWNERSHIP_SIGNS.folder
			: OWNERSHIP_SIGNS.text
	}
}

// return the path that names a file's constant
function toConstantPath(filePath: string, requireFolders: string[]): string {
	const requireFolder = requireFolders
		.toSorted((firstFolder, secondFolder) => secondFolder.length - firstFolder.length)
		.find((possibleFolder) => filePath.startsWith(possibleFolder))
	const loadedFolder = requireFolder ?? filePath.match(APP_FOLDER_PATTERN)?.[0] ?? ""
	return filePath.slice(loadedFolder.length).replace(/\.rb$/, "")
}

// `require` finds a file from each of its folders
function listRequirePaths(filePaths: string[], requireFolders: string[]): string[] {
	return filePaths.flatMap((filePath) =>
		requireFolders
			.filter((requireFolder) => filePath.startsWith(requireFolder))
			.map((requireFolder) => filePath.slice(requireFolder.length).replace(/\.rb$/, "")),
	)
}
