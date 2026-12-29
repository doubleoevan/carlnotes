import { type PodcastEpisodeFormat, toPodcastFeedDialogPath } from "@carlnotes/contracts/podcast"
import { toFindingPath, toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	TOPIC_WIDGET_FONT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE,
	TOPIC_WIDGET_REF,
} from "@carlnotes/contracts/topicWidgets"
import { TOPIC_NOT_FOUND_LINE } from "@carlnotes/core/lib/topicCopy"
import { cn } from "@carlnotes/nightshift/classNames"
import { Rss } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { AnchorLink, LinkBaseUrlContext, LinkOpenerContext, LinkRefContext } from "@/components/common/AnchorLink"
import { Button } from "@/components/primitives/button"
import { TableCard } from "@/components/table/TableCard"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicLatestPodcastEpisodeSections } from "@/components/topic/TopicLatestPodcastEpisodeSections"
import {
	PAGE_HEADER_AVATAR_FLOAT_CLASS,
	PAGE_HEADER_DESCRIPTION_CLASS,
	PAGE_HEADER_FLOW_CLASS,
} from "@/lib/pageHeaderClasses"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { McpViewFindingTitle } from "@/mcpViews/McpViewFindingCells"
import { McpViewShell } from "@/mcpViews/McpViewShell"

