import { authClient } from "@carlnotes/client/authClient"
import { toInvitePath } from "@carlnotes/contracts/seo"
import type { TransferPageReader, TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import { useVisitAction } from "@carlnotes/core/lib/visitActions"
import { cn } from "@carlnotes/nightshift/classNames"
import type { ReactNode } from "react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { LaunchLink } from "@/components/common/LaunchLink"
import { Button } from "@/components/primitives/button"
import { SessionLogo } from "@/components/session/SessionLogo"
import { OfferedInspectionCard } from "@/components/topicTransfer/OfferedInspectionCard"
import { OwnInspectionLinks } from "@/components/topicTransfer/OwnInspectionLinks"
import { TransferOfferActions } from "@/components/topicTransfer/TransferOfferActions"
import { usePageTitle } from "@/hooks/usePageTitle"
import { type TransferPageState, useTransferPage } from "@/hooks/useTransferPage"
import { SESSION_PAGE_CLASS } from "@/lib/styleClasses"
import {
	TRANSFER_PAGE_COPY,
	toEndedOfferLines,
	toNextInspectionLines,
	toOfferSenderLine,
	toPrivateRepositoryOfferTitle,
	toTakeoverLines,
} from "@/lib/topicTransferPage"

// an offer that has loaded, the requests of its page, and who reads it
type TransferOfferProps = {
	offerToken: string
	// the signed-in account's address, empty for a visitor
	userEmail: string
	transferPage: TransferPageResponse
	transferPageState: TransferPageState
}

/**
 * The page that the link of an offer opens, for a visitor and for a user. Opening the page accepts nothing.
 */
export function TopicTransferPage({ offerToken }: { offerToken: string }) {
	usePageTitle(TRANSFER_PAGE_COPY.pageTitle)
	const { data: session, isPending } = authClient().useSession()
	const transferPageState = useTransferPage({
		offerToken,
		userId: session?.user.id ?? null,
		isSessionPending: isPending,
	})
	const { transferPage, isLoadFailed, reloadTransferPage } = transferPageState
	useVisitAction(
		"visit_topic_transfer_viewed",
		transferPage && `${offerToken} ${transferPage.pageReader}`,
		transferPage ? { reader: transferPage.pageReader } : undefined,
	)

	// show the loading page until the offer has loaded
	if (transferPage === undefined && !isLoadFailed) {
		return <CoffeeLoading />
	}
	return (
		<main className={cn(SESSION_PAGE_CLASS, "max-w-5xl items-center")}>
			<SessionLogo />
			{isLoadFailed ? (
				<OfferNotice title={TRANSFER_PAGE_COPY.loadFailedTitle} line={TRANSFER_PAGE_COPY.loadFailedLine}>
					<TryAgainButton onTryAgain={reloadTransferPage} />
				</OfferNotice>
			) : transferPage ? (
				<TransferOffer
					offerToken={offerToken}
					userEmail={session?.user.email ?? ""}
					transferPage={transferPage}
					transferPageState={transferPageState}
				/>
			) : (
				<OfferNotice title={TRANSFER_PAGE_COPY.missingOfferTitle} line={TRANSFER_PAGE_COPY.missingOfferLine} />
			)}
			<LaunchLink label={TRANSFER_PAGE_COPY.docsLabel} href={TRANSFER_PAGE_COPY.docsPath} className="mt-10" />
		</main>
	)
}

// an offer in its state: ended, without a response from GitHub, of a private repository, or open with its report cards
function TransferOffer(props: TransferOfferProps) {
	const { offerToken, transferPage, transferPageState } = props
	if (transferPage.offerOutcome) {
		return <EndedOffer offerToken={offerToken} transferPage={transferPage} />
	}
	if (transferPage.repositoryAccess === "unavailable") {
		return (
			<OfferNotice title={TRANSFER_PAGE_COPY.githubUnavailableTitle} line={TRANSFER_PAGE_COPY.githubUnavailableLine}>
				<TryAgainButton onTryAgain={transferPageState.reloadTransferPage} />
			</OfferNotice>
		)
	}
	return transferPage.repositoryAccess === "private" ? <PrivateRepositoryOffer {...props} /> : <OpenOffer {...props} />
}

// the report cards side by side, or below each other on a phone. the recipient also reads the first issues, what comes
// next, and what a takeover gives them
function OpenOffer(props: TransferOfferProps) {
	const { transferPage, transferPageState } = props
	const { pageReader, repositoryName, offeredInspections } = transferPage
	const { transferEstimates, isEstimateFailed } = transferPageState
	const isRecipient = pageReader === "recipient"

	// what the next inspection reads and costs, for the recipient alone
	const toInspectionCardLines = ({ inspectionKind, reportCard }: (typeof offeredInspections)[number]): string[] => {
		if (!isRecipient) {
			return []
		}
		if (!transferEstimates && !isEstimateFailed) {
			return [TRANSFER_PAGE_COPY.estimatingLine]
		}
		const transferEstimate = transferEstimates?.estimates.find(
			(inspectionEstimate) => inspectionEstimate.inspectionKind === inspectionKind,
		)
		return toNextInspectionLines(transferEstimate?.estimate ?? null, reportCard?.gradedAt)
	}
	return (
		<>
			<h1 className="text-center text-2xl font-semibold text-balance">
				The first full inspection of <span className="wrap-anywhere">{repositoryName}</span> is already done
			</h1>
			<p className="text-muted-foreground mt-2 text-center text-sm">{toOfferSenderLine(transferPage)}</p>

			{/* the report cards */}
			<ul className="mt-8 flex w-full flex-wrap justify-center gap-4">
				{offeredInspections.map((offeredInspection) => (
					<li
						key={offeredInspection.inspectionKind}
						className={cn(
							"w-full",
							isRecipient ? "lg:w-[calc(50%-0.5rem)]" : "sm:w-[calc(50%-0.5rem)] lg:w-[calc(25%-0.75rem)]",
						)}
					>
						<OfferedInspectionCard
							offeredInspection={offeredInspection}
							pageReader={pageReader}
							nextInspectionLines={toInspectionCardLines(offeredInspection)}
						/>
					</li>
				))}
			</ul>

			{/* what the recipient gets */}
			{isRecipient && (
				<ul className="text-muted-foreground mt-8 flex max-w-2xl flex-col gap-2 text-sm sm:text-center">
					{toTakeoverLines({ ...transferPage, transferEstimates }).map((takeoverLine) => (
						<li key={takeoverLine}>{takeoverLine}</li>
					))}
				</ul>
			)}

			{/* what the reader can do next */}
			<div className="mt-8 flex w-full flex-col items-center">
				<TransferOfferActions {...props} />
			</div>
		</>
	)
}

// an offer whose repository the page may not name. the recipient connects GitHub to prove their access
function PrivateRepositoryOffer(props: TransferOfferProps) {
	const { transferPage } = props
	const noticeLineByReader: Partial<Record<TransferPageReader, string>> = {
		recipient: TRANSFER_PAGE_COPY.connectGithubLine,
		visitor: TRANSFER_PAGE_COPY.signInLine,
	}
	return (
		<OfferNotice title={toPrivateRepositoryOfferTitle(transferPage)} line={noticeLineByReader[transferPage.pageReader]}>
			<TransferOfferActions {...props} />
		</OfferNotice>
	)
}

// how an offer ended, with its Inspections for the person who owns them now
function EndedOffer({ offerToken, transferPage }: Pick<TransferOfferProps, "offerToken" | "transferPage">) {
	const { title, line } = toEndedOfferLines(transferPage)
	const isVisitorOfTakenOffer = transferPage.offerOutcome === "accepted" && transferPage.pageReader === "visitor"
	return (
		<OfferNotice title={title} line={line}>
			{isVisitorOfTakenOffer && (
				<Button asChild variant="outline">
					<AnchorLink href={`/login?next=${encodeURIComponent(toInvitePath(offerToken))}`}>
						{TRANSFER_PAGE_COPY.signInAction}
					</AnchorLink>
				</Button>
			)}
			{transferPage.ownTopics.length > 0 && <OwnInspectionLinks ownTopics={transferPage.ownTopics} />}
		</OfferNotice>
	)
}

// a title, the line under it, and what the reader can do next
function OfferNotice({ title, line, children }: { title: string; line?: string; children?: ReactNode }) {
	return (
		<div className="flex w-full flex-col items-center text-center">
			<h1 className="text-2xl font-semibold text-balance">{title}</h1>
			{line && <p className="text-muted-foreground mt-2 text-sm">{line}</p>}
			{children && <div className="mt-6 flex w-full flex-wrap justify-center gap-2">{children}</div>}
		</div>
	)
}

// a button that reads the offer again
function TryAgainButton({ onTryAgain }: { onTryAgain: () => void }) {
	return (
		<Button variant="outline" onClick={onTryAgain}>
			{TRANSFER_PAGE_COPY.tryAgainAction}
		</Button>
	)
}
