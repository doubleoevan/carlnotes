import { sendInspectionStart, sendInspectionStop } from "@carlnotes/client/inspectionClient"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentType, useState } from "react"
import { REPOSITORY_ACTIONS_COPY, toInspectionStartRefusalLine } from "../lib/topicRepositoryActions"

// each app's highlighted Inspect button with the Health Code icon, and its shimmering running label with the stop
// control beside it, which a null onStop leaves out
export type InspectionStartButtonElements = {
	Trigger: ComponentType<{ label: string; onPress: () => void }>
	Running: ComponentType<{ label: string; stopLabel: string; onStop: (() => void) | null }>
}

// the button's start and stop, which a story answers in place of the api
export type InspectionStartRequests = {
	sendInspectionStart: typeof sendInspectionStart
	sendInspectionStop: typeof sendInspectionStop
}

// the api's start and stop
const API_REQUESTS: InspectionStartRequests = { sendInspectionStart, sendInspectionStop }

// the fields of the page read that the button reads
type InspectionStartTopic = Pick<TopicResponse, "id" | "canStartInspection" | "topicRepository">

// a start or a stop sent, and the latest Inspection's status when it was sent
type PendingInspectionAction = { action: "startInspection" | "stopInspection"; fromStatus: string | null }

/**
 * An inspection Topic's Inspect button at the top right of its page, in the slot where a Topic that runs Scans has
 * Brew. It shows for whoever may start an Inspection, and a press starts one with the saved workspaces and reads the
 * page again. While an Inspection runs it is the running label with a stop control. A start or a stop holds its look
 * until the page read shows the Inspection's status change, and a refusal or a failure shows as a warning. A story
 * gives its requests.
 */
export function InspectionStartButton({
	topic,
	requests = API_REQUESTS,
	onReloadTopicPage,
	onWarning,
	elements: { Trigger, Running },
}: {
	topic: InspectionStartTopic
	requests?: InspectionStartRequests
	onReloadTopicPage: () => void | Promise<void>
	onWarning: (message: string) => void
	elements: InspectionStartButtonElements
}) {
	// the send under way, which applies only while the latest Inspection's status is the one it was sent from
	const [pendingInspectionAction, setPendingInspectionAction] = useState<PendingInspectionAction | null>(null)
	const inspectionStatus = topic.topicRepository?.inspectionStatus ?? null
	const pendingAction = pendingInspectionAction?.fromStatus === inspectionStatus ? pendingInspectionAction.action : null

	// send the start or the stop, then read the page. a refusal, a stop with nothing running, or a failure clears the send
	const handleInspectionAction = async (action: PendingInspectionAction["action"]): Promise<void> => {
		setPendingInspectionAction({ action, fromStatus: inspectionStatus })
		try {
			if (action === "startInspection") {
				const startResult = await requests.sendInspectionStart(topic.id)
				if ("refusal" in startResult) {
					setPendingInspectionAction(null)
					onWarning(toInspectionStartRefusalLine(startResult))
					return
				}
			} else if ((await requests.sendInspectionStop(topic.id)).status === "idle") {
				setPendingInspectionAction(null)
			}
			await onReloadTopicPage()
		} catch {
			setPendingInspectionAction(null)
			onWarning(REPOSITORY_ACTIONS_COPY.failedLine)
		}
	}

	// a Topic without a repository, or a reader who may not start an Inspection and sees none running, shows nothing
	const canStartInspection = topic.canStartInspection === true
	const isRunning = inspectionStatus === "running" || pendingAction === "startInspection"
	if (!topic.topicRepository || !(isRunning || canStartInspection)) {
		return null
	}
	if (isRunning) {
		const canStop = canStartInspection && pendingAction === null
		return (
			<Running
				label={REPOSITORY_ACTIONS_COPY.runningLabel}
				stopLabel={REPOSITORY_ACTIONS_COPY.stopLabel}
				onStop={canStop ? () => void handleInspectionAction("stopInspection") : null}
			/>
		)
	}
	return (
		<Trigger label={REPOSITORY_ACTIONS_COPY.inspect} onPress={() => void handleInspectionAction("startInspection")} />
	)
}
