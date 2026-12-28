import { sendInspectionRepositoryCheck } from "@carlnotes/client/inspectionClient"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentType, type ReactNode, useState } from "react"
import { REPOSITORY_ACTIONS_COPY, toFailureLine, toPauseLine } from "../lib/inspectionRepositoryActions"
import { InspectionRecovery } from "./InspectionRecovery"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"

// each app's row of buttons, and its buttons and lines
export type InspectionRepositoryActionsElements = {
	connectGithub?: () => Promise<void>
	Inline: ComponentType<{ children: ReactNode }>
	Button: NewInspectionDialogElements["Button"]
	Line: NewInspectionDialogElements["Line"]
}

// the line an action left: muted for what it did, error for a refusal or a failure
type ActionLine = { text: string; tone: "muted" | "error" }

// the fields of the page read that the actions read
type InspectionActionsTopic = Pick<TopicResponse, "id" | "canEdit"> & {
	inspectionRepository: InspectionRepositoryLineData
}

/**
 * The lines above an inspection Topic's findings for the Topic's editors: the pause reason with Check again, and the
 * last Inspection's failure. Check again reads the page again after it. The Inspect button is at the page's top
 * right.
 */
export function InspectionRepositoryActions({
	topic,
	onReloadTopicPage,
	elements,
}: {
	topic: InspectionActionsTopic
	onReloadTopicPage: () => void | Promise<void>
	elements: InspectionRepositoryActionsElements
}) {
	// the line Check again left, and whether it is under way
	const { Inline, Button, Line } = elements
	const [actionLine, setActionLine] = useState<ActionLine | null>(null)
	const [isSending, setIsSending] = useState(false)

	// read the repository again, which clears a pause that no longer holds, show its line, and read the page again
	const recheckInspectionRepository = async (): Promise<void> => {
		setIsSending(true)
		setActionLine(null)
		try {
			const { pauseReason } = await sendInspectionRepositoryCheck(topic.id)
			setActionLine(
				pauseReason
					? { text: REPOSITORY_ACTIONS_COPY.stillPausedLine, tone: "error" }
					: { text: REPOSITORY_ACTIONS_COPY.clearedLine, tone: "muted" },
			)
			await onReloadTopicPage()
		} catch {
			setActionLine({ text: REPOSITORY_ACTIONS_COPY.failedLine, tone: "error" })
		} finally {
			setIsSending(false)
		}
	}

	// the page read gives the pause and the failure to the Topic's editors alone
	const { pauseReason, inspectionStatus, accessChange } = topic.inspectionRepository
	const failureReason = inspectionStatus === "failed" && !pauseReason ? topic.inspectionRepository.failureReason : null
	return (
		<>
			{/* Explain a change to GitHub access without hiding public results. */}
			{accessChange && (
				<InspectionRecovery key={topic.id} topicId={topic.id} reason={accessChange} elements={elements} />
			)}

			{/* the pause or the failure, then the line Check again left */}
			{pauseReason && <Line tone="error" text={toPauseLine(pauseReason)} />}
			{failureReason && <Line tone="muted" text={toFailureLine(failureReason)} />}
			{actionLine && <Line tone={actionLine.tone} text={actionLine.text} />}

			{/* Check again for an editor of a paused repository */}
			{topic.canEdit && pauseReason && pauseReason !== "unknown" && (
				<Inline>
					<Button
						variant="outline"
						label={REPOSITORY_ACTIONS_COPY.recheckInspectionRepository}
						isDisabled={isSending}
						onPress={() => void recheckInspectionRepository()}
					/>
				</Inline>
			)}
		</>
	)
}
