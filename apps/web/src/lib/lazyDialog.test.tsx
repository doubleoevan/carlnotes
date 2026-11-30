import { expect, mock, test } from "bun:test"
import { act } from "react"
import { renderTestHook, waitForHook } from "./hookTestHarness"
import { lazyDialog } from "./lazyDialog"

test("a confirmation can be cancelled when its dialog chunk fails", async () => {
	const onClose = mock(() => {})
	const load = mock(async () => {
		throw new Error("Unavailable chunk")
	})
	const { Dialog } = lazyDialog(load)
	const harness = await renderTestHook(
		() => null,
		() => <Dialog onClose={onClose} />,
	)
	try {
		await waitForHook(() => harness.container.textContent?.includes("Try again") === true)
		const cancel = [...harness.container.querySelectorAll("button")].find((button) => button.textContent === "Cancel")
		expect(cancel).toBeDefined()
		await act(async () => cancel?.click())
		expect(onClose).toHaveBeenCalledTimes(1)
		expect(load).toHaveBeenCalledTimes(1)
	} finally {
		await harness.close()
	}
})
