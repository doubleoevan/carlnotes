import type { ComponentType } from "react"
import { useFlashKey } from "../hooks/useFlashKey"

export type FlashingCountElements = {
	Display: ComponentType<{ label: string; formattedCount: string; flashKey: number }>
}

/**
 * Format a live count and signal each change after the first value.
 */
export function FlashingCount({
	label,
	count,
	elements: { Display },
}: {
	label: string
	count: number
	elements: FlashingCountElements
}) {
	const flashKey = useFlashKey(count)
	return <Display label={label} formattedCount={count.toLocaleString()} flashKey={flashKey} />
}
