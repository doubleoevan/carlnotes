import { showClientError } from "@carlnotes/client/apiClient"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionStartButtonElements,
	type InspectionStartRequests,
	InspectionStartButton as SharedInspectionStartButton,
} from "@carlnotes/core/components/InspectionStartButton"
import { cn } from "@carlnotes/nightshift/classNames"
import { CirclePause } from "lucide-react-native"
import { Platform, Pressable, View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Sheet } from "@/components/common/Sheet"
import { ShimmerText } from "@/components/common/ShimmerText"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "./InspectionRepositoryLine"
import { InspectionIcon } from "./inspectionIcon"

// the Brew button's highlighted look with the Health Code icon, and its shimmering running label with Brew's stop icon
const INSPECTION_START_BUTTON_ELEMENTS: InspectionStartButtonElements = {
	Repository: INSPECTION_REPOSITORY_LINE_ELEMENTS,
	AiModelSelect: ({ description: _, ...choiceProps }) => (
		<ChoiceSelect {...choiceProps} presentation={Platform.OS === "android" ? "sheet" : "dropdown"} />
	),
	Dialog: ({ title, description, isEstimating, children, payerNote, modelSelect, onClose, onConfirm }) => (
		<Sheet title={title} onClose={onClose}>
			<View className="gap-4">
				<View accessibilityLiveRegion="polite" className="min-h-6">
					{isEstimating ? (
						<ShimmerText isHighlighted className="text-sm font-semibold text-foreground">
							{description}
						</ShimmerText>
					) : typeof description === "string" ? (
						<Text className="text-sm text-muted-foreground">{description}</Text>
					) : (
						<View className="flex-row flex-wrap items-center">{description}</View>
					)}
				</View>
				<View accessibilityRole="radiogroup" accessibilityLabel="Inspection type" className="gap-2">
					{children}
				</View>
				{payerNote && <Text className="text-sm text-muted-foreground">{payerNote}</Text>}
				<View className="flex-row flex-wrap items-center justify-end gap-2">
					{modelSelect && <View className="mr-auto">{modelSelect}</View>}
					<View className="flex-row gap-2">
						<Button accessibilityLabel="Cancel" variant="ghost" onPress={onClose}>
							<Text>Cancel</Text>
						</Button>
						<Button accessibilityLabel="Inspect" disabled={!onConfirm} onPress={onConfirm}>
							<Text>Inspect</Text>
						</Button>
					</View>
				</View>
			</View>
		</Sheet>
	),
	Choice: ({ label, detail, cost, isSelected, onSelect }) => (
		<Pressable
			accessibilityRole="radio"
			accessibilityState={{ checked: isSelected, disabled: !onSelect }}
			disabled={!onSelect}
			onPress={onSelect}
			className={cn(
				"flex-row items-start gap-3 rounded-lg border p-3",
				isSelected ? "border-primary bg-primary/5" : "border-border",
			)}
		>
			<View
				className={cn(
					"mt-1 size-4 items-center justify-center rounded-full border",
					isSelected ? "border-primary" : "border-muted-foreground",
				)}
			>
				{isSelected && <View className="size-2 rounded-full bg-primary" />}
			</View>
			<View className="flex-1 gap-1">
				<Text className={cn("text-sm font-semibold", !onSelect && "text-muted-foreground")}>{label}</Text>
				<Text className="text-sm text-muted-foreground">{detail}</Text>
				{cost && (
					<Text className="text-sm">
						<Text className="text-sm font-bold">{cost}</Text>
					</Text>
				)}
			</View>
		</Pressable>
	),
	Trigger: ({ label, onPress }) => (
		<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} accessibilityLabel={label} onPress={onPress}>
			<Icon as={InspectionIcon} className="size-4" />
			<Text>{label}</Text>
		</Button>
	),
	Running: ({ label, stopLabel, onStop }) => (
		<View className="min-h-9 flex-row items-center gap-1">
			<ShimmerText className="text-base font-semibold text-foreground">{label}</ShimmerText>
			{onStop && (
				<Button variant="ghost" size="icon" accessibilityLabel={stopLabel} onPress={onStop}>
					<Icon as={CirclePause} />
				</Button>
			)}
		</View>
	),
}

/**
 * The app's Inspect button at an inspection Topic's top right, in the action bar's slot for Brew, with the app's error
 * for a refused or failed start or stop. A story gives its requests.
 */
export function InspectionStartButton({
	topic,
	requests,
	onReloadTopicPage,
}: {
	topic: Pick<TopicResponse, "id" | "canStartInspection" | "inspectionRepository" | "inspectionKind">
	requests?: InspectionStartRequests
	onReloadTopicPage: () => void | Promise<void>
}) {
	return (
		<SharedInspectionStartButton
			topic={topic}
			requests={requests}
			onReloadTopicPage={onReloadTopicPage}
			onWarning={showClientError}
			elements={INSPECTION_START_BUTTON_ELEMENTS}
		/>
	)
}
