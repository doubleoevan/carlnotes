// check the two lists of public gems: which names of a row stay, and how the lists are written
import { expect, test } from "bun:test"
import { keepWrittenNames, type LoadedGem, toGemContentsText, toGemDependenciesText } from "./gemContentsTable"
import { OWNERSHIP_SIGNS } from "./gemDeclarations"

const GEM_DEPENDENCIES = { shippedGems: ["json", "logger"], gems: [] }

test("a row keeps the names that the gem still writes", () => {
	const kettleFiles = new Map([
		["lib/kettle.rb", "module Kettle\n  class Spout; end\n  def boils?; end\n  callback :pour\nend\n"],
		["lib/kettle/spout.rb", "# a spout"],
	])
	const gemContents = {
		constants: ["Kettle", "Kettle::Lid", "Kettle::Spout", "Stove::Spout"],
		requirePaths: ["kettle", "kettle/lid", "kettle/spout"],
		methods: ["after_pour", "boils?", "whistles"],
	}
	const gemFiles = {
		gemName: "kettle",
		gemVersion: "2.0.0",
		neededGems: [],
		requireFolders: ["lib/"],
		rubyFiles: kettleFiles,
	}

	// the gem puts after_pour together from its parts
	expect(keepWrittenNames(gemContents, gemFiles)).toEqual({
		constants: ["Kettle", "Kettle::Spout"],
		requirePaths: ["kettle", "kettle/spout"],
		methods: ["after_pour", "boils?"],
		templateMethods: [],
	})
})

test("the list of names has one gem on each line and no empty list", () => {
	const loadedGems = toLoadedGems([
		toLoadedGem("teapot", { listedContents: { methods: ["pours"] } }),
		toLoadedGem("kettle-core", { constants: ["Kettle"], requirePaths: ["kettle/core"] }),
		toLoadedGem("kettle", { constants: ["Kettle"], neededGemNames: ["kettle-core"], listedContents: {} }),
		toLoadedGem("empty"),
	])
	expect(toGemContentsText({ loadedGems, shippedGems: GEM_DEPENDENCIES.shippedGems, rubyConstants: new Set() })).toBe(
		[
			"{",
			'"kettle-core":{"constants":["Kettle"],"requirePaths":["kettle/core"]},',
			'"teapot":{"methods":["pours"]}',
			"}",
			"",
		].join("\n"),
	)
})

test("the list of needs marks the gems that a gem needs in its own version", () => {
	const railsGem = toLoadedGem("rails")
	railsGem.neededGems.push(
		{ gemName: "bundler", versionRequirements: [">= 1.15.0"] },
		{ gemName: "activerecord", versionRequirements: ["= 1.0.0"] },
		{ gemName: "json", versionRequirements: ["= 2.0.0"] },
	)
	const gemDependenciesText = toGemDependenciesText(toLoadedGems([railsGem, toLoadedGem("bundler")]), GEM_DEPENDENCIES)
	expect(JSON.parse(gemDependenciesText)).toEqual({
		shippedGems: ["json", "logger"],
		gems: [["bundler"], ["rails", "=activerecord", "bundler", "json"]],
	})
	expect(gemDependenciesText.split("\n").slice(2, 5)).toEqual([
		'\t"gems": [',
		'\t\t["bundler"],',
		'\t\t["rails","=activerecord","bundler","json"]',
	])
})

test("the lists in the repository have the form that the script writes", async () => {
	const contentsText = await Bun.file("crates/source-reader/data/gem-contents.json").text()
	const dependenciesText = await Bun.file("packages/pipeline/inspections/gemDependencies.json").text()
	const contentsByGem = JSON.parse(contentsText)
	const { gems: gemRows, shippedGems } = JSON.parse(dependenciesText)
	const loadedGems = toLoadedGems(
		gemRows.map(([gemName, ...neededGemNames]: string[]) => ({
			...toLoadedGem(gemName ?? "", { listedContents: contentsByGem[gemName ?? ""] ?? {} }),
			neededGems: neededGemNames.map((neededGemName) => ({
				gemName: neededGemName.replace("=", ""),
				versionRequirements: neededGemName.startsWith("=") ? ["= 1.0.0"] : [],
			})),
		})),
	)

	// a run that finds the same names and needs changes nothing
	expect(toGemContentsText({ loadedGems, shippedGems, rubyConstants: new Set() }) === contentsText).toBeTrue()
	expect(toGemDependenciesText(loadedGems, { shippedGems, gems: gemRows }) === dependenciesText).toBeTrue()
})

type TestGem = {
	constants?: string[]
	requirePaths?: string[]
	neededGemNames?: string[]
	listedContents?: LoadedGem["listedContents"]
}

function toLoadedGem(
	gemName: string,
	{ constants = [], requirePaths = [], neededGemNames = [], listedContents }: TestGem = {},
): LoadedGem {
	return {
		gemName,
		gemVersion: "1.0.0",
		neededGems: neededGemNames.map((neededGemName) => ({ gemName: neededGemName, versionRequirements: [] })),
		requirePaths,
		listedContents,
		constants: new Map(
			constants.map((constantName) => [
				constantName,
				{ filePath: "lib/kettle.rb", ownershipSign: OWNERSHIP_SIGNS.file, isOpenClass: false, isPlainValue: false },
			]),
		),
	}
}

function toLoadedGems(loadedGems: LoadedGem[]): Map<string, LoadedGem> {
	return new Map(loadedGems.map((loadedGem) => [loadedGem.gemName, loadedGem]))
}
