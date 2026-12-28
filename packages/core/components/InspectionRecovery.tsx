import { sendInspectionRepositoryCheck } from "@carlnotes/client/inspectionClient"
import { useState } from "react"
import { REPOSITORY_ACTIONS_COPY } from "../lib/inspectionRepositoryActions"
import type { InspectionRepositoryActionsElements } from "./InspectionRepositoryActions"

const recoveryMessages = {
	moved:
		"The repository moved. Choose Connect GitHub to start Inspections on push. Until then, Carl uses your plan’s schedule unless you paused it.",
	removed:
		"GitHub App access was removed. Carl won’t start new Inspections until you reconnect. Your reports are still available.",
	lost: "GitHub App access to this private repository was removed. Reconnect to open the Inspection.",
	private: "This repository became private. Carl paused Inspections and made this Topic private.",
	deleted: "GitHub reported that this repository was deleted. Carl paused Inspections and made this Topic private.",
	unavailable:
		"GitHub couldn’t find this repository. It may be private or deleted. If it’s public again, choose Check again.",
}

type Props = {
	topicId: string
	reason: keyof typeof recoveryMessages
	canCheck?: boolean
	onReload?: () => void | Promise<void>
	elements: InspectionRepositoryActionsElements
}

/**
 * Offer the owner recovery without requiring access to an Inspection report.
 */
export function InspectionRecovery({ topicId, reason, canCheck, onReload, elements }: Props) {
	const { Inline, Line, Button, connectGithub } = elements
	const [isRecovering, setIsRecovering] = useState(false)
	const [recoveryError, setRecoveryError] = useState("")
	const runRecoveryAction = async (recoveryAction: "connect" | "check"): Promise<void> => {
		setIsRecovering(true)
		setRecoveryError("")
		try {
			if (recoveryAction === "check") {
				const repositoryCheck = await sendInspectionRepositoryCheck(topicId)
				if (repositoryCheck.pauseReason) {
					setRecoveryError(REPOSITORY_ACTIONS_COPY.stillPausedLine)
				}
				await onReload?.()
			} else {
				await connectGithub?.()
			}
		} catch {
			setRecoveryError(
				recoveryAction === "check" ? REPOSITORY_ACTIONS_COPY.failedLine : "Couldn’t connect GitHub. Try again.",
			)
		} finally {
			setIsRecovering(false)
		}
	}

	return (
		<>
			{/* Explain the change before offering recovery. */}
			<Line tone="muted" text={recoveryMessages[reason]} />
			<Inline>
				{connectGithub && (
					<Button
						variant="outline"
						label="Connect GitHub"
						isDisabled={isRecovering}
						onPress={() => void runRecoveryAction("connect")}
					/>
				)}
				{canCheck && (
					<Button
						variant="outline"
						label="Check again"
						isDisabled={isRecovering}
						onPress={() => void runRecoveryAction("check")}
					/>
				)}
			</Inline>
			{recoveryError && <Line tone="error" text={recoveryError} />}
		</>
	)
}
