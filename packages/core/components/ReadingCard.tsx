import { type ComponentType, type ReactNode, useState } from "react"

export type ReadingCardProps = { children: ReactNode }
export type ReadingCardElements = {
	Frame: ComponentType<
		ReadingCardProps & {
			isExpanded: boolean
			onOverflowChange: (hasOverflow: boolean) => void
			onExpand: () => void
		}
	>
	More: ComponentType<{ isExpanded: boolean; onToggle: () => void; moreLabel: string; lessLabel: string }>
}

/**
 * Offer the same controls to readers of long transcripts and Skills.
 */
export function ReadingCard({
	children,
	elements: { Frame, More },
}: ReadingCardProps & { elements: ReadingCardElements }) {
	const [isExpanded, setIsExpanded] = useState(false)
	const [hasOverflow, setHasOverflow] = useState(false)

	return (
		<>
			<Frame isExpanded={isExpanded} onOverflowChange={setHasOverflow} onExpand={() => setIsExpanded(true)}>
				{children}
			</Frame>
			{(hasOverflow || isExpanded) && (
				<More
					isExpanded={isExpanded}
					onToggle={() => setIsExpanded(!isExpanded)}
					moreLabel="read more "
					lessLabel="read less "
				/>
			)}
		</>
	)
}
