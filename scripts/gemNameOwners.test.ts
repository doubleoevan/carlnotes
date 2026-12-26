// check which names belong to a gem if other gems write the same ones
import { expect, test } from "bun:test"
import { type DeclaredConstant, OWNERSHIP_SIGNS } from "./gemDeclarations"
import { type ComparedGem, chooseGemNames, type GemNames } from "./gemNameOwners"

const RUBY_CONSTANTS = new Set(["JSON", "Net::HTTP", "String"])

test("a listed name stays with its gem, and a name inside it says nothing new", () => {
	const kettleGem = toGem("kettle", {
		constants: { Kettle: OWNERSHIP_SIGNS.file, "Kettle::Spout": OWNERSHIP_SIGNS.file, Teapot: OWNERSHIP_SIGNS.text },
		requirePaths: ["kettle", "kettle/spout", "teapot"],
		listedNames: { constants: ["Kettle"], requirePaths: ["kettle"] },
	})

	// a review left the teapot out, and only a new gem gets a constant with no file or folder of its name
	expect(chooseNames([kettleGem]).kettle).toEqual({ constants: ["Kettle"], requirePaths: ["kettle", "teapot"] })
	expect(chooseNames([{ ...kettleGem, listedNames: undefined }]).kettle?.constants).toEqual(["Kettle", "Teapot"])
})

test("a gem that opens a class of another gem does not own it", () => {
	const kettleGem = toGem("kettle", {
		constants: {
			Kettle: OWNERSHIP_SIGNS.file,
			"Kettle::Lid": OWNERSHIP_SIGNS.file,
			"Kettle::Base": OWNERSHIP_SIGNS.text,
		},
		requirePaths: ["kettle", "kettle/lid"],
		listedNames: { constants: ["Kettle"], requirePaths: ["kettle"] },
	})
	const whistleGem = toGem("kettle-whistle", {
		constants: {
			Kettle: OWNERSHIP_SIGNS.folder,
			"Kettle::Base": OWNERSHIP_SIGNS.text,
			"Kettle::Lid": OWNERSHIP_SIGNS.file,
			"Kettle::Whistle": OWNERSHIP_SIGNS.file,
			"Kettle::Whistle::Tone": OWNERSHIP_SIGNS.file,
		},
		requirePaths: ["kettle/lid", "kettle/whistle"],
		broughtInNames: ["kettle"],
	})
	expect(chooseNames([whistleGem, kettleGem])["kettle-whistle"]).toEqual({
		constants: ["Kettle::Whistle"],
		requirePaths: ["kettle/whistle"],
	})
})

test.each([
	["a module with a file belongs to the gem", OWNERSHIP_SIGNS.file, false, [], ["Kettle::Tea"]],
	["a module with a folder belongs to the gem", OWNERSHIP_SIGNS.folder, true, [], ["Kettle::Tea"]],
	[
		"a new module in a module of a brought-in gem belongs to the gem",
		OWNERSHIP_SIGNS.text,
		false,
		["kettle"],
		["Kettle::Tea"],
	],
	["a class that could be opened belongs to no gem", OWNERSHIP_SIGNS.text, true, ["kettle"], []],
	["a module in a gem that is not brought in belongs to no gem", OWNERSHIP_SIGNS.text, false, [], []],
])("inside a module of another gem %s", (_, ownershipSign, isOpenClass, broughtInNames, expectedConstants) => {
	const kettleGem = toGem("kettle", { listedNames: { constants: ["Kettle"], requirePaths: [] } })
	const teaGem = toGem("tea-shop", { broughtInNames })
	teaGem.constants.set("Kettle::Tea", toConstant({ ownershipSign, isOpenClass }))
	expect(chooseNames([kettleGem, teaGem])["tea-shop"]?.constants).toEqual(expectedConstants)
})

test("many gems share a module, and each one owns only what it adds", () => {
	const listedGems = ["Storage", "Vision"].map((serviceName) =>
		toGem(`acme-cloud-${serviceName.toLowerCase()}`, {
			listedNames: { constants: [`Acme::Cloud::${serviceName}`], requirePaths: [] },
		}),
	)
	const speechGem = toGem("acme-cloud-speech", {
		constants: {
			Acme: OWNERSHIP_SIGNS.folder,
			"Acme::Cloud": OWNERSHIP_SIGNS.folder,
			"Acme::Cloud::Speech": OWNERSHIP_SIGNS.file,
		},
		requirePaths: ["acme/cloud/speech", "acme/cloud/speech/version"],
	})
	expect(chooseNames([...listedGems, speechGem])["acme-cloud-speech"]).toEqual({
		constants: ["Acme::Cloud::Speech"],
		requirePaths: ["acme/cloud/speech"],
	})
})

