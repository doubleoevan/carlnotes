import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"
import { Text as NativeText, useWindowDimensions } from "react-native"
import { Text } from "@/components/primitives/text"
import { useIsReduceMotionEnabled } from "@/hooks/useIsReduceMotionEnabled"
import { ScrollBox } from "./ScrollBox"

function PendingText({ children }: { children: string }) {
	return <NativeText style={{ color: "transparent" }}>{children}</NativeText>
}

/** Uses the same motion preference as a streamed chat reply. */
export function WordByWordText({ children }: { children: string }) {
	// match the web's five lines on narrow screens and three on wide screens
	const { width, fontScale } = useWindowDimensions()
	const maxHeight = (width <= 768 ? 5 : 3) * 26 * fontScale
	const isReduceMotionEnabled = useIsReduceMotionEnabled()
	return (
		<ScrollBox shouldShowBorderOnOverflow maxHeight={maxHeight} scrollToTopOn={children}>
			<Text accessibilityLabel={children} className="font-display font-normal leading-relaxed tracking-wide">
				{isReduceMotionEnabled ? children : <SharedWordByWordText text={children} PendingText={PendingText} />}
			</Text>
		</ScrollBox>
	)
}
