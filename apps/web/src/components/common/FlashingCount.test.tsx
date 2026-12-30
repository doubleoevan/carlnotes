import { expect, test } from "bun:test"
import { renderTestHook } from "@/lib/hookTestHarness"
import { FlashingCount } from "./FlashingCount"

test("a live count flashes only when the displayed value changes", async () => {
	let visitorCount = 12345
	const countTest = await renderTestHook(
		() => visitorCount,
		(viewerCount) => <FlashingCount label="Visitors" count={viewerCount} />,
	)
	try {
		const initialCountElement = countTest.container.querySelector(".tabular-nums")
		expect(initialCountElement?.textContent).toBe(visitorCount.toLocaleString())
		expect(initialCountElement?.classList.contains("animate-count-flash")).toBe(false)
		await countTest.render()
		expect(countTest.container.querySelector(".tabular-nums")).toBe(initialCountElement)

		visitorCount++
		await countTest.render()
		const updatedCountElement = countTest.container.querySelector(".animate-count-flash")
		expect(updatedCountElement?.textContent).toBe(visitorCount.toLocaleString())
		await countTest.render()
		expect(countTest.container.querySelector(".animate-count-flash")).toBe(updatedCountElement)
	} finally {
		await countTest.close()
	}
})