test("a fork has the names of the gem that it comes from, up to three gems for a name", () => {
	const kettleNames = { constants: { Kettle: OWNERSHIP_SIGNS.file }, requirePaths: ["kettle"] }
	const listedNames = { constants: ["Kettle"], requirePaths: ["kettle"] }
	const forkNames = ["ab-kettle", "bc-kettle", "cd-kettle"]
	const namesByGem = chooseNames([
		toGem("kettle", { ...kettleNames, listedNames }),
		...forkNames.map((gemName) => toGem(gemName, kettleNames)),
	])
	expect(forkNames.map((gemName) => namesByGem[gemName])).toEqual([
		listedNames,
		listedNames,
		{ constants: [], requirePaths: [] },
	])
})

test("a constant of Ruby belongs only to the gem that Ruby ships", () => {
	const jsonConstants = {
		JSON: OWNERSHIP_SIGNS.file,
		"JSON::Coder": OWNERSHIP_SIGNS.file,
		"JSON::Patch": OWNERSHIP_SIGNS.folder,
	}
	const namesByGem = chooseNames([
		toGem("json", { constants: jsonConstants, isShipped: true }),
		toGem("json-tools", { constants: jsonConstants }),
	])
	expect(namesByGem.json?.constants).toEqual(["JSON"])
	expect(namesByGem["json-tools"]?.constants).toEqual([])
})

test("leaves out values and names that code cannot write", () => {
	const kettleGem = toGem("kettle", {
		constants: { "self::Kettle": OWNERSHIP_SIGNS.file, "org::Kettle": OWNERSHIP_SIGNS.file },
	})
	kettleGem.constants.set("KETTLE_SIZE", toConstant({ ownershipSign: OWNERSHIP_SIGNS.text, isPlainValue: true }))
	expect(chooseNames([kettleGem]).kettle?.constants).toEqual([])
})

test("a file that several gems have belongs to the gem of its name or to none", () => {
	const namesByGem = chooseNames([
		toGem("acme-kettle", { requirePaths: ["acme/kettle", "acme/lid", "version"] }),
		toGem("acme-tools", {
			requirePaths: ["acme/kettle", "acme/lid", "acme/spoon", "version"],
			broughtInNames: ["acme-kettle"],
		}),
	])
	expect(Object.values(namesByGem).map(({ requirePaths }) => requirePaths)).toEqual([["acme/kettle"], ["acme/spoon"]])
})

test("a gem has at most forty names, and a second run changes nothing", () => {
	const cupConstants = Object.fromEntries(
		Array.from({ length: 50 }, (_, cupNumber) => [`Cup${String(cupNumber).padStart(2, "0")}`, OWNERSHIP_SIGNS.file]),
	)
	const firstRunNames = chooseNames([toGem("cups", { constants: cupConstants })]).cups
	expect(firstRunNames?.constants).toHaveLength(40)
	expect(firstRunNames?.constants.at(-1)).toBe("Cup39")
	expect(chooseNames([toGem("cups", { constants: cupConstants, listedNames: firstRunNames })]).cups).toEqual(
		firstRunNames,
	)
})

function chooseNames(comparedGems: ComparedGem[]): Record<string, GemNames> {
	return Object.fromEntries(chooseGemNames(comparedGems, RUBY_CONSTANTS))
}

type TestGem = {
	constants?: Record<string, number>
	requirePaths?: string[]
	broughtInNames?: string[]
	isShipped?: boolean
	listedNames?: GemNames
}

function toGem(
	gemName: string,
	{ constants = {}, requirePaths = [], broughtInNames = [], isShipped = false, listedNames }: TestGem = {},
): ComparedGem {
	return {
		gemName,
		isShipped,
		requirePaths,
		listedNames,
		broughtInNames: new Set(broughtInNames),
		constants: new Map(
			Object.entries(constants).map(([constantName, ownershipSign]) => [constantName, toConstant({ ownershipSign })]),
		),
	}
}

function toConstant(declaredConstant: Partial<DeclaredConstant>): DeclaredConstant {
	return { ownershipSign: 0, isOpenClass: false, isPlainValue: false, ...declaredConstant }
}
