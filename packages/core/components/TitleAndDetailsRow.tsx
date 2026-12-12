import type { ComponentType, ReactNode } from "react"

// platform adapters keep native controls outside the shared row composition. a row with a press opens something from
// anywhere on it but its own links and buttons
type RowSlot = ComponentType<{ children: ReactNode }>
export type TitleAndDetailsRowElements = {
	Row: ComponentType<{ children: ReactNode; className?: string; onPress?: () => void }>
	Rank: RowSlot
	Body: ComponentType<{ children: ReactNode; hasRank: boolean }>
	Content: RowSlot
	// the title, with the control that sits right after it
	Title: ComponentType<{ children: ReactNode; aside?: ReactNode }>
	Details: RowSlot
}
export type TitleAndDetailsRowProps = {
	className?: string
	rank?: ReactNode
	leading?: ReactNode
	title: ReactNode
	// a control right after the title, such as the icon that opens a Topic's note
	titleAside?: ReactNode
	details: ReactNode
	action?: ReactNode
	onPress?: () => void
}

/**
 * Shares a result row's optional leading control, title with the control beside it, metadata, and trailing action.
 */
export function TitleAndDetailsRow({
	className,
	rank,
	leading,
	title,
	titleAside,
	details,
	action,
	onPress,
	elements: { Row, Rank, Body, Content, Title, Details },
}: TitleAndDetailsRowProps & { elements: TitleAndDetailsRowElements }) {
	return (
		<Row className={className} onPress={onPress}>
			{/* an optional rank precedes the shared row body */}
			{rank != null && <Rank>{rank}</Rank>}
			<Body hasRank={rank != null}>
				{leading}
				<Content>
					<Title aside={titleAside}>{title}</Title>
					<Details>{details}</Details>
				</Content>
				{action}
			</Body>
		</Row>
	)
}

/** Reserves the title and thumbnail line of a Finding at the same breakpoints in either list. */
export function TitleAndDetailsRowSkeletonBody({
	Block,
	Shape,
}: {
	Block: ComponentType<{ children: ReactNode; className: string }>
	Shape: ComponentType<{ className: string }>
}) {
	return (
		<>
			<Block className="flex h-10 flex-col justify-center sm:h-5">
				<Shape className="h-4 w-3/4" />
			</Block>
			<Block className="mt-0.5 flex h-[54px] flex-row items-start gap-1.5 sm:h-8 sm:items-center">
				<Shape className="h-8 w-12 shrink-0 rounded-md" />
				<Shape className="h-3 w-2/5" />
			</Block>
		</>
	)
}
