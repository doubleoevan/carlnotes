// check which constants and require paths a gem's files declare, and how surely the gem owns each constant
import { expect, test } from "bun:test"
import { OWNERSHIP_SIGNS, readGemDeclarations } from "./gemDeclarations"

test("lists types, values and autoloaded constants with the names around them", async () => {
	const { constants } = await readGemDeclarations(
		toGemFiles("acme-kettle", {
			"lib/acme/kettle.rb": `module Acme
  module Kettle
    VERSION = "1.0.0"
    Entry = Struct.new(:size)
    Lid = Entry
    autoload :Spout, "acme/kettle/spout"
    autoload "Filter", "acme/kettle/filter"
    class Error < StandardError; end
    class Base
      size = 1
    end
  end
  class ::Teapot; end
end
class Acme::Cup; end
module Tray; end; module Shelf
  Slot = Struct.new(:cup)
end
`,
		}),
	)
	const plainValues = [...constants]
		.filter(([, { isPlainValue }]) => isPlainValue)
		.map(([constantName]) => constantName)
	expect([...constants.keys()].toSorted()).toEqual([
		"Acme",
		"Acme::Cup",
		"Acme::Kettle",
		"Acme::Kettle::Base",
		"Acme::Kettle::Entry",
		"Acme::Kettle::Error",
		"Acme::Kettle::Filter",
		"Acme::Kettle::Lid",
		"Acme::Kettle::Spout",
		"Acme::Kettle::VERSION",
		"Shelf",
		"Shelf::Slot",
		"Teapot",
		"Tray",
	])
	expect(plainValues).toEqual(["Acme::Kettle::VERSION"])

	// a class with no parent class can open the class of another gem, and so can a constant that is loaded later
	const openClassNames = [...constants]
		.filter(([, { isOpenClass }]) => isOpenClass)
		.map(([constantName]) => constantName)
	expect(openClassNames.toSorted()).toEqual([
		"Acme::Cup",
		"Acme::Kettle::Base",
		"Acme::Kettle::Filter",
		"Acme::Kettle::Spout",
		"Teapot",
	])
})

test.each([
	["a file with the whole name", "acme-kettle", "lib/tea/pot.rb", "Tea::Pot", OWNERSHIP_SIGNS.file],
	["a gem with the whole name", "tea-pot", "lib/kettle/base.rb", "Tea::Pot", OWNERSHIP_SIGNS.file],
	["a gem with the name and its language", "tea_pot-ruby", "lib/kettle/base.rb", "Tea::Pot", OWNERSHIP_SIGNS.file],
	["a model of a Rails engine", "acme-kettle", "app/models/concerns/tea/pot.rb", "Tea::Pot", OWNERSHIP_SIGNS.file],
	["a folder with the whole name", "acme-kettle", "lib/tea/pot/base.rb", "Tea::Pot", OWNERSHIP_SIGNS.folder],
	["the main file of the gem", "acme-kettle", "lib/acme/kettle.rb", "Tea::Pot", OWNERSHIP_SIGNS.folder],
	["a file with the last part of the name", "acme-kettle", "lib/kettle/pot.rb", "Tea::Pot", OWNERSHIP_SIGNS.folder],
	["another file", "acme-kettle", "lib/kettle/base.rb", "Tea::Pot", OWNERSHIP_SIGNS.text],
])("%s says how surely the gem owns a constant", async (_, gemName, filePath, constantName, ownershipSign) => {
	const { constants } = await readGemDeclarations(toGemFiles(gemName, { [filePath]: `module ${constantName}; end\n` }))
	expect(constants.get(constantName)?.ownershipSign).toBe(ownershipSign)
})

test("a gem is not named after another listed gem", async () => {
	const { constants } = await readGemDeclarations(
		toGemFiles("rspec-rails", { "lib/rspec/rails.rb": "module RSpec\n  module Rails; end\nend\n" }),
	)
	expect([...constants].map(([constantName, { ownershipSign }]) => [constantName, ownershipSign])).toEqual([
		["RSpec", OWNERSHIP_SIGNS.folder],
		["RSpec::Rails", OWNERSHIP_SIGNS.file],
	])
})

test("keeps the file that says most about a constant", async () => {
	const { constants } = await readGemDeclarations(
		toGemFiles("acme-kettle", {
			"lib/kettle/base.rb": "class Tea::Pot; end\n",
			"lib/tea/pot.rb": "class Tea::Pot < Base; end\n",
			"lib/tea/version.rb": "class Tea::Pot; end\n",
		}),
	)
	expect(constants.get("Tea::Pot")).toEqual({
		ownershipSign: OWNERSHIP_SIGNS.file,
		isOpenClass: false,
		isPlainValue: false,
	})
})

test("leaves out files that an app does not load", async () => {
	const { constants, requirePaths } = await readGemDeclarations(
		toGemFiles("acme-kettle", {
			"lib/kettle.rb": "module Kettle; end\n",
			"lib/generators/kettle/install_generator.rb": "class InstallGenerator; end\n",
			"lib/kettle/vendor/json.rb": "module JSON; end\n",
			"lib/kettle/test/boiling_test.rb": "class BoilingTest; end\n",
			"app/models/cup.rb": "class Cup; end\n",
		}),
	)
	expect([...constants.keys()].toSorted()).toEqual(["Cup", "Kettle"])
	expect(requirePaths).toEqual(["kettle"])
})

test("a library can have the name of a test folder", async () => {
	const { constants, requirePaths } = await readGemDeclarations(
		toGemFiles("test-unit", { "lib/test/unit.rb": "module Test\n  module Unit; end\nend\n" }),
	)
	expect([...constants.keys()]).toEqual(["Test", "Test::Unit"])
	expect(requirePaths).toEqual(["test/unit"])
})

test("lists the path of a file from each folder that finds it", async () => {
	const gemFiles = toGemFiles("acme-kettle", { "lib/acme/lid.rb": "class Lid; end\n", "kettle.rb": "" })
	const { requirePaths } = await readGemDeclarations({ ...gemFiles, requireFolders: ["", "lib/", "lib/acme/"] })
	expect(requirePaths).toEqual(["lib/acme/lid", "acme/lid", "lid", "kettle"])
})

function toGemFiles(gemName: string, rubyFiles: Record<string, string>): Parameters<typeof readGemDeclarations>[0] {
	return {
		gemName,
		gemVersion: "1.0.0",
		neededGems: [],
		requireFolders: ["lib/"],
		rubyFiles: new Map(Object.entries(rubyFiles)),
	}
}
