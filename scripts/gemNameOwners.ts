// choose the names that tell each gem apart in the list of gems. many gems write into the modules of another gem, so a
// listed name stays with its gem, and a new name goes to a gem only if its files show that the gem owns it
import { toPlainName } from "@carlnotes/pipeline/inspections/packageTagNames"
import { type DeclaredConstant, type GemDeclarations, OWNERSHIP_SIGNS } from "./gemDeclarations"
import { compareText } from "./nugetShippedTypes"

// the first names of a gem find most of its uses, and a name of many gems tells none of them apart
const MAX_GEM_NAMES = 40
const MAX_NAME_OWNERS = 3

// code names a constant whose parts all begin with a capital. self::Base and org::jruby have another form
const CONSTANT_PATTERN = /^[A-Z]\w*(?:::[A-Z]\w*)*$/

/** The names that tell a gem apart. Each one stands for every name inside it. */
export type GemNames = { constants: string[]; requirePaths: string[] }

/** A gem of the list with what its newest release declares. */
export type ComparedGem = GemDeclarations & {
	gemName: string
	// whether Ruby ships the gem
	isShipped: boolean
	// every gem that the gem brings in, those that a brought-in gem needs included
	broughtInNames: Set<string>
	// the listed names that the newest release still writes. a gem that is new to the list has none
	listedNames?: GemNames
}

/**
 * Chooses the names of each gem. A constant of Ruby itself goes only to a gem that Ruby ships.
 */
export function chooseGemNames(comparedGems: ComparedGem[], rubyConstants: Set<string>): Map<string, GemNames> {
	// put a gem behind every gem that it brings in, so that it finds their names taken
	const orderedGems = comparedGems.toSorted(
		(firstGem, secondGem) =>
			firstGem.broughtInNames.size - secondGem.broughtInNames.size || compareText(firstGem.gemName, secondGem.gemName),
	)

	// start from the listed names of all gems
	const constantOwners = createNameOwners({
		nameSeparator: "::",
		comparedGems: orderedGems,
		listWrittenNames: ({ constants }) => constants.keys(),
	})
	const pathOwners = createNameOwners({
		nameSeparator: "/",
		comparedGems: orderedGems,
		listWrittenNames: ({ requirePaths }) => requirePaths,
	})
	for (const { gemName, listedNames } of orderedGems) {
		for (const constantName of listedNames?.constants ?? []) {
			constantOwners.addName(gemName, constantName)
		}

		// add the paths that an app can require
		for (const requirePath of listedNames?.requirePaths ?? []) {
			pathOwners.addName(gemName, requirePath)
		}
	}

	// then give each gem its new names
	return new Map(
		orderedGems.map((comparedGem) => [
			comparedGem.gemName,
			{
				constants: constantOwners.chooseNames({
					comparedGem,
					listedNames: comparedGem.listedNames?.constants ?? [],
					ownsName: (constantName) => ownsConstant({ comparedGem, constantName, constantOwners, rubyConstants }),
				}),
				requirePaths: pathOwners.chooseNames({
					comparedGem,
					listedNames: comparedGem.listedNames?.requirePaths ?? [],
					ownsName: (requirePath) => ownsRequirePath({ comparedGem, requirePath, pathOwners }),
				}),
			},
		]),
	)
}

type OwnsConstantOptions = {
	comparedGem: ComparedGem
	constantName: string
	constantOwners: NameOwners
	rubyConstants: Set<string>
}

function ownsConstant({ comparedGem, constantName, constantOwners, rubyConstants }: OwnsConstantOptions): boolean {
	const declaredConstant = comparedGem.constants.get(constantName)
	if (!declaredConstant || declaredConstant.isPlainValue || !CONSTANT_PATTERN.test(constantName)) {
		return false
	}

	// Ruby has its own constants with no gem installed
	const hasConstantFile = declaredConstant.ownershipSign === OWNERSHIP_SIGNS.file
	if (rubyConstants.has(constantName)) {
		return comparedGem.isShipped && hasConstantFile
	}
	const knownOwners = constantOwners.findOwners(constantName)
	if (knownOwners.size) {
		return hasConstantFile && isFork(comparedGem, knownOwners)
	}

	// a constant belongs to the owner of the module around it if that gem writes it too, unless only this gem has a file
	// for it
	const outerOwners = constantOwners.findOuterOwners(constantName)
	const outerSigns = constantOwners
		.listWritingGems(constantName)
		.filter(({ gemName }) => outerOwners.has(gemName))
		.map(({ constants }) => constants.get(constantName)?.ownershipSign)
	if (outerSigns.length && (!hasConstantFile || outerSigns.includes(OWNERSHIP_SIGNS.file))) {
		return false
	}

	// Ruby's modules and those of many gems, such as Google::Cloud, need a file for each constant
	const isInRuby = rubyConstants.has(constantName.split("::")[0] ?? "")
	if (hasConstantFile || isInRuby || constantOwners.hasInnerOwners(constantName)) {
		return hasConstantFile
	}
	return outerOwners.size
		? isPartOfGem({ declaredConstant, comparedGem, outerOwners })
		: isModuleOfGem({ declaredConstant, comparedGem, writingGems: constantOwners.listWritingGems(constantName) })
}

type GemConstant = { declaredConstant: DeclaredConstant; comparedGem: ComparedGem }

