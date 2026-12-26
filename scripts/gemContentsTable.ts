// write the two lists of public gems: the names that tell each gem apart, for the source reader, and the gems that each
// one brings in, for the pipeline
import type { NeededGem } from "@carlnotes/pipeline/inspections/gemfileLock"
import type { GemDeclarations } from "./gemDeclarations"
import type { GemFiles } from "./gemFile"
import { chooseGemNames } from "./gemNameOwners"
import { compareText } from "./nugetShippedTypes"

/**
 * The row of a gem in the list of names. The methods for a class body and for a template come from a review of public
 * apps.
 */
export type GemContents = {
	constants?: string[]
	requirePaths?: string[]
	methods?: string[]
	templateMethods?: string[]
}

/** What the lists keep of a gem's newest release. */
export type LoadedGem = GemDeclarations & {
	gemName: string
	gemVersion: string
	neededGems: NeededGem[]
	// what the release still writes of the gem's row. a gem that is new to the list has no row
	listedContents?: GemContents
}

/** The list of the gems that each gem brings in. */
export type GemDependencies = { shippedGems: string[]; gems: string[][] }

/**
 * Keeps the names of a gem's row that its newest release still writes.
 */
export function keepWrittenNames(
	{ constants = [], requirePaths = [], methods = [], templateMethods = [] }: GemContents,
	{ rubyFiles, requireFolders }: GemFiles,
): GemContents {
	const writtenWords = new Set([...rubyFiles.values()].flatMap((fileText) => fileText.match(/\w+/g) ?? []))
	const isWrittenMethod = (methodName: string): boolean => {
		// a gem can put a name together, as Rails does with after_ and save
		const methodWord = methodName.replace(/\W$/, "")
		return writtenWords.has(methodWord) || writtenWords.has(methodWord.replace(/^[^_]+_/, ""))
	}
	return {
		constants: constants.filter((constantName) =>
			constantName.split("::").every((namePart) => writtenWords.has(namePart)),
		),
		requirePaths: requirePaths.filter((requirePath) =>
			requireFolders.some((requireFolder) => rubyFiles.has(`${requireFolder}${requirePath}.rb`)),
		),
		methods: methods.filter(isWrittenMethod),
		templateMethods: templateMethods.filter(isWrittenMethod),
	}
}

type ToGemContentsTextOptions = {
	loadedGems: Map<string, LoadedGem>
	shippedGems: string[]
	rubyConstants: Set<string>
}

/**
 * Writes the list of names with one gem on each line, so that a review sees which gems changed.
 */
export function toGemContentsText({ loadedGems, shippedGems, rubyConstants }: ToGemContentsTextOptions): string {
	const namesByGem = chooseGemNames(
		[...loadedGems.values()].map(({ gemName, constants, requirePaths, listedContents }) => ({
			gemName,
			constants,
			requirePaths,
			isShipped: shippedGems.includes(gemName),
			broughtInNames: listBroughtInNames(gemName, loadedGems),
			listedNames: listedContents && { constants: [], requirePaths: [], ...listedContents },
		})),
		rubyConstants,
	)

	// leave out each empty list and each gem with no name
	const gemLines = sortGems(loadedGems).flatMap(({ gemName, listedContents }) => {
		const { methods = [], templateMethods = [] } = listedContents ?? {}
		const filledNameLists = Object.entries({ ...namesByGem.get(gemName), methods, templateMethods }).filter(
			([, gemNames]) => gemNames.length,
		)
		return filledNameLists.length
			? `${JSON.stringify(gemName)}:${JSON.stringify(Object.fromEntries(filledNameLists))}`
			: []
	})
	return `{\n${gemLines.join(",\n")}\n}\n`
}

/**
 * Writes the list of the gems that each gem brings in. A gem with a mark is needed in the version of the gem itself, as
 * Rails needs each of its parts.
 */
export function toGemDependenciesText(loadedGems: Map<string, LoadedGem>, { shippedGems }: GemDependencies): string {
	const gemLines = sortGems(loadedGems).map(({ gemName, gemVersion, neededGems }) => {
		const neededGemNames = neededGems.map(
			({ gemName: neededGemName, versionRequirements }) =>
				`${versionRequirements.join() === `= ${gemVersion}` ? "=" : ""}${neededGemName}`,
		)
		return `\t\t${JSON.stringify([gemName, ...neededGemNames.toSorted(compareText)])}`
	})
	return `{\n\t"shippedGems": ${JSON.stringify(shippedGems)},\n\t"gems": [\n${gemLines.join(",\n")}\n\t]\n}\n`
}

function sortGems(loadedGems: Map<string, LoadedGem>): LoadedGem[] {
	return [...loadedGems.values()].toSorted((firstGem, secondGem) => compareText(firstGem.gemName, secondGem.gemName))
}

function listBroughtInNames(gemName: string, loadedGems: Map<string, LoadedGem>): Set<string> {
	// the loop also reaches the names that it adds, each of them once
	const broughtInNames = new Set([gemName])
	for (const broughtInName of broughtInNames) {
		for (const neededGem of loadedGems.get(broughtInName)?.neededGems ?? []) {
			broughtInNames.add(neededGem.gemName)
		}
	}

	// two gems can need each other
	broughtInNames.delete(gemName)
	return broughtInNames
}
