import { showClientError } from "@carlnotes/client/apiClient"
import { PLANS_PATH } from "@carlnotes/contracts/plans"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { TOPIC_NAME_CHARS } from "@carlnotes/contracts/topics"
import {
	type NewInspectionDialogElements,
	type NewInspectionRequests,
	NewInspectionDialog as SharedNewInspectionDialog,
} from "@carlnotes/core/components/NewInspectionDialog"
import { NEW_INSPECTION_COPY, type NewInspectionState } from "@carlnotes/core/lib/newInspection"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { router } from "expo-router"
import { type ComponentProps, useEffect, useRef } from "react"
import { Dimensions, Linking, Platform, View } from "react-native"
import { GestureDetector, usePanGesture } from "react-native-gesture-handler"
import Animated, {
	Easing,
	useAnimatedStyle,
	useReducedMotion,
	useSharedValue,
	withSequence,
	withTiming,
} from "react-native-reanimated"
import { apiBaseUrl } from "@/authClient"
import { isSuggestedReplySwipeStart, SUGGESTED_REPLY_SWIPE_OFFSETS } from "@/components/chat/suggestedReplySwipe"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { MultiCombobox } from "@/components/common/MultiCombobox"
import { OrDivider } from "@/components/common/OrDivider"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { TopicSharingFields } from "@/components/topic/EditTopicFields"
import { TagPicker } from "@/components/topic/TagPicker"
import { VisibilitySelect } from "@/components/topic/VisibilitySelect"
import { useOptionalTopicFeed } from "@/providers/TopicFeedProvider"
import { InspectionScheduleField } from "./InspectionScheduleField"

/**
 * The new inspection dialog in a bottom sheet in place of the web's dialog: the repository url and its preview, then
 * the edit form's fields but the image, the workspaces table, and the create, with the client's error line for a write
 * after the create that failed.
 */
export function NewInspectionDialog({
	initialTeam,
	initialState,
	requests,
	onCreated,
	onClose,
}: {
	initialTeam?: TopicDraftTeam
	initialState?: NewInspectionState
	requests?: NewInspectionRequests
	onCreated: (topicId: string) => void
	onClose: () => void
}) {
	const { canPurchase } = usePurchaseOffers()
	return (
		<SharedNewInspectionDialog
			initialTeam={initialTeam}
			initialState={initialState}
			requests={requests}
			onCreated={onCreated}
			onUpgrade={() => {
				// Use the native Plans screen and the app’s standard notice.
				router.push(PLANS_PATH)
				showClientError(canPurchase ? NEW_INSPECTION_COPY.enterpriseLine : "Enterprise includes inspections.")
			}}
			onWarning={showClientError}
			onClose={onClose}
			elements={NEW_INSPECTION_DIALOG_ELEMENTS}
		/>
	)
}

// the new Topic's tags in the edit form's tag picker, which labels itself and suggests the tags of the user's feed, or
// none outside the feed's provider, as in a story
function TagsField({ tags, onChange }: ComponentProps<NewInspectionDialogElements["TagsField"]>) {
	const knownTags = useOptionalTopicFeed()?.knownTags ?? []
	return <TagPicker tags={tags} knownTags={knownTags} onTagsChange={onChange} />
}

// how far right a finger moves before the url field's swipe fills it in. the sheet's own pan activates at about 10
// points, so the swipe activates sooner than the chat's
const URL_FIELD_SWIPE_RIGHT_POINTS = 8

// the url field. a swipe right on the empty field fills in the fill text, as Right Arrow does on the web
function UrlField({
	label,
	placeholder,
	fillText,
	value,
	isDisabled,
	onChange,
	onSubmit,
}: ComponentProps<NewInspectionDialogElements["UrlField"]>) {
	// the pan activates past the swipe's threshold right and fails once the finger moves up or down, so the sheet still
	// scrolls and the field keeps its taps and its long press to paste. on Android a start at either edge of the screen
	// belongs to the back gesture
	const swipe = usePanGesture({
		activeOffsetX: URL_FIELD_SWIPE_RIGHT_POINTS,
		failOffsetY: SUGGESTED_REPLY_SWIPE_OFFSETS.failOffsetY,
		enabled: value === "" && !isDisabled,
		runOnJS: true,
		onActivate: ({ absoluteX, translationX }) => {
			const screenWidth = Dimensions.get("window").width
			if (isSuggestedReplySwipeStart({ startX: absoluteX - translationX, screenWidth, platform: Platform.OS })) {
				onChange(fillText)
			}
		},
	})
	return (
		<GestureDetector gesture={swipe}>
			<View>
				<SessionTextInput
					label={label}
					placeholder={placeholder}
					value={value}
					editable={!isDisabled}
					keyboardType="url"
					autoCapitalize="none"
					autoCorrect={false}
					returnKeyType="go"
					onChangeText={onChange}
					onSubmitEditing={onSubmit}
				/>
			</View>
		</GestureDetector>
	)
}

// the width of the workspaces table's switch column, which a native switch fits on either platform
const MODULE_SWITCH_COLUMN_CLASS = "w-14"

// each tone's text classes, as the web's
const LINE_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

// the web flash's start, a highlight at 45% that fades out over 1.2 seconds
const ESTIMATE_FLASH_OPACITY = 0.45
const ESTIMATE_FLASH_MS = 1200

