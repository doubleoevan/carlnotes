import { authClient } from "@carlnotes/client/authClient"
import { startGithubInstallation } from "@carlnotes/client/inspectionClient"
import { toInvitePath, toTopicPath } from "@carlnotes/contracts/seo"
import type { TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import { REQUEST_FAILED_TEXT } from "@carlnotes/core/lib/sessionCopy"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ConfirmDialog } from "@/components/common/pageDialogs"
import { Button } from "@/components/primitives/button"
import { signOutAndReload } from "@/components/session/signOut"
import { toSignupHref } from "@/components/session/signupPrompts"
import { OwnInspectionLinks } from "@/components/topicTransfer/OwnInspectionLinks"
import type { TransferPageState } from "@/hooks/useTransferPage"
import {
	TRANSFER_ACCEPT_REFUSAL_LINES,
	TRANSFER_PAGE_COPY,
	toConfirmEmailLine,
	toVerificationLinkSentLine,
} from "@/lib/topicTransferPage"
import { saveGithubReturnPath } from "@/stores/githubReturnPathStore"

type TransferOfferActionsProps = {
	offerToken: string
	// the signed-in user's address, empty for a visitor
	userEmail: string
	transferPage: TransferPageResponse
	transferPageState: TransferPageState
}

/**
 * What a person can do with an open offer. The recipient answers it, or connects GitHub for a private repository. The
 * sender opens the Inspections that they still own, and everybody else gets to the recipient's account first.
 */
export function TransferOfferActions({
	offerToken,
	userEmail,
	transferPage,
	transferPageState,
}: TransferOfferActionsProps) {
	switch (transferPage.pageReader) {
		case "visitor":
			return <TransferSignInButton offerToken={offerToken} />
		case "unverifiedUser":
			return <TransferConfirmEmailStep offerToken={offerToken} userEmail={userEmail} />
		case "otherUser":
			return <SwitchAccountLine />
		case "sender":
			return <OwnInspectionLinks ownTopics={transferPage.ownTopics} />
		case "recipient":
			return transferPage.repositoryAccess === "private" ? (
				<TransferConnectGithubStep offerToken={offerToken} />
			) : (
				<TransferAnswerButtons {...transferPageState} />
			)
	}
}

// a visitor's button, which leads through sign-up or sign-in and back to this page
function TransferSignInButton({ offerToken }: { offerToken: string }) {
	return (
		<Button asChild size="lg" className="w-full sm:w-auto">
			<AnchorLink href={toSignupHref("inspection-transfer", toInvitePath(offerToken))}>
				{TRANSFER_PAGE_COPY.acceptAction}
			</AnchorLink>
		</Button>
	)
}

// the line for an account that the offer doesn't name, with a button that logs out
function SwitchAccountLine() {
	return (
		<p className="text-muted-foreground text-center text-sm">
			{TRANSFER_PAGE_COPY.otherUserLine}
			<button type="button" className="sentence-link" onClick={() => void signOutAndReload()}>
				{TRANSFER_PAGE_COPY.signOutAction}
			</button>
			{TRANSFER_PAGE_COPY.otherUserFollowUp}
		</p>
	)
}

// the step of an account whose address isn't confirmed yet. the link in the email opens this page again
function TransferConfirmEmailStep({ offerToken, userEmail }: { offerToken: string; userEmail: string }) {
	const verificationLinkMutation = useMutation({
		mutationFn: async () => {
			const { error } = await authClient().sendVerificationEmail({
				email: userEmail,
				callbackURL: toInvitePath(offerToken),
			})
			if (error) {
				throw new Error(error.message ?? "the verification link was refused")
			}
		},
	})
	return (
		<div className="flex flex-col items-center gap-4 text-center text-sm">
			<p className="text-muted-foreground max-w-md">{toConfirmEmailLine(userEmail)}</p>
			{verificationLinkMutation.isSuccess ? (
				<p role="status">{toVerificationLinkSentLine(userEmail)}</p>
			) : (
				<Button
					variant="outline"
					disabled={verificationLinkMutation.isPending}
					onClick={() => verificationLinkMutation.mutate()}
				>
					{TRANSFER_PAGE_COPY.sendLinkAction}
				</Button>
			)}
			{verificationLinkMutation.isError && <ErrorLine>{TRANSFER_PAGE_COPY.sendLinkFailedLine}</ErrorLine>}
		</div>
	)
}

