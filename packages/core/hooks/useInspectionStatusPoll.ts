// the reads of an inspection Topic's latest Inspection while the page shows it running, and one read of the page once
// it is no longer running
import { fetchTopicInspectionStatus } from "@carlnotes/client/statusReadClient"
import { STATUS_FIRST_POLL_MS } from "@carlnotes/contracts/statusReads"
import { useEffect } from "react"
import { startStatusPoll } from "../lib/statusPoll"
import { useStableCallback } from "./useStableCallback"

// how long a page reads one Inspection's status before it stops: a day, past which a reload reads it again
const INSPECTION_STATUS_POLL_LIMIT_MS = 24 * 60 * 60 * 1000

// the Topic, whether it is public, which reads the status without credentials, whether the page shows its Inspection
// running, the read of the page once it is not, and whether the poll may run, which a covered screen turns off
type UseInspectionStatusPollOptions = {
	topicId: string
	isTopicPublic: boolean
	isRunning: boolean
	onPoll: () => void | Promise<void>
	isEnabled?: boolean
}

/**
 * Reads an inspection Topic's latest Inspection every 10 seconds while the page shows it running. Once it is no longer
 * running the page is read once, with no wait for the stage done. The reads pause while the app is in the background
 * or offline, and stop at their time limit and on a failed read.
 */
export function useInspectionStatusPoll({
	topicId,
	isTopicPublic,
	isRunning,
	onPoll,
	isEnabled = true,
}: UseInspectionStatusPollOptions): void {
	// the latest read of the page, so a new callback never restarts the poll
	const readPageAgain = useStableCallback(onPoll)

	// read the status while the Inspection runs
	useEffect(() => {
		if (!(isRunning && isEnabled)) {
			return
		}
		return startStatusPoll({
			// a failed read stops the poll
			readStatus: () => fetchTopicInspectionStatus({ id: topicId, isPublic: isTopicPublic }),
			// a status out of running reads the page once
			isInProgress: ({ status }) => status === "running",
			readPage: readPageAgain,
			pollMs: STATUS_FIRST_POLL_MS.inspection,
			limitMs: INSPECTION_STATUS_POLL_LIMIT_MS,
		})
	}, [isRunning, isEnabled, topicId, isTopicPublic, readPageAgain])
}
