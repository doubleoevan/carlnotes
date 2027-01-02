import { colors } from "@carlnotes/nightshift/colors"
import {
	BottomSheetBackdrop,
	type BottomSheetBackdropProps,
	type BottomSheetBackgroundProps,
	BottomSheetModal,
	BottomSheetScrollView,
	useBottomSheet,
} from "@gorhom/bottom-sheet"
import { X } from "lucide-react-native"
import type { ComponentRef } from "react"
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react"
import {
	AccessibilityInfo,
	Animated,
	BackHandler,
	findNodeHandle,
	Keyboard,
	Platform,
	type ScrollView,
	Text,
	View,
} from "react-native"
import { GestureDetector, usePanGesture } from "react-native-gesture-handler"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { SectionTargetContext } from "@/components/layout/SectionAnchor"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { useIsKeyboardVisible } from "@/hooks/useIsKeyboardVisible"
import { useSectionTargetScroll } from "@/hooks/useSectionTargetScroll"
import { useColorMode } from "@/theme"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { ScrollIndicator } from "./ScrollIndicator"

// sheets return screen-reader focus to the control that opened them
export type SheetProps = {
	title: string
	titleIcon?: string
	children: ReactNode
	onClose: () => void
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
	hasHighlightedScrollIndicator?: boolean
	// what scrolling to the end of the content does, such as loading more of a list
	onEndReached?: () => void
}

/**
 * Presents a themed, dismissible native sheet with safe insets and focus return.
 */
