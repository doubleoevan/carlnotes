import { useEffect, useRef, useState } from "react"

/**
 * Returns a key that starts at 0 and grows by one each time a value changes after its first. An element keyed on it,
 * with animate-count-flash once it is over 0, flashes once on each change.
 */
export function useFlashKey(displayedValue: unknown): number {
	// Remember the value shown last and replay its flash only when it changes.
	const previousValue = useRef(displayedValue)
	const [flashKey, setFlashKey] = useState(0)
	// Advance once for each new value after mount.
	useEffect(() => {
		if (previousValue.current !== displayedValue) {
			previousValue.current = displayedValue
			setFlashKey((currentFlashKey) => currentFlashKey + 1)
		}
	}, [displayedValue])
	return flashKey
}
