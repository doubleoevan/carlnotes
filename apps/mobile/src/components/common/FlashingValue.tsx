import { useEffect, useRef } from "react"
import { View } from "react-native"
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated"
import { Text } from "@/components/primitives/text"
import { useIsReduceMotionEnabled } from "@/hooks/useIsReduceMotionEnabled"

/**
 * Fade the primary highlight behind a changed count or estimate. Keep the number still and selectable by a screen reader.
 */
export function FlashingValue({ value, flashKey }: { value: string; flashKey: number }) {
	const previousFlashKey = useRef(flashKey)
	const highlightOpacity = useSharedValue(0)
	const isReducedMotion = useIsReduceMotionEnabled()
	const highlightStyle = useAnimatedStyle(() => ({ opacity: highlightOpacity.value }))

	// Stop a running fade when motion is disabled and never replay it when motion returns.
	useEffect(() => {
		const hasFlashKeyChanged = previousFlashKey.current !== flashKey
		previousFlashKey.current = flashKey
		if (isReducedMotion) {
			highlightOpacity.value = 0
		} else if (hasFlashKeyChanged) {
			highlightOpacity.value = withSequence(
				withTiming(0.45, { duration: 0 }),
				withTiming(0, { duration: 1200, easing: Easing.out(Easing.ease) }),
			)
		}
	}, [flashKey, isReducedMotion, highlightOpacity])

	return (
		<View className="rounded-full px-1.5">
			<Animated.View pointerEvents="none" className="absolute inset-0 rounded-full bg-primary" style={highlightStyle} />
			<Text className="text-center text-sm font-semibold tabular-nums">{value}</Text>
		</View>
	)
}
