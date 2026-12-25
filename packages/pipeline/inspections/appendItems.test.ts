// check that a list can take more items than one call can have arguments
import { expect, test } from "bun:test"
import { appendItems } from "./appendItems"

test("a million items join a list in their order", () => {
	const itemNumbers = [-1]
	appendItems(itemNumbers, Array(1_000_000).keys())
	expect(itemNumbers.length).toBe(1_000_001)
	expect(itemNumbers.slice(0, 3)).toEqual([-1, 0, 1])
	expect(itemNumbers.at(-1)).toBe(999_999)
})
