import { useStableCallback } from "@carlnotes/core/hooks/useStableCallback"
import { useEffect } from "react"
import { useIsVisible } from "@/hooks/useIsVisible"

/**
 * Renders the end of a scrolling list and asks for more items once it scrolls into view.
 */
export function ListEnd({ onEndReached }: { onEndReached: () => void }) {
	const { ref, isVisible } = useIsVisible<HTMLDivElement>("0px")
	const handleEndReached = useStableCallback(onEndReached)
	useEffect(() => {
		if (isVisible) {
			handleEndReached()
		}
	}, [isVisible, handleEndReached])
	return <div ref={ref} aria-hidden="true" className="h-px" />
}
