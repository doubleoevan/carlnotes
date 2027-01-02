import { sendInspectionReadPreview, sendInspectionStart, sendInspectionStop } from "@carlnotes/client/inspectionClient"
import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES, type InspectionReadPreview } from "@carlnotes/contracts/inspections"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentProps, type ComponentType, type ReactNode, useState } from "react"
import { type InspectionEstimates, useInspectionEstimates } from "../hooks/useInspectionEstimates"
import { type InspectionModelSelectProps, toInspectionModelField } from "../lib/inspectionModelOptions"
import { toInspectionStartRefusalLine } from "../lib/inspectionRepositoryActions"
import { inspectionReadReason, toRepositoryLineParts } from "../lib/inspectionRepositoryLine"
import { toInspectionOverageLabel } from "../lib/labels"
import { inspectionPriceText, NEW_INSPECTION_COPY } from "../lib/newInspection"
import type { InspectionRepositoryLineElements } from "./InspectionRepositoryLine"

export type InspectionStartButtonElements = {
	Repository: Pick<InspectionRepositoryLineElements, "Text" | "Link">
	// the window. its bottom row has the AI model dropdown at the left, and Cancel and Inspect at the right
	Dialog: ComponentType<{
		title: string
		description: ReactNode
		isEstimating: boolean
		payerNote?: string
		modelSelect?: ReactNode
		children: ReactNode
		onClose: () => void
		onConfirm?: () => void
	}>
	AiModelSelect: ComponentType<InspectionModelSelectProps>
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
 * Brew. It shows for whoever may start an Inspection, and the person confirms an estimate before the start. A start
 * refreshes the page again. While an Inspection runs it is the running label with a stop control. A start or a stop
 * holds its look until the page read shows the Inspection's status change, and a refusal or a failure shows as a
 * warning. A story gives its requests.
 */
export function InspectionStartButton({
	topic,
	requests = API_REQUESTS,
	onReloadTopicPage,
	onWarning,
	elements: { Trigger, Running, ...dialogElements },
}: {
	topic: InspectionStartTopic
	requests?: InspectionStartRequests
	onReloadTopicPage: () => void | Promise<void>
	onWarning: (message: string) => void
	elements: InspectionStartButtonElements
}) {
	// the open window's estimates, and the one that Inspect confirms
	const { inspectionEstimates, openEstimates, closeEstimates, chooseInspectionModel, chooseReadMode } =
		useInspectionEstimates({
			topicId: topic.id,
			pauseReason: topic.inspectionRepository?.pauseReason,
			sendReadPreview: requests.sendInspectionReadPreview,
		})
	const selectedEstimate = inspectionEstimates && toInspectionReadChoices(inspectionEstimates).selected

	// the send under way, which applies only while the latest Inspection's status is the one it was sent from
	const [pendingInspectionAction, setPendingInspectionAction] = useState<PendingInspectionAction | null>(null)
	const inspectionStatus = topic.inspectionRepository?.inspectionStatus ?? null
	const pendingAction = pendingInspectionAction?.fromStatus === inspectionStatus ? pendingInspectionAction.action : null

	// send the start or the stop, then read the page. a refusal, a stop with nothing running, or a failure clears the send
	const handleInspectionAction = async (action: PendingInspectionAction["action"]): Promise<void> => {
		setPendingInspectionAction({ action, fromStatus: inspectionStatus })
		try {
			if (action === "startInspection") {
				if (!selectedEstimate) {
					setPendingInspectionAction(null)
					return
				}
				closeEstimates()
				const startResult = await requests.sendInspectionStart(topic.id, selectedEstimate)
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
			<Trigger label={INSPECTION_START_BUTTON_COPY.startLabel} onPress={openEstimates} />
			{inspectionEstimates && (
				<InspectionReadDialog
					inspectionEstimates={inspectionEstimates}
					inspectionKind={topic.inspectionKind}
					repository={topic.inspectionRepository}
					elements={dialogElements}
					onChooseModel={chooseInspectionModel}
					onChooseReadMode={chooseReadMode}
					onClose={closeEstimates}
					onConfirm={() => void handleInspectionAction("startInspection")}
				/>
			)}
		</>
	)
}

// Both apps submit the exact signed estimate the person selected.
function InspectionReadDialog({
	inspectionEstimates,
	inspectionKind,
	repository,
	elements: { Dialog, Choice, Repository, AiModelSelect },
	onChooseModel,
	onChooseReadMode,
	onClose,
	onConfirm,
}: {
	inspectionEstimates: InspectionEstimates
	inspectionKind: InspectionStartTopic["inspectionKind"]
	repository: NonNullable<InspectionStartTopic["inspectionRepository"]>
	elements: Omit<InspectionStartButtonElements, "Trigger" | "Running">
	onChooseModel: (inspectionModel: ReleasedInspectionModel) => void
	onChooseReadMode: (readMode: InspectionReadPreview["mode"]) => void
	onClose: () => void
	onConfirm: () => void
}) {
	// the two inspections to choose from, with the prices hidden while the ones for another model load
	const { estimates, isEstimating, failedLine } = inspectionEstimates
	const { incremental, full, selected, reason } = toInspectionReadChoices(inspectionEstimates)
	const choiceProps = (
		estimate?: InspectionReadPreview,
	): Pick<ComponentProps<typeof Choice>, "cost" | "isSelected" | "onSelect"> => ({
		cost: estimate && `Estimate: ${isEstimating ? "…" : inspectionPriceText(estimate)}`,
		isSelected: !!estimate && selected === estimate,
		onSelect: estimate && (() => onChooseReadMode(estimate === full ? "full" : "incremental")),
	})

	// the AI models to choose from, and the estimates of another choice
	const modelField = toEstimateModelField(inspectionEstimates, inspectionKind)
	const handleModelChange = (value: string): void => {
		const chosenOption = modelField?.options.find((option) => option.value === value)
		if (chosenOption && chosenOption.value !== modelField?.value) {
			onChooseModel(chosenOption.value)
		}
	}

	return (
		<Dialog
			title={
				inspectionKind && inspectionKind !== "unknown"
					? `${INSPECTION_KIND_NAMES[inspectionKind]} Inspection`
					: "Inspection"
			}
			isEstimating={isEstimating}
			description={
				failedLine ??
				(isEstimating || !estimates ? (
					"Estimating inspection costs…"
				) : (
					<InspectionCommitLine estimate={estimates} repository={repository} elements={Repository} />
				))
			}
			payerNote={selected && toPayerNote(isEstimating ? { payer: selected.payer } : selected)}
			modelSelect={
				modelField && (
					<AiModelSelect
						{...modelField}
						label={NEW_INSPECTION_COPY.aiModelLabel}
						isDisabled={false}
						onChange={handleModelChange}
					/>
				)
			}
			onClose={onClose}
			onConfirm={selected && !isEstimating ? onConfirm : undefined}
		>
			{estimates && !failedLine && (
				<>
					<Choice
						label="Incremental inspection"
						detail={incremental ? "Check changes and revisit open issues." : reason}
						{...choiceProps(incremental)}
					/>
					<Choice
						label="Full inspection"
						detail={
							full
								? "Read all the selected code again."
								: "Only the owner can start a full inspection on their own key."
						}
						{...choiceProps(full)}
					/>
				</>
			)}
		</Dialog>
	)
}

// Returns the dropdown of AI models for the estimates, or null if the person can't choose. An own key runs its owner's
// model, so its estimate names none and hides the dropdown.
function toEstimateModelField(
	{ estimates, chosenInspectionModel }: InspectionEstimates,
	inspectionKind: InspectionStartTopic["inspectionKind"],
): ReturnType<typeof toInspectionModelField> | null {
	if (!estimates?.inspectionModel || !inspectionKind || inspectionKind === "unknown") {
		return null
	}
	return toInspectionModelField({ inspectionKind, inspectionModel: chosenInspectionModel ?? estimates.inspectionModel })
}

// Say whose money the inspection costs, or how far its price is over the person's own Budget.
function toPayerNote({ payer, overBudgetCents }: Pick<InspectionReadPreview, "payer" | "overBudgetCents">): string {
	if (overBudgetCents) {
		return `${toInspectionOverageLabel(overBudgetCents)}.`
	}
	return payer === "customer"
		? "The owner’s model key covers the inspection. The owner’s coffee fund covers the podcast and film."
		: "Your coffee fund pays for this inspection."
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

// An unchanged commit leaves only the full inspection. The selected inspection is the one that the person chose if the
// current estimates offer it, or else the incremental one.
function toInspectionReadChoices({ estimates, failedLine, chosenReadMode }: InspectionEstimates): {
	incremental?: InspectionReadPreview
	full?: InspectionReadPreview
	selected?: InspectionReadPreview
	reason: string
} {
	const unchanged = estimates && estimates.baseCommitSha === estimates.commitSha
	const incremental = estimates?.mode === "incremental" && !unchanged ? estimates : undefined
	const full = estimates?.fullInspection ?? (estimates?.mode === "full" && !unchanged ? estimates : undefined)
	const reason = unchanged
		? "No new commits since the last inspection."
		: (inspectionReadReason(estimates?.reasons) ?? "First full inspection is required.")

	// a failed estimate leaves nothing to start
	const selected = chosenReadMode === "full" ? (full ?? incremental) : (incremental ?? full)
	return { incremental, full, selected: failedLine ? undefined : selected, reason }
}
