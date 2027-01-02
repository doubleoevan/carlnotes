// one Inspection Finding's popup, opened from its row in the findings list or from the podcast chapter that narrates
// it: its title linked to its lines on GitHub, the metadata line with the chapter's pills, the reader's thumbs with the
// words beside them, the issue, the code, the fix, and its Fix Prompt, with the actions the page read allows
import {
	type InspectionDismissalReason,
	type InspectionFinding,
	type InspectionFindingStatus,
	type InspectionPackageChangePage,
	toInspectionIssueTitle,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { FINDING_RATING_NOTE_LIMIT } from "@carlnotes/contracts/payloads"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { type ComponentType, type ReactNode, useState } from "react"
import type { InspectionFindingRating, InspectionFindingUpdate } from "../hooks/useInspectionFindingActions"
import {
	type RepositoryCommit,
	toInspectionFindingCommit,
	toPermalinkRepository,
} from "../lib/inspectionRepositoryLine"
import {
	ISSUE_DISMISSAL_REASON_CHOICES,
	toInspectionFindingActions,
	toInspectionFindingCodeLabel,
	toInspectionPopupMetadata,
} from "../lib/inspectionTopicPage"
import { InspectionPackageChangeInfo } from "./InspectionPackageChangeInfo"
import { RadioGroup, type RadioGroupElements } from "./RadioGroup"
import type { Rating } from "./RatingThumbs"
import { FINDING_RATING_COPY, type RatingWithFeedbackProps, toRatingFeedback } from "./RatingWithFeedback"

// the tones of the popup's text: the finding's prose, a muted note, and an error
type FindingInfoTextTone = "body" | "muted" | "error"

// each app's heading, metadata line, divided sections, labelled section, text, link, wrapping row, the update buttons'
// row, buttons, radio group, the rating, and the dialog that confirms a dismissal
export type InspectionFindingInfoElements = {
	// the host's icon and the title linked out to the finding's lines, with the metadata line under the title, and the chapter's pills after the commit if given
	Heading: ComponentType<{ title: string; href: string; host: string; pills?: ReactNode; children: ReactNode }>
	// the host's icon and the source's name if a host is given, the host unless a file's name is given, then each text,
	// dot-separated, then "at" and the commit if given, with its subject as a tooltip on the web
	Metadata: ComponentType<{
		host?: string
		sourceName?: string
		sourceHref?: string
		texts: string[]
		commit?: RepositoryCommit | null
	}>
	// the sections and the Fix Prompt, or the update buttons' row without one, with a divider line between each two
	Sections: ComponentType<{ children: ReactNode }>
	Section: ComponentType<{ label: string; children: ReactNode }>
	Text: ComponentType<{ text: string; tone: FindingInfoTextTone }>
	Link: ComponentType<{ label: string; href: string }>
	Inline: ComponentType<{ children: ReactNode }>
	// the update buttons, which keep to the right of their row
	Actions: ComponentType<{ children: ReactNode }>
	Button: ComponentType<{
		label: string
		onPress: () => void
		isDisabled?: boolean
		variant?: "default" | "outline" | "ghost"
	}>
	RadioGroup: RadioGroupElements
	// the reader's rating: the field and the thumbs, with no title over them
	Rating: ComponentType<RatingWithFeedbackProps>
	// the dialog over the popup with its title and description, which holds the reason and the two buttons
	DismissDialog: ComponentType<{ title: string; description: string; onClose: () => void; children: ReactNode }>
}

// the words of the popup's sections and controls
const FINDING_INFO_COPY = {
	issue: "The issue",
	fix: "The fix",
	code: "The code",
	dependency: "The dependency",
	prompt: "The prompt",
	note: "Note",
	markFixed: "Mark fixed",
	dismiss: "Dismiss",
	dismissTitle: "Dismiss this issue?",
	dismissDescription: "It moves out of the open issues to Dismissed, where you can restore it.",
	dismissReasonLabel: "Why dismiss it?",
	confirmDismiss: "Dismiss issue",
	cancel: "Cancel",
	reopen: "Reopen",
	restore: "Restore",
} as const

// The app places feedback and the update buttons at the end of the Fix Prompt.
export type RenderFixPrompt = (
	finding: InspectionFinding,
	findingActions: ReactNode,
	packageChangeActionId?: string,
) => ReactNode

// the finding, whether an update of it is under way and the line of a failed one, what the reader may do, the chapter's
// pills, the app's Fix Prompt, the update and the thumbs, and
// each app's elements
export type InspectionFindingInfoProps = {
	finding: InspectionFinding
	isUpdating: boolean
	errorLine?: string | null
	canRate: boolean
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
	chapterPill?: ReactNode
	renderFixPrompt?: RenderFixPrompt

	onUpdate: (findingUpdate: InspectionFindingUpdate) => void
	onRate: (rating: InspectionFindingRating, note?: string) => void
	elements: InspectionFindingInfoElements
}

// A historical package change can lack a saved finding. It has evidence but no ID for ratings or updates.
type PackageEvidenceProps = {
	packageChange: InspectionPackageChange
	href: string
	snapshot?: Pick<NonNullable<InspectionPackageChangePage["packageInspectionSnapshot"]>, "repository" | "commitSha">
	elements: InspectionFindingInfoElements
}

/** One popup for every inspection kind, from both the Issues list and the chapter that narrates an issue. */
export function InspectionFindingInfo(props: InspectionFindingInfoProps | PackageEvidenceProps) {
	// All kinds use the same header, sections and controls. Only their evidence varies.
	const { elements } = props
	const { Heading, Metadata, Sections, Section, Text, Link } = elements
	const saved = "finding" in props ? props : undefined
	const { title, href, texts, issue, source, evidence } = toIssueDetails(props)
	const finding = saved?.finding
	return (
		<>
			<Heading title={title} href={href} host={toHostWithoutWww(href)} pills={saved?.chapterPill}>
				<Metadata texts={texts} commit={finding && toInspectionFindingCommit(finding)} />
			</Heading>
			{saved?.errorLine && <Text tone="error" text={saved.errorLine} />}
			<Sections>
				{issue && (
					<Section label={FINDING_INFO_COPY.issue}>
						<Text tone="body" text={issue} />
						{evidence}
					</Section>
				)}
				<Section label={source.label}>
					<Link label={source.name} href={source.href} />
					{finding?.skillEntries?.map((entry) => (
						<Link
							key={`${entry.revision} ${entry.installedPackageVersion} ${entry.migrationTarget}`}
							href={entry.source}
							label={`${entry.skillName} · ${entry.api}`}
						/>
					))}
				</Section>
				{finding && (
					<Section label={FINDING_INFO_COPY.fix}>
						<Text tone="body" text={finding.fix} />
					</Section>
				)}
				{finding?.note && (
					<Section label={FINDING_INFO_COPY.note}>
						<Text tone="muted" text={finding.note} />
					</Section>
				)}
				{saved && toIssueControls(saved)}
			</Sections>
		</>
	)
}

// The type-specific details fill the same two sections in every issue popup.
function toIssueDetails(props: InspectionFindingInfoProps | PackageEvidenceProps) {
	if ("packageChange" in props) {
		return toPackageDetails(props, ["Open", ...props.packageChange.packageChangeKinds])
	}

	// A saved issue links to the verified declaration or use at the inspected commit.
	const { finding: inspectionFinding, elements } = props
	const texts = toInspectionPopupMetadata(inspectionFinding)
	const href = inspectionFinding.permalink
	if (inspectionFinding.packageChange) {
		const snapshot = {
			repository: toPermalinkRepository(href) ?? undefined,
			commitSha: inspectionFinding.lastSeenCommitSha,
		}
		return toPackageDetails({ packageChange: inspectionFinding.packageChange, href, snapshot, elements }, texts)
	}
	return {
		title: toInspectionIssueTitle({ inspectionFinding }),
		href,
		texts,
		issue: inspectionFinding.title ? inspectionFinding.mechanism : undefined,
		source: { label: FINDING_INFO_COPY.code, name: toInspectionFindingCodeLabel(inspectionFinding), href },
		evidence: null,
	}
}

function toPackageDetails({ packageChange, href, snapshot, elements }: PackageEvidenceProps, texts: string[]) {
	return {
		title: packageChange.packageChangeSummary,
		href,
		texts,
		issue: packageChange.packageChangeReason,
		source: {
			label: FINDING_INFO_COPY.dependency,
			name: packageChange.packageName,
			href: packageChange.packageRepositoryUrl ?? packageChange.packageEvidenceUrl,
		},
		evidence: (
			<InspectionPackageChangeInfo
				packageChange={packageChange}
				repository={snapshot?.repository}
				commitSha={snapshot?.commitSha}
				elements={elements}
			/>
		),
	}
}

// Place feedback and updates below the optional Fix Prompt, even when it fails to load.
function toIssueControls({
	finding,
	isUpdating,
	canRate,
	canReadFixPrompts,
	canUpdateInspectionFindings,
	renderFixPrompt,
	onUpdate,
	onRate,
	elements,
}: InspectionFindingInfoProps): ReactNode {
	// Keep each permission independent of the reader’s access to the Fix Prompt.
	const actions = toInspectionFindingActions({ status: finding.status, canReadFixPrompts, canUpdateInspectionFindings })
	const updateActions = actions.some((action) => action !== "fixPrompt") && (
		<FindingUpdateActions
			status={finding.status}
			actions={actions}
			isUpdating={isUpdating}
			onUpdate={onUpdate}
			elements={elements}
		/>
	)
	// Keep feedback after the recommendations, directly above the available update buttons.
	const findingActions = (canRate || updateActions) && (
		<>
			{canRate && (
				<InspectionFindingRatingEditor key={finding.id} finding={finding} Rating={elements.Rating} onRate={onRate} />
			)}

			{updateActions}
		</>
	)
	if (actions.includes("fixPrompt") && renderFixPrompt) {
		return (
			<elements.Section label={FINDING_INFO_COPY.prompt}>
				{renderFixPrompt(finding, findingActions, finding.packageChange?.packageChangeActionId)}
			</elements.Section>
		)
	}
	return findingActions
}

// dismiss, mark fixed, and restore, as the page read allows: Reopen for a finding marked fixed and Restore for a
// dismissed one. a dismissal asks for its reason in a dialog before it is sent
function FindingUpdateActions({
	status,
	actions,
	isUpdating,
	onUpdate,
	elements: { Inline, Actions, Button, RadioGroup: radioGroupElements, DismissDialog },
}: {
	status: InspectionFindingStatus
	actions: ReturnType<typeof toInspectionFindingActions>
	isUpdating: boolean
	onUpdate: (findingUpdate: InspectionFindingUpdate) => void
	elements: InspectionFindingInfoElements
}) {
	// the reason picked while the dismissal dialog is open, or null while it is closed
	const [issueDismissalReason, setIssueDismissalReason] = useState<InspectionDismissalReason | null>(null)
	const updateActions = actions.filter((action) => action !== "fixPrompt")
	return (
		<>
			{/* the buttons the page read allows, Dismiss before Mark fixed */}
			<Actions>
				{updateActions.includes("dismiss") && (
					<Button
						variant="ghost"
						label={FINDING_INFO_COPY.dismiss}
						isDisabled={isUpdating}
						onPress={() => setIssueDismissalReason("wontFix")}
					/>
				)}
				{updateActions.includes("markFixed") && (
					<Button
						variant="outline"
						label={FINDING_INFO_COPY.markFixed}
						isDisabled={isUpdating}
						onPress={() => onUpdate({ action: "markFixed" })}
					/>
				)}
				{updateActions.includes("restore") && (
					<Button
						variant="outline"
						label={status === "fixedUnverified" ? FINDING_INFO_COPY.reopen : FINDING_INFO_COPY.restore}
						isDisabled={isUpdating}
						onPress={() => onUpdate({ action: "restore" })}
					/>
				)}
			</Actions>

			{/* the dismissal's dialog: the reason, then the confirm and the cancel */}
			{issueDismissalReason !== null && (
				<DismissDialog
					title={FINDING_INFO_COPY.dismissTitle}
					description={FINDING_INFO_COPY.dismissDescription}
					onClose={() => setIssueDismissalReason(null)}
				>
					<RadioGroup
						label={FINDING_INFO_COPY.dismissReasonLabel}
						value={issueDismissalReason}
						choices={ISSUE_DISMISSAL_REASON_CHOICES}
						onChange={setIssueDismissalReason}
						elements={radioGroupElements}
					/>
					<Inline>
						<Button
							label={FINDING_INFO_COPY.confirmDismiss}
							isDisabled={isUpdating}
							onPress={() => {
								onUpdate({ action: "dismiss", issueDismissalReason })
								setIssueDismissalReason(null)
							}}
						/>
						<Button variant="ghost" label={FINDING_INFO_COPY.cancel} onPress={() => setIssueDismissalReason(null)} />
					</Inline>
				</DismissDialog>
			)}
		</>
	)
}

/**
 * The reader's thumbs with the words beside them, the draft kept until a thumb sends it. Pressing the selected thumb
 * saves an edited note or clears an unchanged vote, which clears the draft too.
 */
function InspectionFindingRatingEditor({
	finding,
	Rating,
	onRate,
}: {
	finding: InspectionFinding
	Rating: InspectionFindingInfoElements["Rating"]
	onRate: InspectionFindingInfoProps["onRate"]
}) {
	const [note, setNote] = useState(finding.ratingNote ?? "")
	const rating = finding.rating ?? null

	// send the thumb with the note, and clear the draft if the vote clears
	const handleRate = (pressed: Rating): void => {
		const feedback = toRatingFeedback({ rating, pressed, savedNote: finding.ratingNote ?? null, note })
		if (feedback.rating === null) {
			setNote("")
		}
		onRate(feedback.rating, feedback.note)
	}
	return (
		<Rating
			label={FINDING_RATING_COPY.label}
			value={note}
			maxLength={FINDING_RATING_NOTE_LIMIT}
			rating={rating}
			onChange={setNote}
			onRate={handleRate}
		/>
	)
}
