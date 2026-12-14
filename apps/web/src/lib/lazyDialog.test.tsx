// lazy dialog tests: the frame shows the loading and failed states, Cancel closes, and Try again loads the dialog again.
// the dialog frame portals through Radix, which renders nothing under this harness, so these tests pass their own frame
// or the in-place one, and the dialog frame's stories show its states
import { expect, mock, test } from "bun:test"
import { act, type ReactElement, useEffect, useRef } from "react"
import { InlineLazyDialogFrame, type LazyDialogFrameProps } from "@/components/common/LazyDialogFrame"
import { renderTestHook, waitForHook } from "./hookTestHarness"
import { lazyDialog } from "./lazyDialog"

// a frame that names the state it was given
function StateFrame({ isFailed }: LazyDialogFrameProps) {
	return <p>{isFailed ? "Failed frame" : "Loading frame"}</p>
}

/**
 * Returns the button with this text in the container.
 */
function findButton(container: HTMLElement, text: string): HTMLButtonElement | undefined {
	return [...container.querySelectorAll("button")].find((button) => button.textContent === text)
}

// a load that has not finished shows the frame's loading state, and a failed one its failed state
test("a dialog shows its frame while it loads and after its load fails", async () => {
	const loading = lazyDialog(() => new Promise<() => null>(() => undefined), { Frame: StateFrame })
	const failing = lazyDialog(
		async (): Promise<() => null> => {
			throw new Error("Unavailable chunk")
		},
		{ Frame: StateFrame },
	)
	const harness = await renderTestHook(
		() => null,
		() => (
			<>
				<loading.Dialog />
				<failing.Dialog />
			</>
		),
	)
	try {
		await waitForHook(() => harness.container.textContent?.includes("Failed frame") === true)
		expect(harness.container.textContent).toContain("Loading frame")
	} finally {
		await harness.close()
	}
})

// a failed load can be cancelled
test("a confirmation can be cancelled when its dialog chunk fails", async () => {
	const onClose = mock(() => {})
	const load = mock(async () => {
		throw new Error("Unavailable chunk")
	})
	const { Dialog } = lazyDialog(load, { Frame: InlineLazyDialogFrame })
	const harness = await renderTestHook(
		() => null,
		() => <Dialog onClose={onClose} />,
	)
	try {
		await waitForHook(() => findButton(harness.container, "Try again") !== undefined)
		await act(async () => findButton(harness.container, "Cancel")?.click())
		expect(onClose).toHaveBeenCalledTimes(1)
		expect(load).toHaveBeenCalledTimes(1)
	} finally {
		await harness.close()
	}
})

// Try again loads the dialog again, and the dialog replaces the frame once it loads
test("Try again loads the dialog again and shows it", async () => {
	let isLoadFailing = true
	const load = mock(async () => {
		if (isLoadFailing) {
			throw new Error("Unavailable chunk")
		}
		return () => <p>Loaded dialog</p>
	})
	const { Dialog } = lazyDialog(load, { Frame: InlineLazyDialogFrame })
	const harness = await renderTestHook(
		() => null,
		() => <Dialog onClose={() => undefined} />,
	)
	try {
		// the first load fails, and the second, after Try again, shows the dialog
		await waitForHook(() => findButton(harness.container, "Try again") !== undefined)
		isLoadFailing = false
		await act(async () => findButton(harness.container, "Try again")?.click())
		await waitForHook(() => harness.container.textContent?.includes("Loaded dialog") === true)
		expect(load).toHaveBeenCalledTimes(2)
		expect(findButton(harness.container, "Try again")).toBeUndefined()
	} finally {
		await harness.close()
	}
})

// a frame that takes focus and gives it back to the opener a tick after it unmounts, as Radix's focus scope does
function FocusFrame(_props: LazyDialogFrameProps) {
	const buttonRef = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null
		buttonRef.current?.focus()
		return () => {
			setTimeout(() => opener?.focus(), 0)
		}
	}, [])
	return (
		<button ref={buttonRef} type="button">
			Frame button
		</button>
	)
}

// the dialog opens only once the frame has given focus back, so the opener is what the dialog returns focus to
test("a loaded dialog opens after the frame gives focus back to the opener", async () => {
	// a dialog that records the focused element as it first renders, which the dialog primitive returns focus to
	let dialogOpenerText: string | null | undefined
	function LoadedDialog() {
		dialogOpenerText ??= document.activeElement?.textContent
		return <p>Loaded dialog</p>
	}
	const loadedDialog = Promise.withResolvers<() => ReactElement>()
	const { Dialog } = lazyDialog(() => loadedDialog.promise, { Frame: FocusFrame })

	// the opener, and the dialog beside it once it opens
	let isOpen = false
	const harness = await renderTestHook(
		() => isOpen,
		(isDialogOpen) => (
			<>
				<button type="button">Opener</button>
				{isDialogOpen && <Dialog />}
			</>
		),
	)
	try {
		// focus the opener and open the dialog. the frame takes focus while the code loads
		findButton(harness.container, "Opener")?.focus()
		isOpen = true
		await harness.render()
		expect(document.activeElement?.textContent).toBe("Frame button")

		// the code loads, the frame gives focus back, and the dialog opens with the opener focused
		await act(async () => loadedDialog.resolve(LoadedDialog))
		await waitForHook(() => harness.container.textContent?.includes("Loaded dialog") === true)
		expect(dialogOpenerText).toBe("Opener")
	} finally {
		await harness.close()
	}
})
