import { expect, test } from "bun:test"
import { readInventoryPages, readProviderPage } from "./inspectionInventory"

test("pagination preserves unknown effort separately from explicit lack of support", async () => {
	const pages = [
		{
			data: [{ id: "m1" }, { id: "m2", capabilities: { effort: { supported: false } } }],
			last_id: "m2",
			has_more: true,
		},
		{ data: [{ id: "m3", capabilities: { effort: { high: { supported: true }, xhigh: { supported: false } } } }] },
	]
	const models = await readInventoryPages(async (cursor) => readProviderPage(pages[cursor === "m2" ? 1 : 0]))
	expect(models).toEqual([
		{ id: "m1", efforts: null },
		{ id: "m2", efforts: [] },
		{ id: "m3", efforts: ["high"] },
	])
})
test("stalled inventory cursors never yield a partial choice", async () => {
	expect(() => readProviderPage({ data: [], has_more: true })).toThrow()
	await expect(readInventoryPages(async () => ({ models: [], next: "a" }))).rejects.toThrow()
})