// the recipient's button that connects GitHub for a private repository. a press saves the page's path for the way back
function TransferConnectGithubStep({ offerToken }: { offerToken: string }) {
	const connectGithubMutation = useMutation({
		mutationFn: startGithubInstallation,
		onSuccess: (installationUrl) => {
			saveGithubReturnPath(toInvitePath(offerToken))
			window.location.assign(installationUrl)
		},
	})
	return (
		<div className="flex flex-col items-center gap-4">
			<Button size="lg" disabled={connectGithubMutation.isPending} onClick={() => connectGithubMutation.mutate()}>
				{TRANSFER_PAGE_COPY.connectGithubAction}
			</Button>
			{connectGithubMutation.isError && <ErrorLine>{TRANSFER_PAGE_COPY.connectGithubFailedLine}</ErrorLine>}
		</div>
	)
}

// the recipient's two answers, with why the last answer changed nothing
function TransferAnswerButtons({
	isAcceptingOffer,
	acceptOffer,
	declineOffer,
	refusedAnswer,
	isAnswerFailed,
}: Pick<TransferPageState, "isAcceptingOffer" | "acceptOffer" | "declineOffer" | "refusedAnswer" | "isAnswerFailed">) {
	const [isDeclineDialogOpen, setIsDeclineDialogOpen] = useState(false)
	const existingTopic = refusedAnswer?.existingTopic
	const handleDeclineOffer = async (): Promise<void> => {
		await declineOffer()
		setIsDeclineDialogOpen(false)
	}
	return (
		<div className="flex w-full flex-col items-center gap-3 sm:w-auto">
			<Button size="lg" className="w-full sm:w-auto" disabled={isAcceptingOffer} onClick={acceptOffer}>
				{isAcceptingOffer ? TRANSFER_PAGE_COPY.acceptingAction : TRANSFER_PAGE_COPY.acceptAction}
			</Button>
			<Button variant="ghost" disabled={isAcceptingOffer} onClick={() => setIsDeclineDialogOpen(true)}>
				{TRANSFER_PAGE_COPY.declineAction}
			</Button>

			{/* why nothing changed, with the inspection that the recipient already has */}
			{isAnswerFailed && <ErrorLine>{REQUEST_FAILED_TEXT}</ErrorLine>}
			{refusedAnswer && (
				<ErrorLine>
					{TRANSFER_ACCEPT_REFUSAL_LINES[refusedAnswer.refusal]}{" "}
					{existingTopic && (
						<AnchorLink
							href={toTopicPath({ id: existingTopic.topicId, name: existingTopic.topicName })}
							className="sentence-link"
						>
							{TRANSFER_PAGE_COPY.openOwnInspectionAction}
						</AnchorLink>
					)}
				</ErrorLine>
			)}
			{isDeclineDialogOpen && (
				<ConfirmDialog
					title={TRANSFER_PAGE_COPY.declineTitle}
					confirmLabel={TRANSFER_PAGE_COPY.declineConfirmAction}
					cancelLabel={TRANSFER_PAGE_COPY.declineCancelAction}
					onConfirm={handleDeclineOffer}
					onClose={() => setIsDeclineDialogOpen(false)}
				>
					{TRANSFER_PAGE_COPY.declineBody}
				</ConfirmDialog>
			)}
		</div>
	)
}

// the line that says why a request changed nothing
function ErrorLine({ children }: { children: React.ReactNode }) {
	return (
		<p role="alert" className="text-destructive text-center text-sm">
			{children}
		</p>
	)
}
