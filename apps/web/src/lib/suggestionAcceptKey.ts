// the key that accepts a suggestion in an empty field: a chat box's suggested reply, or the url field's
// https://github.com/
import type { KeyboardEvent } from "react"

/**
 * Whether the key press is Right Arrow with no modifier, outside an input method composition.
 */
export function isSuggestionAcceptKey(keyPress: KeyboardEvent): boolean {
	const { key, shiftKey, altKey, ctrlKey, metaKey, nativeEvent } = keyPress
	return key === "ArrowRight" && !shiftKey && !altKey && !ctrlKey && !metaKey && !nativeEvent.isComposing
}
