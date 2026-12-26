// read the list of public gems whose constants and methods the source reader knows. the list says which gems each one
// brings in and which gems Ruby ships. bun run gem:contents writes the list
import { gems as gemRows, shippedGems } from "./gemDependencies.json"

/** A gem that another gem brings in. Rails, for example, needs each of its parts at the version of Rails itself. */
export type BroughtInGem = { gemName: string; isExactVersion: boolean }

// the sign before a gem that is needed at the same version as the gem that brings it in, as in =actionpack
const EXACT_VERSION_MARK = "="

// a row holds a gem's name and then the names of the gems that it brings in
const neededNamesByGem = new Map(gemRows.map(([gemName = "", ...neededGemNames]) => [gemName, neededGemNames]))
const shippedGemNames = new Set(shippedGems)

/**
 * Checks whether RubyGems.org lists a gem and the source reader knows its constants and methods, so a use of the gem
 * can be found.
 */
export function isListedGem(gemName: string): boolean {
	return neededNamesByGem.has(gemName)
}

/**
 * Checks whether Ruby ships a gem, such as json. A project uses it with no line in a Gemfile.
 */
export function isShippedGem(gemName: string): boolean {
	return shippedGemNames.has(gemName)
}

/**
 * Lists the gems that the newest release of a gem brings in.
 */
export function listBroughtInGems(gemName: string): BroughtInGem[] {
	return (neededNamesByGem.get(gemName) ?? []).map((neededGemName) => ({
		gemName: neededGemName.replace(EXACT_VERSION_MARK, ""),
		isExactVersion: neededGemName.startsWith(EXACT_VERSION_MARK),
	}))
}