// a constant in the module of another gem needs a folder with its name, or it is new in a module of a gem that this gem
// brings in
function isPartOfGem({
	declaredConstant: { ownershipSign, isOpenClass },
	comparedGem: { broughtInNames },
	outerOwners,
}: GemConstant & { outerOwners: Set<string> }): boolean {
	return ownershipSign === OWNERSHIP_SIGNS.folder || (!isOpenClass && !outerOwners.isDisjointFrom(broughtInNames))
}

// a constant outside every module belongs to the only gem that writes it. if the gem has a row in the list, the
// constant also needs a folder with its name, because an earlier run left it out of the row on purpose
function isModuleOfGem({
	declaredConstant: { ownershipSign },
	comparedGem: { listedNames },
	writingGems,
}: GemConstant & { writingGems: ComparedGem[] }): boolean {
	return writingGems.length === 1 && (ownershipSign === OWNERSHIP_SIGNS.folder || !listedNames)
}

// many gems have a file such as version.rb, so a path belongs to the only gem with the file or to the gem of its name
function ownsRequirePath({
	comparedGem,
	requirePath,
	pathOwners,
}: {
	comparedGem: ComparedGem
	requirePath: string
	pathOwners: NameOwners
}): boolean {
	const knownOwners = pathOwners.findOwners(requirePath)
	if (knownOwners.size) {
		return isFork(comparedGem, knownOwners)
	}

	// the name of google/apis/gmail_v1 is that of google-apis-gmail_v1
	return (
		pathOwners.listWritingGems(requirePath).length === 1 ||
		toPlainName(requirePath) === toPlainName(comparedGem.gemName)
	)
}

// a fork has the same files as the gem that it comes from, and it does not bring that gem in. a listed gem has every name
// that it shares in its row
function isFork({ broughtInNames, listedNames }: ComparedGem, nameOwners: Set<string>): boolean {
	return !listedNames && nameOwners.size < MAX_NAME_OWNERS && nameOwners.isDisjointFrom(broughtInNames)
}

type NameOwners = {
	addName: (gemName: string, ownedName: string) => void
	findOwners: (ownedName: string) => Set<string>
	// finds the owners of the nearest name around a name
	findOuterOwners: (ownedName: string) => Set<string>
	hasInnerOwners: (ownedName: string) => boolean
	listWritingGems: (writtenName: string) => ComparedGem[]
	// adds new names to the listed names of a gem
	chooseNames: (chooseOptions: ChooseNamesOptions) => string[]
}

type ChooseNamesOptions = {
	comparedGem: ComparedGem
	listedNames: string[]
	ownsName: (writtenName: string) => boolean
}

type CreateNameOwnersOptions = {
	nameSeparator: string
	comparedGems: ComparedGem[]
	listWrittenNames: (comparedGem: ComparedGem) => Iterable<string>
}

// keep which gems own each name of one kind and which gems write it
function createNameOwners({ nameSeparator, comparedGems, listWrittenNames }: CreateNameOwnersOptions): NameOwners {
	const gemsByWrittenName = new Map<string, ComparedGem[]>()
	for (const comparedGem of comparedGems) {
		for (const writtenName of new Set(listWrittenNames(comparedGem))) {
			gemsByWrittenName.getOrInsertComputed(writtenName, () => []).push(comparedGem)
		}
	}

	// list the names around a name, the nearest one first
	const listOuterNames = (ownedName: string): string[] => {
		const nameParts = ownedName.split(nameSeparator)
		return nameParts.slice(1).map((_, partIndex) => nameParts.slice(0, -1 - partIndex).join(nameSeparator))
	}

	// a name with an owner is also known to each name around it
	const ownersByName = new Map<string, Set<string>>()
	const namesWithInnerOwners = new Set<string>()
	const addName: NameOwners["addName"] = (gemName, ownedName) => {
		ownersByName.getOrInsertComputed(ownedName, () => new Set()).add(gemName)
		for (const outerName of listOuterNames(ownedName)) {
			namesWithInnerOwners.add(outerName)
		}
	}

	// a name with no owner has an empty set
	const findOwners = (ownedName = ""): Set<string> => ownersByName.get(ownedName) ?? new Set()

	// go from the shortest name to the longest, because a name stands for every name inside it
	const chooseNames: NameOwners["chooseNames"] = ({ comparedGem, listedNames, ownsName }) => {
		const gemNames = [...listedNames]
		const writtenNames = [...listWrittenNames(comparedGem)].toSorted(
			(firstName, secondName) =>
				firstName.split(nameSeparator).length - secondName.split(nameSeparator).length ||
				compareText(firstName, secondName),
		)

		// add each name that no name of the gem stands for. a row that lists the parts of a module leaves the module out
		for (const writtenName of writtenNames) {
			const isListed =
				[writtenName, ...listOuterNames(writtenName)].some((ownedName) => gemNames.includes(ownedName)) ||
				gemNames.some((ownedName) => ownedName.startsWith(`${writtenName}${nameSeparator}`))

			// the next gem finds the name taken
			if (gemNames.length < MAX_GEM_NAMES && !isListed && ownsName(writtenName)) {
				gemNames.push(writtenName)
				addName(comparedGem.gemName, writtenName)
			}
		}

		// the list has the names in the order of the alphabet
		return gemNames.toSorted(compareText)
	}

	// return what the rules ask about a name
	return {
		addName,
		findOwners,
		findOuterOwners: (ownedName) =>
			findOwners(listOuterNames(ownedName).find((outerName) => ownersByName.has(outerName))),
		hasInnerOwners: (ownedName) => namesWithInnerOwners.has(ownedName),
		listWritingGems: (writtenName) => gemsByWrittenName.get(writtenName) ?? [],
		chooseNames,
	}
}
