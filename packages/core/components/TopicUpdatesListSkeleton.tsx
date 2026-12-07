import type { ComponentType, ReactNode } from "react"
import { TopicUpdatesHeading, type TopicUpdatesListElements } from "./TopicUpdatesList"

// Placeholders use the same shape token, card and rows as the rest of each app.
export type TopicUpdatesSkeletonElements = {
	Block: ComponentType<{ children?: ReactNode; className: string }>
	Shape: ComponentType<{ className: string }>
}

export function TopicUpdatesRecapSkeleton({ Block, Shape }: TopicUpdatesSkeletonElements) {
	return (
		<Block className="mb-4 flex flex-col gap-2 py-1.5">
			<Shape className="h-3.5 w-full" />
			<Shape className="h-3.5 w-2/3" />
		</Block>
	)
}

/** Use the same responsive heading above Carl's note while the updates load. */
export function TopicUpdatesListSkeleton({
	Shape,
	elements,
}: Pick<TopicUpdatesSkeletonElements, "Shape"> & {
	elements: Pick<
		TopicUpdatesListElements,
		"Card" | "Heading" | "RecapSkeleton" | "WindowPicker" | "WindowOption" | "RowsSkeleton"
	>
}) {
	const { Card, RecapSkeleton, RowsSkeleton } = elements
	return (
		<Card>
			<TopicUpdatesHeading
				elements={elements}
				play={<Shape className="size-6 rounded-full" />}
				window="week"
				onSelect={ignorePress}
				isExpanded
				onToggle={ignorePress}
			/>
			<RecapSkeleton />
			<RowsSkeleton />
		</Card>
	)
}

// Page skeletons hide this decorative subtree from interaction and assistive technology.
function ignorePress(): void {}
