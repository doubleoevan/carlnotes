import { sendInspectionReadPreview, sendInspectionStart, sendInspectionStop } from "@carlnotes/client/inspectionClient"
import { INSPECTION_KIND_NAMES, type InspectionReadPreview } from "@carlnotes/contracts/inspections"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentProps, type ComponentType, type ReactNode, useEffect, useRef, useState } from "react"
import { toInspectionEstimateFailedLine, toInspectionStartRefusalLine } from "../lib/inspectionRepositoryActions"
import { inspectionReadReason, toRepositoryLineParts } from "../lib/inspectionRepositoryLine"
import { toInspectionOverageLabel } from "../lib/labels"
import { inspectionPriceText } from "../lib/newInspection"
import type { InspectionRepositoryLineElements } from "./InspectionRepositoryLine"

type InspectionEstimates = Awaited<ReturnType<typeof sendInspectionReadPreview>>
type InspectionDialogState = {
	topicId: string
	estimates?: InspectionEstimates
	selected?: InspectionReadPreview
	failed?: boolean
}

export type InspectionStartButtonElements = {
	Repository: Pick<InspectionRepositoryLineElements, "Text" | "Link">
	Dialog: ComponentType<{
		title: string
		description: ReactNode
		isEstimating: boolean
		payerNote?: string
		children: ReactNode
		onClose: () => void
		onConfirm?: () => void
	}>
	Choice: ComponentType<{ label: string; detail: string; cost?: string; isSelected: boolean; onSelect?: () => void }>
	Trigger: ComponentType<{ label: string; onPress: () => void }>
	Running: ComponentType<{ label: string; stopLabel: string; onStop: (() => void) | null }>
}

// the button's start and stop, which a story answers in place of the api
export type InspectionStartRequests = {
	sendInspectionReadPreview: typeof sendInspectionReadPreview
	sendInspectionStart: typeof sendInspectionStart
	sendInspectionStop: typeof sendInspectionStop
}

// the api's start and stop
const API_REQUESTS: InspectionStartRequests = { sendInspectionStart, sendInspectionStop, sendInspectionReadPreview }

// the fields of the page read that the button reads
type InspectionStartTopic = Pick<TopicResponse, "id" | "canStartInspection" | "inspectionRepository" | "inspectionKind">

// the texts of the button, which every Inspection shares
const INSPECTION_START_BUTTON_COPY = TOPIC_KIND_DEFINITIONS.inspection.startButton

// a start or a stop sent, and the latest Inspection's status when it was sent
type PendingInspectionAction = { action: "startInspection" | "stopInspection"; fromStatus: string | null }

/**
 * An inspection Topic's Inspect button at the top right of its page, in the slot where a Topic that runs Scans has
 * Brew. It shows for whoever may start an Inspection, and the reader confirms a inspection estimate before starting. A start refreshes the
 * page again. While an Inspection runs it is the running label with a stop control. A start or a stop holds its look
 * until the page read shows the Inspection's status change, and a refusal or a failure shows as a warning. A story
 * gives its requests.
 */
