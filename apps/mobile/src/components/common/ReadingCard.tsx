import {
	type ReadingCardElements,
	type ReadingCardProps,
	ReadingCard as SharedReadingCard,
} from "@carlnotes/core/components/ReadingCard"
import { colors } from "@carlnotes/nightshift/colors"
import { type ComponentRef, useEffect, useRef, useState } from "react"
import { Animated, View } from "react-native"
import { ScrollView } from "react-native-gesture-handler"
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg"
import { ScrollIndicator } from "@/components/common/ScrollIndicator"
import { MoreButton } from "@/components/topic/MoreButton"
import { useColorMode } from "@/theme"

/**
 * Use the same bounded reader for episode transcripts and published Skills.
 */
export function ReadingCard(props: ReadingCardProps) {
	return <SharedReadingCard {...props} elements={READING_CARD_ELEMENTS} />
}

const READING_CARD_ELEMENTS: ReadingCardElements = { Frame: ReadingFrame, More: MoreButton }

const PREVIEW_HEIGHT = 320

// Keep the text available to screen readers and measure after native layout.
function ReadingFrame({ children, isExpanded, onOverflowChange }: React.ComponentProps<ReadingCardElements["Frame"]>) {
	const fadeColor = colors.card[useColorMode()]
	const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
	useEffect(() => {
		if (!isExpanded) {
			scrollRef.current?.scrollTo({ y: 0, animated: false })
		}
	}, [isExpanded])
	const scrollY = useRef(new Animated.Value(0)).current
	const [viewportHeight, setViewportHeight] = useState(0)
	const [contentHeight, setContentHeight] = useState(0)
	return (
		<View className="overflow-hidden rounded-lg border border-separator bg-card shadow-raised">
			<ScrollView
				ref={scrollRef}
				scrollEnabled={isExpanded}
				nestedScrollEnabled
				showsVerticalScrollIndicator={false}
				style={{ maxHeight: isExpanded ? 640 : PREVIEW_HEIGHT }}
				contentContainerStyle={{ padding: 20 }}
				onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
				onContentSizeChange={(_, nextHeight) => {
					setContentHeight(nextHeight)
					onOverflowChange(nextHeight > PREVIEW_HEIGHT)
				}}
				onScroll={(event) => scrollY.setValue(event.nativeEvent.contentOffset.y)}
				scrollEventThrottle={16}
			>
				{children}
			</ScrollView>
			{!isExpanded && contentHeight > viewportHeight && (
				<View
					pointerEvents="none"
					accessibilityElementsHidden
					importantForAccessibility="no-hide-descendants"
					className="absolute inset-x-0 bottom-0 h-32"
				>
					<Svg width="100%" height="100%">
						<Defs>
							<LinearGradient id="reader-fade" x1="0" y1="0" x2="0" y2="1">
								<Stop offset="0" stopColor={fadeColor} stopOpacity="0" />
								<Stop offset="1" stopColor={fadeColor} />
							</LinearGradient>
						</Defs>
						<Rect width="100%" height="100%" fill="url(#reader-fade)" />
					</Svg>
				</View>
			)}
			{isExpanded && (
				<ScrollIndicator scrollOffset={scrollY} viewportSize={viewportHeight} contentSize={contentHeight} />
			)}
		</View>
	)
}
