import { expect, test } from "bun:test"
import { usageReason } from "./packageChangeText"

// a call of a class that has many members
const toCallSite = (memberIndex: number): Parameters<typeof usageReason>[2][number] => ({
	filePath: "src/Kitchen.cs",
	symbolName: "Kettle",
	line: memberIndex,
	api: `Kettle.Boil${memberIndex}`,
})

test("a reason names each API once, the first 20 of them at most, and counts every call", () => {
	expect(usageReason("Acme.Kettle", "2.0.0", [toCallSite(1), toCallSite(1), toCallSite(2)])).toBe(
		"Acme.Kettle 2.0.0 changes Kettle.Boil1, Kettle.Boil2 at 3 call sites.",
	)
	const manyCallSites = Array.from({ length: 50 }, (_, memberIndex) => toCallSite(memberIndex))
	expect(usageReason("Acme.Kettle", "2.0.0", manyCallSites)).toEndWith(
		"Kettle.Boil18, Kettle.Boil19 and 30 more at 50 call sites.",
	)
})
