import { fetchTopicInspectionStatus } from "@carlnotes/client/statusReadClient"
import { STATUS_FIRST_POLL_MS, type TopicInspectionStatusRead } from "@carlnotes/contracts/statusReads"
import { useEffect } from "react"
import { startStatusPoll } from "../lib/statusPoll"
import { useStableCallback } from "./useStableCallback"

// how long a page reads one Inspection's status before it stops: a day, past which a reload reads it again
const INSPECTION_STATUS_POLL_LIMIT_MS = 24 * 60 * 60 * 1000

type UseInspectionStatusPollOptions = {
	topicId: string
	isTopicPublic: boolean
	isRunning: boolean
	mediaStage?: "recording" | "rendering"
	onPoll: () => void | Promise<void>
	isEnabled?: boolean
}

/**
 * Refreshes the report at publication, then tracks recording and rendering separately. Polling pauses while
 * offline or in the background and ends on a failed read or at the time limit.
 */
export function useInspectionStatusPoll({
	topicId,
	isTopicPublic,
	isRunning,
	mediaStage,
	onPoll,
	isEnabled = true,
}: UseInspectionStatusPollOptions): void {
	// the latest read of the page, so a new callback never restarts the poll
	const readPageAgain = useStableCallback(onPoll)

	// watch the report and each media stage separately
	useEffect(() => {
		if (!((isRunning || mediaStage) && isEnabled)) {
			return
		}
		return startStatusPoll({
			// a failed read stops the poll
			readStatus: () => fetchTopicInspectionStatus({ id: topicId, isPublic: isTopicPublic }),
			// reread the page when the observed stage changes
			isInProgress: (read) => isInspectionPollPending({ isRunning, mediaStage }, read),
			readPage: readPageAgain,
			pollMs: STATUS_FIRST_POLL_MS.inspection,
			limitMs: INSPECTION_STATUS_POLL_LIMIT_MS,
		})
	}, [isRunning, mediaStage, isEnabled, topicId, isTopicPublic, readPageAgain])
}

/** Returns whether the report or media stage on screen is still pending. */
export function isInspectionPollPending(
	{ isRunning, mediaStage }: Pick<UseInspectionStatusPollOptions, "isRunning" | "mediaStage">,
	{ status, stage }: TopicInspectionStatusRead,
): boolean {
	if (isRunning) {
		return status === "running"
	}
	return mediaStage !== undefined && status === "succeeded" && stage === mediaStage
}
