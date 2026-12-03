import { expect, test } from "bun:test"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { WordByWordText } from "./WordByWordText"

test("a changed note starts at its first word and finishes with its original spacing", async () => {
	const harness = await renderTestHook(
		() => "First  note here.",
		(text) => <WordByWordText>{text}</WordByWordText>,
	)
	try {
		// Both the visible word and the pending words contribute to the paragraph from the first render.
		expect(harness.container.querySelector("p")?.firstChild?.textContent).toBe("First  ")
		expect(harness.container.textContent).toBe("First  note here.")
		await harness.render(() => "Another note.")
		expect(harness.container.querySelector("p")?.firstChild?.textContent).toBe("Another ")
		await act(() => Bun.sleep(120))
		expect(harness.container.querySelector("span")).toBeNull()
		expect(harness.container.textContent).toBe("Another note.")
	} finally {
		await harness.close()
	}
})
