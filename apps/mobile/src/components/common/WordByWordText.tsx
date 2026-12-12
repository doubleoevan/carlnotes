import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"
import { cn } from "@carlnotes/nightshift/classNames"
import { NOTE_TEXT_CLASS } from "@carlnotes/nightshift/noteText"
import { Text as NativeText, useWindowDimensions } from "react-native"
import { Text } from "@/components/primitives/text"
import { useIsReduceMotionEnabled } from "@/hooks/useIsReduceMotionEnabled"
import { ScrollBox } from "./ScrollBox"

function PendingText({ children }: { children: string }) {
	return <NativeText style={{ color: "transparent" }}>{children}</NativeText>
}

/** Uses the same motion preference as a streamed chat reply. */
export function WordByWordText({
	children,
	isInline,
	isFullLength,
	wordIntervalMs,
	initialDelayMs,
}: {
	children: string
	isInline?: boolean
	isFullLength?: boolean
	wordIntervalMs?: number
	initialDelayMs?: number
}) {
	// match the web's five lines on narrow screens and three on wide screens
	const { width, fontScale } = useWindowDimensions()
	const maxHeight = (width <= 768 ? 5 : 3) * 26 * fontScale
	const isReduceMotionEnabled = useIsReduceMotionEnabled()

	// keep the topic choice inside its existing text label
	const words = isReduceMotionEnabled ? (
		children
	) : (
		<SharedWordByWordText
			text={children}
			wordIntervalMs={wordIntervalMs}
			initialDelayMs={initialDelayMs}
			PendingText={PendingText}
		/>
	)
	if (isInline) {
		return words
	}

	// a full-length text grows with its words, and any other scrolls in its bounded box
	const paragraph = (
		<Text accessibilityLabel={children} className={cn(NOTE_TEXT_CLASS, "font-normal")}>
			{words}
		</Text>
	)
	if (isFullLength) {
		return paragraph
	}
	return (
		<ScrollBox shouldShowBorderOnOverflow maxHeight={maxHeight} scrollToTopOn={children}>
			{paragraph}
		</ScrollBox>
	)
}
