import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionStartButtonElements,
	InspectionStartButton as SharedInspectionStartButton,
} from "@carlnotes/core/components/InspectionStartButton"
import { cn } from "@carlnotes/nightshift/classNames"
import { CirclePause } from "lucide-react"
import { toast } from "sonner"
import { IconButton } from "@/components/common/IconButton"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, RAIL_ICON_INSET } from "@/lib/styleClasses"
import { InspectionIcon } from "./inspectionIcon"

// the Brew button's highlighted look with the Health Code icon, and its shimmering running label with Brew's stop icon
const INSPECTION_START_BUTTON_ELEMENTS: InspectionStartButtonElements = {
	Trigger: ({ label, onPress }) => (
		<button type="button" className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={onPress}>
			<InspectionIcon aria-hidden="true" className="size-4 w-6" />
			{label}
		</button>
	),
	Running: ({ label, stopLabel, onStop }) => (
		<div className={cn(RAIL_ICON_INSET, "flex h-9 items-center gap-1")}>
			<span className="shimmer-text text-base font-semibold sm:text-lg">{label}</span>
			{onStop && (
				<IconButton tooltip={stopLabel} onClick={onStop}>
					<CirclePause className="size-3.75" />
				</IconButton>
			)}
		</div>
	),
}

/**
 * The web's Inspect button at an inspection Topic's top right, in the action bar's slot for Brew, with a toast for a
 * refused or failed start or stop.
 */
export function InspectionStartButton({
	topic,
	onReloadTopicPage,
}: {
	topic: TopicResponse
	onReloadTopicPage: () => void | Promise<void>
}) {
	return (
		<SharedInspectionStartButton
			topic={topic}
			onReloadTopicPage={onReloadTopicPage}
			onWarning={(message) => toast.error(message)}
			elements={INSPECTION_START_BUTTON_ELEMENTS}
		/>
	)
}