export function Sheet({
	title,
	titleIcon,
	children,
	onClose,
	triggerRef,
	hasHighlightedScrollIndicator = false,
	onEndReached,
}: SheetProps) {
	// present once and let Android Back dismiss before navigating the screen
	const sheetRef = useRef<BottomSheetModal>(null)
	const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
	const titleRef = useRef<ComponentRef<typeof Text>>(null)

	// open the sheet's scroll at a linked comment or a form's missing Team field, and tell the rows waiting to be seen
	// when a scroll ends
	const { sectionTargetRef, scrollHandlers } = useSectionTargetScroll(scrollRef)
	const insets = useSafeAreaInsets()
	const colorMode = useColorMode()
	const scrollOffset = useRef(new Animated.Value(0)).current
	const [viewportHeight, setViewportHeight] = useState(0)
	const [contentHeight, setContentHeight] = useState(0)
	const isUnmountedRef = useRef(false)
	const isKeyboardVisible = useIsKeyboardVisible()
	const isAndroidKeyboardVisible = Platform.OS === "android" && isKeyboardVisible
	useEffect(() => {
		// keep the previous screen's keyboard from covering the sheet's actions
		Keyboard.dismiss()
		isUnmountedRef.current = false
		sheetRef.current?.present()
		const back = BackHandler.addEventListener("hardwareBackPress", () => {
			sheetRef.current?.dismiss()
			return true
		})
		return () => {
			// restore focus when a choice unmounts the sheet as well as after a swipe
			isUnmountedRef.current = true
			back.remove()
			const trigger = triggerRef?.current && findNodeHandle(triggerRef.current)
			if (trigger) {
				AccessibilityInfo.setAccessibilityFocus(trigger)
			}
		}
	}, [triggerRef])

	// restore the trigger only after the sheet has left the accessibility tree. a sheet that its parent replaced, as the
	// topic editor replaces the editor choice, finishes its close animation after it unmounts, and that dismiss closes
	// nothing
	const handleDismiss = (): void => {
		if (!isUnmountedRef.current) {
			onClose()
		}
	}
	const handleChange = (index: number): void => {
		if (index < 0) {
			return
		}
		// reveal the scroll affordance after the sheet opens
		scrollRef.current?.flashScrollIndicators()
		const titleNode = titleRef.current && findNodeHandle(titleRef.current)
		if (titleNode) {
			AccessibilityInfo.setAccessibilityFocus(titleNode)
		}
	}
	return (
		<BottomSheetModal
			ref={sheetRef}
			stackBehavior="push"
			accessible={false}
			enablePanDownToClose
			keyboardBlurBehavior="restore"
			onDismiss={handleDismiss}
			onChange={handleChange}
			topInset={insets.top}
			backdropComponent={SheetBackdrop}
			backgroundComponent={SheetBackground}
			enableHandlePanningGesture={!isAndroidKeyboardVisible}
			handleComponent={isAndroidKeyboardVisible ? KeyboardSheetHandle : SheetHandle}
		>
			<BottomSheetScrollView
				ref={scrollRef}
				keyboardShouldPersistTaps="handled"
				showsVerticalScrollIndicator={!hasHighlightedScrollIndicator}
				showsHorizontalScrollIndicator={false}
				persistentScrollbar
				indicatorStyle={colorMode === "dark" ? "white" : "black"}
				onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
				onScroll={({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }) => {
					scrollOffset.setValue(contentOffset.y)
					// at most one more screen of content is left below
					if (contentOffset.y + layoutMeasurement.height * 2 >= contentSize.height) {
						onEndReached?.()
					}
				}}
				onScrollBeginDrag={scrollHandlers.onScrollBeginDrag}
				onScrollEndDrag={scrollHandlers.onScrollEndDrag}
				onMomentumScrollEnd={scrollHandlers.onMomentumScrollEnd}
				onContentSizeChange={(_, height) => {
					// measure content, reveal its scroll indicator, and stay at a linked comment or a missing Team field
					setContentHeight(height)
					scrollRef.current?.flashScrollIndicators()
					scrollHandlers.onContentSizeChange()
				}}
				contentContainerStyle={{ padding: 16, paddingBottom: Math.max(16, insets.bottom) }}
				accessibilityViewIsModal
			>
				{/* the title and explicit close control */}
				<View className="mb-4 flex-row flex-wrap items-center justify-between gap-2">
					<Text
						ref={titleRef}
						accessibilityRole="header"
						style={toTypeRoleStyle("sectionHeading")}
						className="flex-1 pl-14 text-center text-popover-foreground"
					>
						{title}
						{titleIcon && (
							<>
								{" "}
								<Text
									style={{
										textShadowColor: colors.primary[colorMode],
										textShadowOffset: { width: 0, height: 0 },
										textShadowRadius: 8,
									}}
								>
									{titleIcon}
								</Text>
							</>
						)}
					</Text>
					<Button
						variant="ghost"
						size="icon"
						hasFullTouchTarget
						accessibilityLabel={`Close ${title}`}
						onPress={() => sheetRef.current?.dismiss()}
					>
						<Icon as={X} />
					</Button>
				</View>
				<View className="w-full max-w-3xl self-center">
					<SectionTargetContext value={sectionTargetRef}>{children}</SectionTargetContext>
				</View>
			</BottomSheetScrollView>
			{hasHighlightedScrollIndicator && (
				<ScrollIndicator scrollOffset={scrollOffset} viewportSize={viewportHeight} contentSize={contentHeight} />
			)}
		</BottomSheetModal>
	)
}

// use Nightshift's popover surface for the native sheet
function SheetBackground({ style }: BottomSheetBackgroundProps) {
	return <View style={style} className="rounded-t-xl bg-popover" />
}
function SheetHandle() {
	return (
		<View className="items-center py-3" accessible={false}>
			<View className="h-1 w-10 rounded-full bg-muted-foreground" />
		</View>
	)
}
// Let the keyboard and sheet close together after a deliberate drag on the handle.
function KeyboardSheetHandle() {
	const { forceClose } = useBottomSheet()
	const swipeDown = usePanGesture({
		activeOffsetY: 8,
		runOnJS: true,
		onDeactivate: ({ translationY, canceled }) => {
			if (!canceled && translationY >= 48) {
				forceClose()
			}
		},
	})
	return (
		<GestureDetector gesture={swipeDown}>
			<View>
				<SheetHandle />
			</View>
		</GestureDetector>
	)
}
function SheetBackdrop(props: BottomSheetBackdropProps) {
	return <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
}