/**
 * The estimate: its label muted, and its price in bold over a highlight that fades once each time the price changes, as
 * the web's flash does. It stays still for someone who prefers reduced motion.
 */
function InspectionEstimate({ label, priceText }: ComponentProps<NewInspectionDialogElements["Estimate"]>) {
	// the price shown last, and the highlight's opacity
	const shownPriceText = useRef(priceText)
	const highlightOpacity = useSharedValue(0)
	const isReducedMotion = useReducedMotion()
	const highlightStyle = useAnimatedStyle(() => ({ opacity: highlightOpacity.value }))

	// flash on each change after the first price
	useEffect(() => {
		if (shownPriceText.current === priceText) {
			return
		}
		shownPriceText.current = priceText
		if (!isReducedMotion) {
			highlightOpacity.value = withSequence(
				withTiming(ESTIMATE_FLASH_OPACITY, { duration: 0 }),
				withTiming(0, { duration: ESTIMATE_FLASH_MS, easing: Easing.out(Easing.ease) }),
			)
		}
	}, [priceText, isReducedMotion, highlightOpacity])
	return (
		<View accessible accessibilityLabel={`${label} ${priceText}`} className="flex-row items-center">
			<Text className="text-sm text-muted-foreground">{label} </Text>
			<View className="rounded-full px-1.5">
				<Animated.View
					pointerEvents="none"
					className="absolute inset-0 rounded-full bg-primary"
					style={highlightStyle}
				/>
				<Text className="text-sm font-semibold tabular-nums">{priceText}</Text>
			</View>
		</View>
	)
}

// the sheet, the kind's dropdown in its sentence, the Nightshift text field and buttons, the workspaces as table rows
// with the native switch on each, and the schedule and visibility fields the Topic's edit sheet shows
export const NEW_INSPECTION_DIALOG_ELEMENTS: NewInspectionDialogElements = {
	RepositorySelect: (props) => <MultiCombobox isSingleSelect isLabelHidden {...props} />,
	Alternative: OrDivider,
	connectGithub: async () => {
		await Linking.openURL(`${apiBaseUrl}/topics?inspect=connect`)
	},
	Frame: ({ title, description, onClose, children }) => (
		<Sheet title={title} onClose={onClose}>
			{description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
			<View className={cn("gap-3", description && "mt-3")}>{children}</View>
		</Sheet>
	),
	KindLine: ({ start, end, label, value, options, onChange }) => (
		<View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
			<Text className="text-sm text-muted-foreground">{start}</Text>
			<ChoiceSelect label={label} value={value} options={options} onChange={onChange} />
			<Text className="text-sm text-muted-foreground">{end}</Text>
		</View>
	),
	UrlField,
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button variant={variant} accessibilityLabel={label} disabled={isDisabled} onPress={onPress}>
			<Text>{label}</Text>
		</Button>
	),
	Line: ({ text, tone }) => (
		<Text accessibilityRole={tone === "error" ? "alert" : undefined} className={LINE_TONE_CLASSES[tone]}>
			{text}
		</Text>
	),
	AiModelSelect: ({ description, ...props }) => (
		<View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
			{/* keep the restriction beside its label when the picker wraps */}
			<View className="max-w-full flex-row items-center gap-2">
				<Text className="text-sm text-muted-foreground">{props.label}</Text>
				{description && <Text className="shrink text-sm text-link">{description}</Text>}
			</View>
			<ChoiceSelect {...props} presentation={Platform.OS === "android" ? "sheet" : "dropdown"} />
		</View>
	),
	Estimate: InspectionEstimate,
	Row: ({ start, end }) => (
		<View className="flex-row items-baseline justify-between gap-3">
			{start}
			<View className="ml-auto shrink-0">{end}</View>
		</View>
	),
	// the web's table as rows, the size column at a fixed width over the switch column's
	ModuleTable: ({ title, workspaceLabel, sizeLabel, children }) => (
		<View>
			<Text className="mb-1 text-sm font-medium">{title}</Text>
			<View className="flex-row items-center gap-3 py-1">
				<Text className="flex-1 text-xs text-muted-foreground">{workspaceLabel}</Text>
				<Text className="w-20 text-right text-xs text-muted-foreground">{sizeLabel}</Text>
				<View className={MODULE_SWITCH_COLUMN_CLASS} />
			</View>
			{children}
		</View>
	),
	ModuleRow: ({ label, isPath, sizeText, isPicked, isDisabled, onToggle }) => (
		<View className="flex-row items-center gap-3 border-t border-border">
			<Text className={cn("flex-1 text-sm", isPath && "font-mono")}>{label}</Text>
			<Text className="w-20 text-right text-sm text-muted-foreground">{sizeText}</Text>
			<View className={cn(MODULE_SWITCH_COLUMN_CLASS, "items-end")}>
				<PreferenceSwitch label={label} isChecked={isPicked} isDisabled={isDisabled} onChange={onToggle} />
			</View>
		</View>
	),
	ScheduleField: InspectionScheduleField,
	VisibilityField: VisibilitySelect,
	TitleField: ({ label, value, isDisabled, onChange }) => (
		<SessionTextInput
			label={label}
			value={value}
			editable={!isDisabled}
			maxLength={TOPIC_NAME_CHARS}
			onChangeText={onChange}
		/>
	),
	TagsField,
	SharingField: TopicSharingFields,
	Actions: ({ children }) => <View className="mt-2 flex-col-reverse gap-2">{children}</View>,
}
