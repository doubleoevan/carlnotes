// bring the two lists of public gems up to date with RubyGems.org. run it with the names of more gems to add them, as in
// bun run gem:contents pagy. it reads the gems' files with the built source reader and runs no code of a gem
import { PackageRegistryError } from "@carlnotes/pipeline/inspections/packageRegistryFetch"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import {
	type GemContents,
	type GemDependencies,
	keepWrittenNames,
	type LoadedGem,
	toGemContentsText,
	toGemDependenciesText,
} from "./gemContentsTable"
import { readGemDeclarations } from "./gemDeclarations"
import { readGemFiles } from "./gemFile"

// the lists and the names of Ruby's own constants, from the repo root that the script runs in
const GEM_CONTENTS_PATH = "crates/source-reader/data/gem-contents.json"
const GEM_DEPENDENCIES_PATH = "packages/pipeline/inspections/gemDependencies.json"
const RUBY_CONSTANTS_PATH = "crates/source-reader/rules/ruby/platformNames.yml"

// how many gems the script reads side by side
const MAX_CONCURRENT_READS = 8

const listedContents: Record<string, GemContents> = await Bun.file(GEM_CONTENTS_PATH).json()
const gemDependencies: GemDependencies = await Bun.file(GEM_DEPENDENCIES_PATH).json()
const { platformClasses } = Bun.YAML.parse(await Bun.file(RUBY_CONSTANTS_PATH).text()) as { platformClasses: string[] }

const listedGemNames = gemDependencies.gems.flatMap(([gemName = ""]) => gemName)
const loadedGems = new Map<string, LoadedGem>()
const missingGemNames = new Set<string>()
const unreadFiles: string[] = []

// read the listed gems and the added ones, and then every gem that they bring in
let nextGemNames = new Set([...listedGemNames, ...process.argv.slice(2)])
while (nextGemNames.size) {
	console.log(`read ${loadedGems.size} gems, and ${nextGemNames.size} are next`)
	await runWithConcurrency([...nextGemNames], MAX_CONCURRENT_READS, loadGem)
	nextGemNames = listUnreadGemNames()
}

// write both lists from the same releases
const { shippedGems } = gemDependencies
const contentsText = toGemContentsText({ loadedGems, shippedGems, rubyConstants: new Set(platformClasses) })
await Bun.write(GEM_CONTENTS_PATH, contentsText)
await Bun.write(GEM_DEPENDENCIES_PATH, toGemDependenciesText(loadedGems, gemDependencies))
console.log(`wrote ${loadedGems.size} gems to ${GEM_CONTENTS_PATH} and ${GEM_DEPENDENCIES_PATH}`)
console.log(`RubyGems.org has no release of ${missingGemNames.size} gems: ${[...missingGemNames].join(", ") || "none"}`)
console.log(`the source reader left out ${unreadFiles.length} files: ${unreadFiles.join(", ") || "none"}`)

async function loadGem(gemName: string): Promise<void> {
	// go on without a gem that RubyGems.org no longer has, and end the run for any other failure
	const gemFiles = await readGemFiles(gemName).catch((gemError) => {
		if (gemError instanceof PackageRegistryError && gemError.status === 404) {
			return undefined
		}
		throw new Error(`${gemName} cannot be read`, { cause: gemError })
	})

	// a gem whose releases were all taken back has none either
	if (!gemFiles) {
		missingGemNames.add(gemName)
		return
	}

	// keep the files that the source reader left out, because a new gem lacks their names
	const { unreadPaths, ...gemDeclarations } = await readGemDeclarations(gemFiles)
	unreadFiles.push(...unreadPaths.map((unreadPath) => `${gemName}/${unreadPath}`))

	// a gem with a row in either list is no new gem
	const { gemVersion, neededGems } = gemFiles
	const gemContents = listedContents[gemName] ?? (listedGemNames.includes(gemName) ? {} : undefined)
	loadedGems.set(gemName, {
		...gemDeclarations,
		gemName,
		gemVersion,
		neededGems,
		listedContents: gemContents && keepWrittenNames(gemContents, gemFiles),
	})
}

function listUnreadGemNames(): Set<string> {
	const neededGemNames = [...loadedGems.values()].flatMap(({ neededGems }) => neededGems.map(({ gemName }) => gemName))
	return new Set(
		neededGemNames.filter((neededGemName) => !loadedGems.has(neededGemName) && !missingGemNames.has(neededGemName)),
	)
}
