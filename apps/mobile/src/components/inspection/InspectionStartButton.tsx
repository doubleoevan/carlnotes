import { showClientError } from "@carlnotes/client/apiClient"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionStartButtonElements,
	type InspectionStartRequests,
	InspectionStartButton as SharedInspectionStartButton,
} from "@carlnotes/core/components/InspectionStartButton"
import { CirclePause } from "lucide-react-native"
import { View } from "react-native"
import { ShimmerText } from "@/components/common/ShimmerText"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { InspectionIcon } from "./inspectionIcon"

// the Brew button's highlighted look with the Health Code icon, and its shimmering running label with Brew's stop icon
const INSPECTION_START_BUTTON_ELEMENTS: InspectionStartButtonElements = {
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
	topic: Pick<TopicResponse, "id" | "canStartInspection" | "topicRepository">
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
