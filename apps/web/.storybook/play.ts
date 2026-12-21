// what the stories' play functions share: the finds that wait for an element to fade in or a lazy dialog to load, the
// focus a mouse click leaves in a dialog, and the play context's type
import { expect, screen, waitFor } from "storybook/test"

/**
 * The context a story's play function receives, with that story's own args.
 */
export type StoryPlayContext<TStory extends { play?: (...args: never[]) => unknown }> = Parameters<
	NonNullable<TStory["play"]>
>[0]

/**
 * Returns the element the role query finds, once it is visible. A popover, menu, or dialog fades in after the click
 * that opens it.
 */
export async function findVisibleByRole(...findArgs: Parameters<typeof screen.findByRole>): Promise<HTMLElement> {
	return toVisibleElement(await screen.findByRole(...findArgs))
}

/**
 * Returns the element the text query finds, once it is visible, for text inside a popover, menu, or dialog that fades
 * in.
 */
export async function findVisibleByText(...findArgs: Parameters<typeof screen.findByText>): Promise<HTMLElement> {
	return toVisibleElement(await screen.findByText(...findArgs))
}

/**
 * Returns the open dialog once its content has loaded and its fade has ended. A lazy dialog opens as a busy frame,
 * which the dialog replaces once its code loads.
 */
export async function findLoadedDialog(): Promise<HTMLElement> {
	// wait for the loaded dialog, then for its opening fade
	const dialog = await waitFor(
		() => {
			const loadedDialog = screen.getByRole("dialog")
			expect(loadedDialog).not.toHaveAttribute("aria-busy", "true")
			expect(loadedDialog).toBeVisible()
			return loadedDialog
		},
		{ timeout: LAZY_DIALOG_LOAD_TIMEOUT_MS },
	)
	await waitForOpenAnimation(dialog)
	return dialog
}

/**
 * Waits for the element's own animations to end, such as a dialog's opening fade and zoom.
 */
export async function waitForOpenAnimation(element: Element): Promise<void> {
	await Promise.allSettled(element.getAnimations().map(({ finished }) => finished))
}

// how long a lazy dialog's code may take to load in the slower capture container
const LAZY_DIALOG_LOAD_TIMEOUT_MS = 5000

// waits for a found element's fade to end, then returns it
async function toVisibleElement(element: HTMLElement): Promise<HTMLElement> {
	await waitFor(() => expect(element).toBeVisible())
	return element
}

/**
 * Waits for the open dialog to hold the focus, then focuses the same element again without the focus ring, as a mouse
 * click leaves it.
 */
export async function showMouseFocus(): Promise<void> {
	// wait for the dialog to focus an element inside it. a frame without the window's focus, as a docs page's sibling
	// dialog frames leave each other, shows no focus ring to take off
	const dialog = await screen.findByRole("dialog")
	await waitFor(() => expect(!document.hasFocus() || dialog.contains(document.activeElement)).toBe(true))
	if (!document.hasFocus()) {
		return
	}

	// a story frame has no pointer input, so the browser shows the ring as if a key had moved the focus. focus the same
	// element again with the ring off, without scrolling
	const focusedElement = document.activeElement as HTMLElement
	focusedElement.blur()
	focusedElement.focus({ focusVisible: false, preventScroll: true })
}
