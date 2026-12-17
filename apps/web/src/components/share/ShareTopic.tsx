import type { Visibility } from "@carlnotes/contracts/enums"
import type { InspectionShareRepository } from "@carlnotes/core/lib/newInspection"
import { type SharedTopicPost, TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import type { TopicWidgetSubject } from "@carlnotes/core/lib/topicWidget"
import { Share } from "lucide-react"
import { useState } from "react"
import { InlineLazyDialogFrame } from "@/components/common/LazyDialogFrame"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { lazyDialog } from "@/lib/lazyDialog"
import { PLAIN_PAGE_BUTTON_ICON_CLASS } from "@/lib/styleClasses"
import { type ReportedTopicSubjectKind, ReportTopicDialog } from "./ReportTopicOptions"

export type ShareTopicProps = {
	// the topic being shared. only a public topic can be posted, and only its owner can make it public
	topic: TopicWidgetSubject & {
		visibility: Visibility
		isTopicOwner?: boolean
		inspectionRepository?: InspectionShareRepository | null
	}
	// the topic's Topic Post that is shared in the topic's place: its page, its card, and an invite that opens it
	topicPost?: SharedTopicPost
	className?: string
	// the homepage topic card shows the share icon alone instead of the labeled button
	isIcon?: boolean
	// the labeled button at the left of a page's top row gives its icon the highlight color
	isIconHighlighted?: boolean
	// the topic page opens these options as a dialog from its actions menu, which has no trigger of its own
	isDialog?: boolean
	onClose?: () => void
	// the callback that the owner gets to save the topic as public
	onMakeTopicPublic?: () => void
}

// the share options, loaded in place inside the share popover or dialog that is already open
const { Dialog: TopicShareOptions, preload: preloadShareTopic } = lazyDialog(
	async () => (await import("./TopicShareOptions")).TopicShareOptions,
	{ Frame: InlineLazyDialogFrame },
)

// the topic widget's copy dialog, loaded once its share option opens it
const { Dialog: TopicWidgetShareDialog } = lazyDialog(
	async () => (await import("./TopicWidgetShareDialog")).TopicWidgetShareDialog,
)

export { preloadShareTopic }
/**
 * The Share dialog for a Topic, opened from the actions menu or its own share button. It shares the topic's page,
 * which can only be opened by a non-subscriber if the topic is public. A private topic's options are disabled with a
 * call to action. A topic subscriber also gets the invite option, which provides a link to subscribe to the topic.
 * Given a Topic Post, the same options share the post's page, and the invite link opens the post once it is accepted.
 */
export function ShareTopic({
	topic,
	topicPost,
	className,
	isIcon,
	isIconHighlighted,
	isDialog,
	onClose,
	onMakeTopicPublic,
}: ShareTopicProps) {
	const sharedName = topicPost?.title ?? topic.name
	// the open state of the share menu
	const [isOpen, setIsOpen] = useState(false)
	const [reportingSubjectKind, setReportingSubjectKind] = useState<ReportedTopicSubjectKind | null>(null)
	const handleReport = (subjectKind: ReportedTopicSubjectKind): void => {
		setIsOpen(false)
		setReportingSubjectKind(subjectKind)
	}
	const reportTopicDialog = (
		<ReportTopicDialog topic={topic} subjectKind={reportingSubjectKind} onClose={() => setReportingSubjectKind(null)} />
	)

	// the topic widget's copy dialog replaces the share menu, and closing it closes a share dialog too
	const [isTopicWidgetOpen, setIsTopicWidgetOpen] = useState(false)
	const handleAddTopicWidget = (): void => {
		setIsOpen(false)
		setIsTopicWidgetOpen(true)
	}
	const topicWidgetDialog = isTopicWidgetOpen && (
		<TopicWidgetShareDialog
			topic={topic}
			onClose={() => {
				setIsTopicWidgetOpen(false)
				if (isDialog) {
					onClose?.()
				}
			}}
		/>
	)

	const shareOptions = (isOpen || isDialog) && (
		<TopicShareOptions
			topic={topic}
			topicPost={topicPost}
			isIcon={isIcon}
			isDialog={isDialog}
			onMakeTopicPublic={onMakeTopicPublic}
			onDismiss={() => setIsOpen(false)}
			onReport={handleReport}
			onAddTopicWidget={handleAddTopicWidget}
		/>
	)

	if (isDialog) {
		return (
			<>
				<Dialog open={!isTopicWidgetOpen} onOpenChange={onClose}>
					{/* the tighter padding and gap keep the dialog to the popover's own density */}
					<DialogContent className="gap-2 p-4 sm:max-w-xs">
						<DialogTitle>{topicPost ? TOPIC_POST_LABELS.shareTitle : "Share topic"}</DialogTitle>
						{/* one list, so the dialog's grid gap never falls between the options */}
						<div className="grid">{shareOptions}</div>
					</DialogContent>
				</Dialog>
				{/* the report dialog and the topic widget's dialog, mounted when their options are clicked */}
				{reportTopicDialog}
				{topicWidgetDialog}
			</>
		)
	}

	return (
		<Popover open={isOpen} onOpenChange={setIsOpen}>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger
						onPointerEnter={preloadShareTopic}
						onFocus={preloadShareTopic}
						onTouchStart={preloadShareTopic}
						className={className}
						aria-label={`Share ${sharedName}`}
					>
						<Share className={toShareIconClass(isIcon, isIconHighlighted)} />
						{!isIcon && "Share"}
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent>{topicPost ? "Share this post" : "Share this topic"}</TooltipContent>
			</Tooltip>
			{/* nothing takes focus on open, so no option starts with the browser's focus ring */}
			<PopoverContent align="end" className="w-52" bodyClassName="p-1">
				{shareOptions}
			</PopoverContent>
			{reportTopicDialog}
			{topicWidgetDialog}
		</Popover>
	)
}

// the share icon's classes: the card's small icon, the top row's icon in the highlight color, or the plain icon
function toShareIconClass(isIcon: boolean | undefined, isIconHighlighted: boolean | undefined): string {
	if (isIcon) {
		return "size-3.75"
	}
	return isIconHighlighted ? PLAIN_PAGE_BUTTON_ICON_CLASS : "size-4"
}
