import { MCP_NEWS_PAGE_SIZE, type McpViewNews } from "@carlnotes/contracts/mcpViews"
import {
	TOPIC_UPDATES_PAGE_SIZE,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
} from "@carlnotes/contracts/topicUpdates"
import { CommentMentionList, type CommentMentionListElements } from "@carlnotes/core/components/CommentMentionList"
import {
	TopicUpdatesList,
	type TopicUpdatesListElements,
	type TopicUpdatesListRowProps,
} from "@carlnotes/core/components/TopicUpdatesList"
import type { TopicUpdatesPageLoader } from "@carlnotes/core/hooks/useTopicUpdates"
import { COMMENT_MENTIONS_TITLE } from "@carlnotes/core/lib/socialLabels"
import { setCommentMentions } from "@carlnotes/core/stores/commentMentionStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { useEffect, useRef } from "react"
import { COMMENT_MENTION_LIST_ELEMENTS } from "@/components/social/CommentMentionList"
import { NewsEventRow, TOPIC_UPDATES_LIST_ELEMENTS } from "@/components/social/TopicUpdatesList"
import { RESOURCE_LIST_CARD_CLASS } from "@/lib/styleClasses"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { MCP_VIEW_TOPIC_POST_INFO_ELEMENTS } from "./mcpViewElements"
import {
	addMcpViewPodcastEpisodes,
	callMcpViewTool,
	toMcpViewData,
	toToolResultText,
	useMcpViewData,
} from "./mcpViewHost"

/**
 * The news MCP view: the caller's unseen Comment Mentions, then the news the tool read, as the site's own list with its
 * Week, Day, Hour picker and its pages. The view makes no tool call on load and marks no mention seen. Choosing a
 * window calls the tool with it, a Topic Post's info popup reads the post through its tool, and a row and a mention
 * open their pages on the site through the host.
 */
export function NewsMcpView({ news }: { news: McpViewNews }) {
	const { session } = useMcpViewData()

	// the shared mentions list reads the mentions from its store, which empties as the view leaves
	useEffect(() => {
		setCommentMentions(news.commentMentions)
		return () => setCommentMentions([])
	}, [news.commentMentions])

	// each window's tool results read so far, from the result the view opened on
	const toolPagesRef = useRef(new Map<TopicUpdatesWindow, McpViewNews[]>([[news.window, [news]]]))

	// read the window's tool results up to the one that holds the page, each from the cursor of the one before it
	const loadTopicUpdatesPage: TopicUpdatesPageLoader = async ({ window, page }) => {
		const toolPages = toolPagesRef.current.get(window) ?? []
		const toolPageIndex = Math.floor(((page - 1) * TOPIC_UPDATES_PAGE_SIZE) / MCP_NEWS_PAGE_SIZE)
		let toolPage = toolPages[toolPageIndex]
		while (!toolPage) {
			toolPage = await readNewsToolPage(window, toolPages.at(-1)?.nextCursor)
			toolPages.push(toolPage)
			toolPagesRef.current.set(window, toolPages)
			toolPage = toolPages[toolPageIndex]
		}
		return toTopicUpdatesListPage(toolPage, page)
	}
	return (
		<>
			{/* the caller's unseen mentions, each a link to its Comment on the site */}
			{news.commentMentions.length > 0 && (
				<section aria-label={COMMENT_MENTIONS_TITLE} className={cn(RESOURCE_LIST_CARD_CLASS, "mb-3 p-5")}>
					<h2 className="font-display mb-2 text-xl">{COMMENT_MENTIONS_TITLE}</h2>
					<CommentMentionList onChoose={ignoreChoice} elements={MCP_VIEW_COMMENT_MENTION_LIST_ELEMENTS} />
				</section>
			)}
			{/* the news, from the tool result's first rows */}
			<TopicUpdatesList
				profileUserId={null}
				userId={session?.userId ?? null}
				firstPage={toTopicUpdatesListPage(news, 1)}
				firstWindow={news.window}
				loadTopicUpdatesPage={loadTopicUpdatesPage}
				captureVisitEvent={captureVisitEvent}
				elements={MCP_VIEW_TOPIC_UPDATES_LIST_ELEMENTS}
			/>
		</>
	)
}

// a row with no Topic note and no Video pill, for an MCP view that reads no Topic and plays no film. a Topic Post's
// row keeps its info popup, which reads the post through its tool
function McpViewNewsEventRow(props: TopicUpdatesListRowProps) {
	return (
		<NewsEventRow
			{...props}
			publication={props.publication ? { ...props.publication, videoSurface: undefined } : null}
			isTopicNoteOffered={false}
			topicPostInfoElements={MCP_VIEW_TOPIC_POST_INFO_ELEMENTS}
		/>
	)
}

// the web's elements of the list, with the MCP view's row
export const MCP_VIEW_TOPIC_UPDATES_LIST_ELEMENTS: TopicUpdatesListElements = {
	...TOPIC_UPDATES_LIST_ELEMENTS,
	Row: McpViewNewsEventRow,
}

// the web's elements of the mentions list, with no action that marks a mention seen and no line for an empty list
const MCP_VIEW_COMMENT_MENTION_LIST_ELEMENTS: CommentMentionListElements = {
	...COMMENT_MENTION_LIST_ELEMENTS,
	Empty: () => null,
	MarkAllSeen: () => null,
}

// a chosen mention opens through its own link, so the list's choice does nothing more
function ignoreChoice(): void {}

// read one tool result of a window through the host, from a cursor or from the window's start, throwing an error
// with the tool's own words if it holds no news
async function readNewsToolPage(window: TopicUpdatesWindow, cursor: string | null | undefined): Promise<McpViewNews> {
	const toolResult = await callMcpViewTool("read_news", cursor ? { window, cursor } : { window })
	const { news, podcastEpisodes } = toMcpViewData(toolResult._meta)
	if (toolResult.isError || !news) {
		throw new Error(toToolResultText(toolResult.content))
	}

	// keep the result's podcast episodes for its rows' play buttons
	addMcpViewPodcastEpisodes(podcastEpisodes)
	return news
}

// one page of the list out of the tool result that holds it
function toTopicUpdatesListPage({ newsPage }: McpViewNews, page: number): TopicUpdatesResponse {
	const firstRowIndex = ((page - 1) * TOPIC_UPDATES_PAGE_SIZE) % MCP_NEWS_PAGE_SIZE
	return { ...newsPage, newsEvents: newsPage.newsEvents.slice(firstRowIndex, firstRowIndex + TOPIC_UPDATES_PAGE_SIZE) }
}
