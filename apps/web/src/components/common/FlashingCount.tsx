import { cn } from "@carlnotes/nightshift/classNames"
import { useEffect, useRef, useState } from "react"

/**
 * Shows a count after its label, as in "Visitors: 12", with the number highlighted. The number flashes once each time
 * the count changes after its first value, and stays still for someone who prefers reduced motion.
 */
export function FlashingCount({ label, count }: { label: string; count: number }) {
	// each change after the first value gives the number a new key, which replays the flash
	const flashKey = useFlashKey(count)
	return (
		<span>
			<span className="font-display">{label}:</span>{" "}
			<span
				key={flashKey}
				className={cn(
					"text-foreground inline-block min-w-[1.5em] rounded-full px-1.5 text-center font-semibold tabular-nums",
					flashKey > 0 && "animate-count-flash",
				)}
			>
				{count.toLocaleString()}
			</span>
		</span>
	)
}

/**
 * Returns a key that starts at 0 and grows by one each time a value changes after its first. An element keyed on it,
 * with animate-count-flash once it is over 0, flashes once on each change.
 */
export function useFlashKey(value: unknown): number {
	// the value shown last, and the key that replays the flash
	const shownValue = useRef(value)
	const [flashKey, setFlashKey] = useState(0)
	useEffect(() => {
		if (shownValue.current !== value) {
			shownValue.current = value
			setFlashKey((currentFlashKey) => currentFlashKey + 1)
		}
	}, [value])
	return flashKey
}
