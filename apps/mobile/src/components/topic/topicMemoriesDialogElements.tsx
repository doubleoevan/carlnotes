import type { TopicMemoriesDialogElements } from "@carlnotes/core/components/TopicMemoriesDialog"
import { toTabClassName } from "@carlnotes/core/lib/tabClasses"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pressable, View } from "react-native"
import { Pagination } from "@/components/common/Pagination"
import { ShimmerText } from "@/components/common/ShimmerText"
import { InspectionFilter } from "@/components/inspection/InspectionFilter"
import { Button } from "@/components/primitives/button"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { Text } from "@/components/primitives/text"
import { TopicMemoriesList, TopicMemoryRow, TopicMemorySkeleton } from "@/components/primitives/topic-memories-list"

/** Supplies the Journal's rating, announcements, and Nightshift list controls. */
export const topicMemoriesDialogElements: TopicMemoriesDialogElements = {
	NoteTabs: ({ labels, selectedIndex, onSelect, children }) => (
		<>
			<View
				accessibilityRole="tablist"
				accessibilityLabel="Binder checklists"
				className="flex-row gap-1 border-b border-border"
			>
				{labels.map((label, index) => (
					<Pressable
						key={label}
						accessibilityRole="tab"
						accessibilityLabel={label}
						accessibilityState={{ selected: selectedIndex === index }}
						className={cn(toTabClassName(index === selectedIndex), "min-h-11 flex-1 justify-center px-1")}
						onPress={() => onSelect(index)}
					>
						<Text
							className={cn(
								"text-center text-sm",
								index === selectedIndex ? "font-bold" : "font-semibold text-muted-foreground",
							)}
						>
							{label}
						</Text>
					</Pressable>
				))}
			</View>
			<View className={selectedIndex === 1 ? "flex-row flex-wrap items-center gap-4" : "gap-4"}>{children}</View>
		</>
	),
	NoteFilter: (props) => (
		<View className="flex-row">
			<InspectionFilter {...props} />
		</View>
	),
	List: (props) => (
		<View className="w-full">
			<TopicMemoriesList {...props} />
		</View>
	),
	Row: TopicMemoryRow,
	Skeleton: TopicMemorySkeleton,
	Rating: RatingWithFeedback,
	Message: ({ children, isError, isRightAligned, isInspecting }) =>
		isInspecting ? (
			<ShimmerText className="text-sm font-semibold text-foreground">{children}</ShimmerText>
		) : (
			<Text
				className={cn(
					"text-sm",
					isError ? "text-destructive" : "text-muted-foreground",
					isRightAligned && "min-w-0 flex-1 text-right",
				)}
				accessibilityLiveRegion="polite"
			>
				{children}
			</Text>
		),
	Retry: ({ onPress }) => (
		<Button variant="outline" accessibilityLabel="Try again" onPress={onPress}>
			<Text>Try again</Text>
		</Button>
	),
	Pagination: (props) => <Pagination {...props} label="Takeaways pages" />,
}
