import {
	TitleAndDetailsRow as SharedTitleAndDetailsRow,
	type TitleAndDetailsRowElements,
	type TitleAndDetailsRowProps,
	TitleAndDetailsRowSkeletonBody,
} from "@carlnotes/core/components/TitleAndDetailsRow"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pressable, View } from "react-native"
import { Text } from "@/components/primitives/text"
import { useFontScaledSize } from "@/hooks/useFontScaledSize"
import { SKELETON_SHAPE_CLASS } from "@/sectionClasses"

// native keeps its font-scaled rank and existing list spacing
const elements: TitleAndDetailsRowElements = {
	// a row with a press opens something from anywhere on it but its own links, which take their own presses
	Row: ({ children, className, onPress }) => {
		const rowClassName = cn("min-h-16 flex-row items-start gap-2.5 py-3", className)
		return onPress ? (
			<Pressable accessible={false} onPress={onPress} className={cn(rowClassName, "active:opacity-75")}>
				{children}
			</Pressable>
		) : (
			<View className={rowClassName}>{children}</View>
		)
	},
	Rank: ({ children }) => {
		const width = useFontScaledSize(16)
		return (
			<Text style={{ width }} className="pt-0.5 text-center font-display text-sm text-muted-foreground">
				{children}
			</Text>
		)
	},
	Body: ({ children }) => <View className="min-w-0 flex-1 flex-row items-start gap-2.5">{children}</View>,
	Content: ({ children }) => <View className="min-w-0 flex-1 gap-0.5">{children}</View>,
	// the control sits right after the title, level with its first line, and adds no height to the row
	Title: ({ children, aside }) =>
		aside ? (
			<View className="flex-row items-start gap-0.5">
				<View className="shrink">{children}</View>
				<View className="-my-1">{aside}</View>
			</View>
		) : (
			children
		),
	Details: ({ children }) => <View className="flex-row flex-wrap items-center gap-1.5">{children}</View>,
}

/**
 * Adapts the shared search-result composition to native controls.
 */
export function TitleAndDetailsRow(props: TitleAndDetailsRowProps) {
	return <SharedTitleAndDetailsRow {...props} elements={elements} />
}

const skeletonElements = {
	Block: View,
	Shape: ({ className }: { className: string }) => <View className={cn(SKELETON_SHAPE_CLASS, className)} />,
}

/** The loading rows shared by search and Topic updates. */
export function TitleAndDetailsRowsSkeleton({ rowCount }: { rowCount: number }) {
	return (
		<View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
			{Array.from({ length: rowCount }, (_, index) => (
				<View
					// biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders have no persistent identity
					key={index}
					className={cn(
						"min-h-16 flex-row items-start gap-2.5 py-3",
						index > 0 && "border-t border-dashed border-separator-strong",
					)}
				>
					{/* the rank */}
					<View className={cn(SKELETON_SHAPE_CLASS, "mt-1 size-3")} />
					<View className="min-w-0 flex-1 gap-0.5">
						<TitleAndDetailsRowSkeletonBody {...skeletonElements} />
					</View>
				</View>
			))}
		</View>
	)
}
