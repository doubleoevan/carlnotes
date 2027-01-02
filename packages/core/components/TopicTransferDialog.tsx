// the modal where an admin offers their Inspections to one person, and withdraws an open Transfer Offer
import type { OfferableTopic } from "@carlnotes/contracts/topicTransfers"
import type { ComponentType, ReactNode } from "react"
import type { PickedRecipient, TopicTransferState } from "../hooks/useTopicTransfer"
import { TOPIC_TRANSFER_COPY, toInspectionKindName, toOpenOfferLines, toTransferOfferLines } from "../lib/topicTransfer"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"
import type { UserSearchMenuProps } from "./UserSearchMenu"

// the frame, lines and buttons of each app's new inspection dialog, the search for a person, and the switch of an
// Inspection
export type TopicTransferDialogElements = Pick<NewInspectionDialogElements, "Frame" | "Line" | "Button" | "Actions"> & {
	UserSearchMenu: ComponentType<UserSearchMenuProps>
	Field: ComponentType<{ label: string; children: ReactNode }>
	// the detail is a muted line under the label
	InspectionSwitch: ComponentType<{
		label: string
		detail?: string
		isPicked: boolean
		isDisabled: boolean
		onToggle: () => void
	}>
	Lines: ComponentType<{ children: ReactNode }>
	Loading: ComponentType
}

type TopicTransferDialogProps = {
	// the Inspection whose menu opened the modal
	topicId: string
	signedInUserId: string
	topicTransferState: TopicTransferState
	onClose: () => void
	elements: TopicTransferDialogElements
}

/**
 * Shows the form that offers the Inspections of one repository to one person.
 * If the opened Inspection has an open Transfer Offer, the modal shows that offer with its Withdraw button instead.
 */
export function TopicTransferDialog({
	topicId,
	signedInUserId,
	topicTransferState,
	onClose,
	elements,
}: TopicTransferDialogProps) {
	const { topicTransfer, isLoadFailed, isRequestPending, errorLine } = topicTransferState
	const { Frame, Line, Button, Actions, Lines, Loading } = elements
	if (!topicTransfer) {
		return (
			<Frame title={TOPIC_TRANSFER_COPY.title} onClose={onClose}>
				{isLoadFailed ? (
					<>
						<Line tone="error" text={TOPIC_TRANSFER_COPY.loadFailedLine} />
						<Actions>
							<Button label={TOPIC_TRANSFER_COPY.tryAgainAction} onPress={topicTransferState.reloadTopicTransfer} />
						</Actions>
					</>
				) : (
					<Loading />
				)}
			</Frame>
		)
	}

	// hide the form if the opened Inspection has an open offer, because an Inspection has one open offer at most
	const { repositoryName, offerableTopics, openOffers } = topicTransfer
	const isOpenedInspectionOffered = openOffers.some(({ offeredTopics }) =>
		offeredTopics.some((offeredTopic) => offeredTopic.topicId === topicId),
	)
	const isOpenedInspectionOfferable = offerableTopics.some((offerableTopic) => offerableTopic.topicId === topicId)
	return (
		<Frame title={TOPIC_TRANSFER_COPY.title} description={repositoryName} onClose={onClose}>
			{/* each open offer of the repository, with its end date */}
			{openOffers.map((openOffer) => (
				<OpenTransferOffer
					key={openOffer.offeredTopics[0]?.topicId}
					offerLines={toOpenOfferLines(openOffer)}
					isDisabled={isRequestPending}
					onWithdraw={() => topicTransferState.withdrawOffer(openOffer)}
					elements={elements}
				/>
			))}
			{/* the person and the Inspections of a new offer */}
			{!isOpenedInspectionOffered && !isOpenedInspectionOfferable && (
				<Line tone="muted" text={TOPIC_TRANSFER_COPY.unfinishedInspectionLine} />
			)}
			{!isOpenedInspectionOffered && offerableTopics.length > 0 && (
				<NewTransferOfferForm
					offerableTopics={offerableTopics}
					signedInUserId={signedInUserId}
					topicTransferState={topicTransferState}
					elements={elements}
				/>
			)}
			{errorLine && (
				<Lines>
					<Line tone="error" text={errorLine} />
				</Lines>
			)}
		</Frame>
	)
}