// the font the widget shows until the resize script sends the site's own, and the font lists it accepts from a site:
// names, quotes, commas, and spaces, short enough to be a font list
const TOPIC_WIDGET_DEFAULT_FONT = "ui-sans-serif, system-ui, sans-serif"
const EMBEDDING_SITE_FONT_PATTERN = /^[\p{L}\p{N}\s"',._-]{1,300}$/u

// the most findings the widget lists, newest first
const TOPIC_WIDGET_MAX_FINDINGS = 5

// the line the widget shows for a topic with no findings yet, and for a read that failed
export const TOPIC_WIDGET_EMPTY_LINE = "Carl is still reading. The first findings land after the first brew."
export const TOPIC_WIDGET_READ_FAILED_LINE = "Carl couldn't reach this topic. Try again in a minute."

// the topic's fields the widget shows, which are all that the page's loader sends to the browser
export type TopicWidgetTopic = Pick<
	TopicResponse,
	| "id"
	| "name"
	| "prompt"
	| "visibility"
	| "image"
	| "findings"
	| "latestPodcastEpisode"
	| "inspectionKind"
	| "packageSkill"
>

/**
 * Returns the topic's fields the widget shows, with its newest findings alone, so the page sends no more than it shows.
 */
export function toTopicWidgetTopic(topic: TopicWidgetTopic): TopicWidgetTopic {
	return {
		id: topic.id,
		name: topic.name,
		prompt: topic.prompt,
		visibility: topic.visibility,
		image: topic.image,
		...(topic.packageSkill ? { packageSkill: topic.packageSkill } : {}),
		findings: toLatestFindings(topic.findings),
		latestPodcastEpisode: topic.latestPodcastEpisode,
		inspectionKind: topic.inspectionKind,
	}
}

// the topic the widget shows, or null for a topic it may not show, Carl's short line about it, the site's url its links
// open on, and whether the read failed
type TopicWidgetPageProps = {
	topic: TopicWidgetTopic | null
	description?: string | null
	siteUrl: string
	isReadFailed?: boolean
}

/**
 * The topic widget, which another site frames: Follow beside the brand, a public topic's name, its findings with their
 * chapter pills, and its latest film and podcast episode with Subscribe. The film and the audio play in the frame.
 * Every link opens CarlNotes in a new tab with the widget's ref, the page posts its height to the frame's parent, and
 * all its text takes the embedding site's font once the resize script sends it.
 */
export function TopicWidgetPage({ topic, description, siteUrl, isReadFailed = false }: TopicWidgetPageProps) {
	// the frame's height for the parent, and the embedding site's font, which every element inherits, headings included
	const pageRef = useTopicWidgetHeight()
	const fontFamily = useEmbeddingSiteFont()
	return (
		<LinkBaseUrlContext.Provider value={siteUrl}>
			<LinkOpenerContext.Provider value={openInNewTab}>
				<LinkRefContext.Provider value={TOPIC_WIDGET_REF}>
					<div ref={pageRef} style={{ fontFamily }} className="[&_*]:!font-[inherit]">
						{/* the film plays from the film row's dialog, so the podcast player shows no second film. the smaller top
						and bottom margins match the space above the brand bar's mark and below the last row to the sides */}
						<McpViewShell
							isFilmShown={false}
							isVisitorOnly
							className="pt-1 pb-2"
							brandAction={topic && <TopicSubscribeLink topic={topic} />}
						>
							{topic ? (
								<TopicWidgetCard topic={topic} description={description} />
							) : (
								<p className="text-muted-foreground text-sm">
									{isReadFailed ? TOPIC_WIDGET_READ_FAILED_LINE : TOPIC_NOT_FOUND_LINE}
								</p>
							)}
						</McpViewShell>
					</div>
				</LinkRefContext.Provider>
			</LinkOpenerContext.Provider>
		</LinkBaseUrlContext.Provider>
	)
}

// the header, Carl's line, the latest findings, and the latest film and podcast episode of a topic the widget may show
function TopicWidgetCard({ topic, description }: { topic: TopicWidgetTopic; description?: string | null }) {
	// the newest findings, and the podcast episode the film and podcast rows show
	const topicPath = toTopicPath(topic)
	const latestFindings = toLatestFindings(topic.findings)
	const podcastEpisode = topic.latestPodcastEpisode
	return (
		<>
			{/* Let the title and description flow past the image, as on the Topic page. */}
			<header className={cn(PAGE_HEADER_FLOW_CLASS, "mb-3")}>
				<TopicImageLink
					isBadgeIconOnly
					packageSkill={topic.packageSkill}
					image={topic.image}
					size="list"
					name={topic.name}
					path={topicPath}
					linkClassName={PAGE_HEADER_AVATAR_FLOAT_CLASS}
				/>
				<h1 className="font-display text-lg leading-tight">
					<AnchorLink href={topicPath} className={STANDALONE_LINK_CLASS}>
						{topic.name}
					</AnchorLink>
				</h1>
				{description && (
					<p className={cn(PAGE_HEADER_DESCRIPTION_CLASS, "text-muted-foreground text-sm")}>{description}</p>
				)}
			</header>
			{/* the latest findings in a card, each opening on the topic's page with its film and podcast chapter pills, or
			the line a topic with none shows. a row's bottom padding matches the title's line height above it */}
			<h2 className="font-display mb-1 text-base">Latest findings</h2>
			{latestFindings.length ? (
				<TableCard className="px-3 py-1">
					<ul className="divide-y">
						{latestFindings.map((topicFinding) => (
							<li key={topicFinding.findingId} className="pt-3 pb-5">
								<McpViewFindingTitle
									topicFinding={topicFinding}
									podcastEpisode={podcastEpisode}
									href={toFindingPath(topic, topicFinding.findingId)}
								>
									<span className="line-clamp-2">{topicFinding.relevanceExplanation}</span>
								</McpViewFindingTitle>
							</li>
						))}
					</ul>
				</TableCard>
			) : (
				<p className="text-muted-foreground text-sm">{TOPIC_WIDGET_EMPTY_LINE}</p>
			)}
			{/* the latest film and podcast episode below the findings, close together, with the film's Subscribe under its
			details and the podcast's at its row's end */}
			<div className="mt-3">
				<TopicLatestPodcastEpisodeSections
					topic={topic}
					sectionClassName="py-1"
					filmSubscribeButton={
						podcastEpisode?.pagePath && <SubscribeLink path={podcastEpisode.pagePath} format="video" className="mt-1" />
					}
					podcastSubscribeButton={
						podcastEpisode?.pagePath && (
							<SubscribeLink path={podcastEpisode.pagePath} format="audio" className="shrink-0" />
						)
					}
				/>
			</div>
		</>
	)
}

// Link the visitor to the topic from the right end of the brand row.
function TopicSubscribeLink({ topic }: { topic: TopicWidgetTopic }) {
	return (
		<Button asChild size="sm">
			<AnchorLink onClick={() => captureVisitEvent("visit_topic_widget_subscribe_clicked")} href={toTopicPath(topic)}>
				Follow
			</AnchorLink>
		</Button>
	)
}

// the newest findings by when Carl found them, as many as the widget lists
function toLatestFindings(findings: TopicWidgetTopic["findings"]): TopicWidgetTopic["findings"] {
	return [...findings]
		.sort((first, second) => second.fetchedAt.localeCompare(first.fetchedAt))
		.slice(0, TOPIC_WIDGET_MAX_FINDINGS)
}

// the film's or the podcast's Subscribe, highlighted like Follow. It opens the podcast episode's page on CarlNotes with
// its Subscribe dialog open on that feed, because a podcast app link and a copy fail in a frame on another site
function SubscribeLink({ path, format, className }: { path: string; format: PodcastEpisodeFormat; className: string }) {
	return (
		<Button asChild size="sm" className={cn("relative z-10 h-7 w-fit", className)}>
			<AnchorLink href={toPodcastFeedDialogPath(path, format)}>
				<Rss />
				Subscribe
			</AnchorLink>
		</Button>
	)
}

// open a link in a new tab, because a link out of a frame on another site never navigates the frame
function openInNewTab(url: string): void {
	captureVisitEvent("visit_topic_widget_link_clicked")
	window.open(url, "_blank", "noopener")
}

/**
 * Returns the font the resize script sends from the parent window, if it is a plain font list, or the system font
 * until then.
 */
export function useEmbeddingSiteFont(): string {
	const [fontFamily, setFontFamily] = useState(TOPIC_WIDGET_DEFAULT_FONT)
	useEffect(() => {
		const handleMessage = (event: MessageEvent): void => {
			const embeddingSiteFont = event.data?.fontFamily
			if (
				event.source === window.parent &&
				event.data?.type === TOPIC_WIDGET_FONT_MESSAGE &&
				typeof embeddingSiteFont === "string" &&
				EMBEDDING_SITE_FONT_PATTERN.test(embeddingSiteFont)
			) {
				setFontFamily(embeddingSiteFont)
			}
		}
		window.addEventListener("message", handleMessage)
		return () => window.removeEventListener("message", handleMessage)
	}, [])
	return fontFamily
}

// post the page's height to the frame's parent each time it changes, and if the resize script asks for it, so the
// script sizes the frame to fit even if it loaded after the first post
function useTopicWidgetHeight() {
	const pageRef = useRef<HTMLDivElement>(null)
	useEffect(() => {
		const page = pageRef.current
		if (!page || window.parent === window) {
			return
		}
		const postHeight = (): void => {
			const height = Math.ceil(page.getBoundingClientRect().height)
			window.parent.postMessage({ type: TOPIC_WIDGET_HEIGHT_MESSAGE, height }, "*")
		}

		// answer the script's request from the parent window alone
		const handleMessage = (event: MessageEvent): void => {
			if (event.source === window.parent && event.data?.type === TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE) {
				postHeight()
			}
		}
		const resizeObserver = new ResizeObserver(postHeight)
		resizeObserver.observe(page)
		window.addEventListener("message", handleMessage)
		return () => {
			resizeObserver.disconnect()
			window.removeEventListener("message", handleMessage)
		}
	}, [])
	return pageRef
}
