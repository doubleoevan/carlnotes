import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toTopicDetails } from "@carlnotes/core/lib/detailsLine"
import { isSubscribeShown } from "@carlnotes/core/lib/topicActions"
import { toEditImageDialogTitle } from "@carlnotes/core/lib/topicImageEditor"
import { cn } from "@carlnotes/nightshift/classNames"
import { PawPrint } from "lucide-react"
import { type ReactNode, useState } from "react"
import { DetailsLine } from "@/components/common/DetailsLine"
import { PageUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { ReactionRow } from "@/components/social/ReactionRow"
import { TOPIC_HEADER_AREA_CLASSES, TOPIC_HEADER_ROW_CLASS, toTopicHeaderGridClass } from "@/lib/pageHeaderClasses"
import { ACTIVE_ICON_CLASS, HIGHLIGHTED_PAGE_BUTTON_CLASS, PLAIN_PAGE_BUTTON_CLASS } from "@/lib/styleClasses"
import { toSubscribeTooltip } from "@/lib/utils"
import { setChatPanelState } from "@/stores/chatPanelStore"
import { TopicInfoPopover } from "./Topic"
import { TopicByline } from "./TopicByline"
import { TopicExplainerLink } from "./TopicExplainerLink"
import { TopicHeaderImage } from "./TopicImageButton"
import { TopicTags } from "./TopicTags"

// the topic, an inspection Topic's repository line over the byline, whether the user is signed in, how many findings
// the findings section lists, the counts that the comment thread and the notes section report once they load, and the
// click on an editor's image
type TopicHeaderProps = {
	topic: TopicResponse
	repositoryLine?: ReactNode
	isSignedIn: boolean
	findingCount: number
	commentCount: number | null
	noteCount: number | null
	onEditImage: () => void
}

/**
 * Renders a topic's header: the image, which an editor clicks to edit, with the title and its chat mention badge, the
 * link to the docs page that explains Inspections, the inspection Topic's repository line, the byline and reactions
 * under it, the details line of the page's counts under them, and the tags beside it.
 */
export function TopicHeader({
	topic,
	repositoryLine,
	isSignedIn,
	findingCount,
	commentCount,
	noteCount,
	onEditImage,
}: TopicHeaderProps) {
	// both the heading and its note icon open the note and show the hint, so the title holds the state the icon reads
	const [isNoteOpen, setIsNoteOpen] = useState(false)
	const [isNoteHintOpen, setIsNoteHintOpen] = useState(false)
	return (
		<>
			{/* the image at the left with the title, the tags, and the byline and reactions beside it, which on a phone run
			    under it only once they pass its bottom. the heading wraps instead of truncating, and the note icon sits
			    in its own text so a wrapped title keeps the icon beside its last word */}
			<div className={toTopicHeaderGridClass({ hasTags: topic.tags.length > 0, hasActions: false })}>
				<TopicHeaderImage
					topic={topic}
					image={topic.image}
					name={topic.name}
					editLabel={toEditImageDialogTitle({ ...topic, kind: "topic" })}
					onEdit={topic.canEdit ? onEditImage : undefined}
				/>
				<div className={TOPIC_HEADER_AREA_CLASSES.title}>
					{/* biome-ignore lint/a11y/useKeyWithClickEvents: the note icon in the heading is the keyboard path */}
					<h1
						onClick={() => setIsNoteOpen(true)}
						onMouseEnter={() => setIsNoteHintOpen(true)}
						onMouseLeave={() => setIsNoteHintOpen(false)}
						className="font-display cursor-pointer text-2xl leading-tight"
					>
						{/* the chat mention count sits on the name, and its click opens the chat instead of the title's note */}
						<span className="relative">
							{topic.name}
							<PageUpdateCountBadge
								topicId={topic.id}
								onClick={(event) => {
									// the click opens the chat in place, never the link or the title's note
									event.preventDefault()
									event.stopPropagation()
									setChatPanelState("open")
								}}
								onMouseEnter={() => setTimeout(() => setIsNoteHintOpen(false), 0)}
								className="-right-2"
							/>
						</span>
						<TopicInfoPopover
							topic={topic}
							isInline
							isOpen={isNoteOpen}
							onOpenChange={setIsNoteOpen}
							isHintOpen={isNoteHintOpen}
							onHintOpenChange={setIsNoteHintOpen}
						/>
					</h1>
					{/* the link to the page that explains Inspections, on an Inspection, a Skill and Releases */}
					<TopicExplainerLink topic={topic} />
				</div>
				{/* tags row, left out for an untagged topic */}
				<TopicTags tags={topic.tags} />
				{/* an inspection Topic's repository line, then the byline and the topic's reactions, then the counts of the
				    page's sections on their own line. on a phone each row moves under the image on its own once its line no
				    longer fits beside it */}
				<div className="mt-1.5 sm:contents">
					<div className={TOPIC_HEADER_AREA_CLASSES.byline}>
						{repositoryLine && <div className={TOPIC_HEADER_ROW_CLASS}>{repositoryLine}</div>}
						<div
							className={cn("flex flex-wrap items-center gap-x-3", repositoryLine && "mt-1", TOPIC_HEADER_ROW_CLASS)}
						>
							<TopicByline topic={topic} className="text-sm" />
							<ReactionRow target={{ kind: "topic", id: topic.id }} summary={topic.reactions} isSignedIn={isSignedIn} />
						</div>
						<div className={cn("mt-1", TOPIC_HEADER_ROW_CLASS)}>
							<DetailsLine details={toTopicDetails({ topic, findingCount, commentCount, noteCount })} />
						</div>
					</div>
				</div>
			</div>
		</>
	)
}

// the Follow button, subscribe in every identifier
export function SubscribeButton({
	topic,
	isSignedIn,
	isHighlighted,
	onToggle,
}: {
	topic: TopicResponse
	isSignedIn: boolean
	// whether this button is the page's one call to action, which decides its fill
	isHighlighted?: boolean
	onToggle: () => void
}) {
	if (!isSubscribeShown(topic)) {
		return null
	}
	const tooltip = toSubscribeTooltip(isSignedIn, topic.isSubscribed, topic.visibility === "invite")
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					aria-pressed={topic.isSubscribed}
					onClick={onToggle}
					className={isHighlighted ? HIGHLIGHTED_PAGE_BUTTON_CLASS : PLAIN_PAGE_BUTTON_CLASS}
				>
					{/* the paw is an outline until subscribed, then fills, matching the homepage topic row */}
					<PawPrint className={cn("size-4", topic.isSubscribed && ACTIVE_ICON_CLASS)} />
					{topic.isSubscribed ? "Unfollow" : "Follow"}
				</button>
			</TooltipTrigger>
			<TooltipContent>{tooltip}</TooltipContent>
		</Tooltip>
	)
}