export function InspectionStartButton({
	topic,
	requests = API_REQUESTS,
	onReloadTopicPage,
	onWarning,
	elements: { Trigger, Running, Dialog, Choice, Repository },
}: {
	topic: InspectionStartTopic
	requests?: InspectionStartRequests
	onReloadTopicPage: () => void | Promise<void>
	onWarning: (message: string) => void
	elements: InspectionStartButtonElements
}) {
	// the send under way, which applies only while the latest Inspection's status is the one it was sent from
	const [dialog, setDialog] = useState<InspectionDialogState | null>(null)
	const activeDialog = dialog?.topicId === topic.id ? dialog : null
	const selected = activeDialog?.selected
	const [pendingInspectionAction, setPendingInspectionAction] = useState<PendingInspectionAction | null>(null)
	const inspectionStatus = topic.inspectionRepository?.inspectionStatus ?? null
	const pendingAction = pendingInspectionAction?.fromStatus === inspectionStatus ? pendingInspectionAction.action : null

	// send the start or the stop, then read the page. a refusal, a stop with nothing running, or a failure clears the send
	const handleInspectionAction = async (action: PendingInspectionAction["action"]): Promise<void> => {
		setPendingInspectionAction({ action, fromStatus: inspectionStatus })
		try {
			if (action === "startInspection") {
				if (!selected) {
					setPendingInspectionAction(null)
					return
				}
				setDialog(null)
				const startResult = await requests.sendInspectionStart(topic.id, selected)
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
			onWarning(
				action === "startInspection"
					? INSPECTION_START_BUTTON_COPY.startFailedText
					: INSPECTION_START_BUTTON_COPY.stopFailedText,
			)
		}
	}

	// A late response belongs only to the opening that requested it, and a closed dialog ends its polls.
	const estimateAbortController = useRef<AbortController | null>(null)
	useEffect(() => () => estimateAbortController.current?.abort(), [])
	const closeInspectionDialog = (): void => {
		estimateAbortController.current?.abort()
		setDialog(null)
	}
	const openInspection = async (): Promise<void> => {
		estimateAbortController.current?.abort()
		const abortController = new AbortController()
		estimateAbortController.current = abortController
		const pending = { topicId: topic.id }
		setDialog(pending)
		try {
			const estimates = await requests.sendInspectionReadPreview(topic.id, { signal: abortController.signal })
			const { incremental, full } = toInspectionReadChoices(estimates)
			setDialog((current) => (current === pending ? { ...pending, estimates, selected: incremental ?? full } : current))
		} catch {
			setDialog((current) => (current === pending ? { ...pending, failed: true } : current))
		}
	}
	// a Topic without a repository, or a reader who may not start an Inspection and sees none running, shows nothing
	const canStartInspection = topic.canStartInspection === true
	const isRunning = inspectionStatus === "running" || pendingAction === "startInspection"
	if (!topic.inspectionRepository || !(isRunning || canStartInspection)) {
		return null
	}
	if (isRunning) {
		const canStop = canStartInspection && pendingAction === null
		return (
			<Running
				label={
					topic.inspectionRepository.isWaitingForRead
						? "Waiting to read the repository…"
						: INSPECTION_START_BUTTON_COPY.runningLabel
				}
				stopLabel={INSPECTION_START_BUTTON_COPY.stopLabel}
				onStop={canStop ? () => void handleInspectionAction("stopInspection") : null}
			/>
		)
	}

	return (
		<>
			<Trigger label={INSPECTION_START_BUTTON_COPY.startLabel} onPress={() => void openInspection()} />
			{activeDialog && (
				<InspectionReadDialog
					activeDialog={activeDialog}
					kind={topic.inspectionKind}
					repository={topic.inspectionRepository}
					elements={{ Dialog, Choice, Repository }}
					onSelect={(inspection) => setDialog({ ...activeDialog, selected: inspection })}
					onClose={closeInspectionDialog}
					onConfirm={() => void handleInspectionAction("startInspection")}
				/>
			)}
		</>
	)
}

// Both apps submit the exact signed estimate the reader selected.
function InspectionReadDialog({
	activeDialog,
	kind,
	repository,
	elements: { Dialog, Choice, Repository },
	onSelect: selectInspectionRead,
	onClose,
	onConfirm,
}: {
	activeDialog: InspectionDialogState
	kind: InspectionStartTopic["inspectionKind"]
	repository: NonNullable<InspectionStartTopic["inspectionRepository"]>
	elements: Pick<InspectionStartButtonElements, "Dialog" | "Choice" | "Repository">
	onSelect: (inspection: InspectionReadPreview) => void
	onClose: () => void
	onConfirm: () => void
}) {
	const { estimates, selected } = activeDialog
	const { incremental, full, reason } = toInspectionReadChoices(estimates)
	function choiceProps(
		estimate?: InspectionReadPreview,
	): Pick<ComponentProps<typeof Choice>, "cost" | "isSelected" | "onSelect"> {
		return {
			cost: estimate && `Estimate: ${inspectionPriceText(estimate)}`,
			isSelected: !!estimate && selected === estimate,
			onSelect: estimate ? () => selectInspectionRead(estimate) : undefined,
		}
	}
	return (
		<Dialog
			title={kind && kind !== "unknown" ? `${INSPECTION_KIND_NAMES[kind]} Inspection` : "Inspection"}
			isEstimating={!estimates && !activeDialog.failed}
			description={
				activeDialog.failed ? (
					toInspectionEstimateFailedLine(repository.pauseReason)
				) : estimates ? (
					<InspectionCommitLine estimate={estimates} repository={repository} elements={Repository} />
				) : (
					"Estimating inspection costs…"
				)
			}
			payerNote={
				selected?.overBudgetCents
					? `${toInspectionOverageLabel(selected.overBudgetCents)}.`
					: selected?.payer === "customer"
						? "The owner’s model key covers the inspection. The coffee fund covers the podcast and film."
						: undefined
			}
			onClose={onClose}
			onConfirm={selected ? onConfirm : undefined}
		>
			{estimates && (
				<>
					<Choice
						label="Incremental inspection"
						detail={incremental ? "Check changes and revisit open issues." : reason}
						{...choiceProps(incremental)}
					/>
					<Choice
						label="Full inspection"
						detail={full ? "Read all the selected code again." : "Only the owner can request a full inspection."}
						{...choiceProps(full)}
					/>
				</>
			)}
		</Dialog>
	)
}

// Use the full GitHub SHA for each destination and show seven characters as in the repository header.
function InspectionCommitLine({
	estimate,
	repository,
	elements: { Link, Text },
}: {
	estimate: InspectionReadPreview
	repository: NonNullable<InspectionStartTopic["inspectionRepository"]>
	elements: InspectionStartButtonElements["Repository"]
}) {
	const { commitSha, baseCommitSha } = estimate
	const { repositoryUrl } = toRepositoryLineParts(repository)
	const share = Number(((100 * estimate.changedBytes) / estimate.totalBytes).toFixed(2))
	return (
		<>
			<Text tone="muted" text="Commit " />
			<Link isCode label={commitSha.slice(0, 7)} href={`${repositoryUrl}/commit/${commitSha}`} />
			{baseCommitSha && baseCommitSha !== commitSha && (
				<>
					<Text tone="muted" text={` · ${share}% changed since `} />
					<Link isCode label={baseCommitSha.slice(0, 7)} href={`${repositoryUrl}/commit/${baseCommitSha}`} />
				</>
			)}
		</>
	)
}

// An unchanged commit requires an owner's explicit full inspection. A mandatory full inspection is available to editors too.
function toInspectionReadChoices(estimates?: InspectionEstimates): {
	incremental?: InspectionReadPreview
	full?: InspectionReadPreview
	reason: string
} {
	const unchanged = estimates && estimates.baseCommitSha === estimates.commitSha
	const incremental = estimates?.mode === "incremental" && !unchanged ? estimates : undefined
	const full = estimates?.fullInspection ?? (estimates?.mode === "full" && !unchanged ? estimates : undefined)
	const reason = unchanged
		? "No new commits since the last inspection."
		: (inspectionReadReason(estimates?.reasons) ?? "First full inspection is required.")
	return { incremental, full, reason }
}