// shows an open offer's person, Inspections and end date, and the button that withdraws the offer
function OpenTransferOffer({
	offerLines,
	isDisabled,
	onWithdraw,
	elements: { Line, Lines, Button, Actions },
}: Pick<TopicTransferDialogProps, "elements"> & { offerLines: string[]; isDisabled: boolean; onWithdraw: () => void }) {
	return (
		<>
			<Lines>
				{offerLines.map((offerLine) => (
					<Line key={offerLine} tone="muted" text={offerLine} />
				))}
			</Lines>
			<Actions>
				<Button
					variant="outline"
					label={TOPIC_TRANSFER_COPY.withdrawOfferAction}
					isDisabled={isDisabled}
					onPress={onWithdraw}
				/>
			</Actions>
		</>
	)
}

// shows the search for the recipient, a switch for each Inspection, what the transfer does, and the Send offer button
function NewTransferOfferForm({
	offerableTopics,
	signedInUserId,
	topicTransferState: { pickedTopicIds, recipient, isRequestPending, togglePickedTopic, pickRecipient, sendOffer },
	elements: { UserSearchMenu, Field, InspectionSwitch, Line, Lines, Button, Actions },
}: Pick<TopicTransferDialogProps, "signedInUserId" | "topicTransferState" | "elements"> & {
	offerableTopics: OfferableTopic[]
}) {
	const pickedTopics = offerableTopics.filter((offerableTopic) => pickedTopicIds.includes(offerableTopic.topicId))
	return (
		<>
			<Field label={TOPIC_TRANSFER_COPY.recipientLabel}>
				<UserSearchMenu
					signedInUserId={signedInUserId}
					label={TOPIC_TRANSFER_COPY.recipientLabel}
					placeholder={TOPIC_TRANSFER_COPY.recipientPlaceholder}
					{...toPickedPersonProps(recipient)}
					onPickUser={(user) => pickRecipient({ user })}
					onPickEmail={(email) => pickRecipient({ email })}
				/>
			</Field>
			<Field label={TOPIC_TRANSFER_COPY.inspectionsLabel}>
				{offerableTopics.map((offerableTopic) => (
					<InspectionSwitch
						key={offerableTopic.topicId}
						label={toInspectionKindName(offerableTopic.inspectionKind)}
						detail={offerableTopic.inspectionKind === "security" ? TOPIC_TRANSFER_COPY.securityFindingsLine : undefined}
						isPicked={pickedTopicIds.includes(offerableTopic.topicId)}
						isDisabled={isRequestPending}
						onToggle={() => togglePickedTopic(offerableTopic.topicId)}
					/>
				))}
			</Field>
			{pickedTopics.length > 0 && (
				<Lines>
					{toTransferOfferLines(pickedTopics, new Date()).map((offerLine) => (
						<Line key={offerLine} tone="muted" text={offerLine} />
					))}
				</Lines>
			)}
			<Actions>
				<Button
					label={isRequestPending ? TOPIC_TRANSFER_COPY.sendingOfferAction : TOPIC_TRANSFER_COPY.sendOfferAction}
					isDisabled={isRequestPending || !recipient || pickedTopics.length === 0}
					onPress={sendOffer}
				/>
			</Actions>
		</>
	)
}

// returns the props that show the picked recipient in the search field
function toPickedPersonProps(
	recipient: PickedRecipient | null,
): Pick<UserSearchMenuProps, "pickedUser" | "pickedEmail"> {
	if (!recipient) {
		return {}
	}
	return "user" in recipient ? { pickedUser: recipient.user } : { pickedEmail: recipient.email }
}
