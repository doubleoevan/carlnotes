import {
	type FlashingCountElements,
	FlashingCount as SharedFlashingCount,
} from "@carlnotes/core/components/FlashingCount"
import { cn } from "@carlnotes/nightshift/classNames"

/**
 * Shows a count after its label, as in "Visitors: 12", with the number highlighted. The number flashes once each time
 * the count changes after its first value, and stays still for someone who prefers reduced motion.
 */
export function FlashingCount({ label, count }: { label: string; count: number }) {
	return <SharedFlashingCount label={label} count={count} elements={COUNT_ELEMENTS} />
}

const COUNT_ELEMENTS: FlashingCountElements = {
	Display: ({ label, formattedCount, flashKey }) => (
		<span>
			<span className="font-display">{label}:</span>{" "}
			<span
				key={flashKey}
				className={cn(
					"text-foreground inline-block min-w-[1.5em] rounded-full px-1.5 text-center font-semibold tabular-nums",
					flashKey > 0 && "animate-count-flash",
				)}
			>
				{formattedCount}
			</span>
		</span>
	),
}
