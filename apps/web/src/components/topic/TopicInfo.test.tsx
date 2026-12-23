// the topic prompt renders plain until it is long enough to need the scroll box, and the popover shows the latest
// podcast episode's film above its row only for a ready film
import { expect, spyOn, test } from "bun:test"
import * as auth from "@carlnotes/client/authClient"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicFeed, toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import {
	toTopicFindingNotePlayback,
	toTopicScanNotePlayback,
	VOICE_CHAT_CONFIGURATION_QUERY_KEY,
} from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { INSPECTION_STORY_REPOSITORY } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import * as topicFeed from "@/providers/TopicFeedProvider"
import { TopicFindingDetails } from "./TopicFindingDetails"
import { TopicInfo, TopicPopupContent, TopicPrompt } from "./TopicInfo"
import type { TopicResourceInfoTopic } from "./TopicResourceInfo"

// the character count the component treats as long
const SCROLLING_PROMPT_CHARS = 900

// seed the shared voice setting without opening a conversation or requesting speech
function renderTopicInfo(children: ReactNode, isVoiceChatConfigured = true) {
	const queryClient = new QueryClient()
	queryClient.setQueryData(VOICE_CHAT_CONFIGURATION_QUERY_KEY, isVoiceChatConfigured)
	return renderWithRouter(<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>)
}

// a prompt of a given length, in words so it wraps the way a written prompt does
const toPrompt = (length: number): string =>
	"Track indoor basketball leagues and open gym runs across the Peninsula. ".repeat(30).slice(0, length)

// a prompt that fits reads as its own paragraph, with no box drawn around it
test("a short prompt renders without the scroll box", () => {
	const html = renderToStaticMarkup(<TopicPrompt prompt={toPrompt(120)} allowedUrls={undefined} />)
	expect(html).toContain("Track indoor basketball leagues")
	expect(html).not.toContain("overflow-y-auto")
})

// past the limit, the prompt scrolls inside the box
test("a long prompt renders inside the scroll box", () => {
	const html = renderToStaticMarkup(<TopicPrompt prompt={toPrompt(1200)} allowedUrls={undefined} />)
	expect(html).toContain("overflow-y-auto")
	expect(html).toContain("max-h-72")

	// the highlight treatment is what makes the box readable as scrollable
	expect(html).toContain("scrollbar-highlight")
	expect(html).toContain("border-primary/50")
})

// the box appears only once the prompt passes the count, not at it
test("the scroll box starts past the prompt length limit", () => {
	const atLimit = renderToStaticMarkup(
		<TopicPrompt prompt={toPrompt(SCROLLING_PROMPT_CHARS)} allowedUrls={undefined} />,
	)
	const pastLimit = renderToStaticMarkup(
		<TopicPrompt prompt={toPrompt(SCROLLING_PROMPT_CHARS + 1)} allowedUrls={undefined} />,
	)
	expect(atLimit).not.toContain("overflow-y-auto")
	expect(pastLimit).toContain("overflow-y-auto")
})

// an empty prompt is a dash, the same placeholder every unset info line uses
test("a topic with no prompt shows a dash", () => {
	expect(renderToStaticMarkup(<TopicPrompt prompt={null} allowedUrls={undefined} />)).toBe("—")
})

// a ready film's section sits right above the podcast's, with the play button over the film's own poster
test("a latest podcast episode with a ready film shows the film above the podcast row", async () => {
	const latestPodcastEpisode = toPodcastEpisodeFixture({
		video: { videoUrl: "/film.mp4", captionsUrl: "/captions.vtt", posterUrl: "/poster.jpg" },
	})
	const html = await renderTopicInfo(<TopicInfo topic={toTestTopicFeed({ latestPodcastEpisode })} />)
	expect(html).toContain("Coffee Break film<")
	expect(html.indexOf("Coffee Break film<")).toBeLessThan(html.indexOf("Coffee Break podcast<"))
	expect(html).toMatch(/aria-label="Play film"[^>]*><img src="\/poster\.jpg"/)

	// the film's row and the podcast's row each show the title and the details
	expect(html.match(/E7 · Robot vacuums, ranked/g)).toHaveLength(2)
	expect(html.match(/Oct 1 · 10 min · latest/g)).toHaveLength(2)
})

// a latest podcast episode with no film keeps its own row and shows no film section
test("a latest podcast episode with no ready film shows no film section", async () => {
	const audioOnlyTopic = toTestTopicFeed({ latestPodcastEpisode: toPodcastEpisodeFixture({ video: null }) })
	const audioOnlyHtml = await renderTopicInfo(<TopicInfo topic={audioOnlyTopic} />)
	expect(audioOnlyHtml).toContain("Coffee Break podcast<")
	expect(audioOnlyHtml).not.toContain("Coffee Break film")
	expect(audioOnlyHtml).not.toContain('aria-label="Play film"')
})

test("the roast popup and card offer one opening summary and one control per Topic Finding", async () => {
	// visitors can play the same public passages
	const topicFindings = Array.from({ length: 20 }, (_, index) =>
		toTestTopicFinding({ findingId: String(index), title: `Result ${index + 1}` }),
	)
	const topic = toTestTopicResponse({ findings: topicFindings, scanSummary: "The latest roast." })
	const visitorHtml = await renderTopicInfo(<TopicInfo topic={topic} />)
	expect(visitorHtml.match(/aria-label="Play summary for /g)).toHaveLength(1)
	expect(visitorHtml.match(/aria-label="Play explanation for /g)).toHaveLength(20)

	// both views share the same playback controls for signed-in users
	const isSignedInSpy = spyOn(topicFeed, "useIsSignedIn").mockReturnValue(true)
	try {
		const voiceDisabledHtml = await renderTopicInfo(<TopicInfo topic={topic} />, false)
		expect(voiceDisabledHtml).not.toContain("Play summary")
		expect(voiceDisabledHtml).not.toContain("Play explanation")
		for (const view of [<TopicInfo key="popup" topic={topic} />, <TopicInfo key="card" topic={topic} isCard />]) {
			const html = await renderTopicInfo(view)
			expect(html.match(/aria-label="Play summary for /g)).toHaveLength(1)
			expect(html.match(/aria-label="Play explanation for /g)).toHaveLength(20)
			expect(html).toContain(`aria-label="Play summary for ${topic.name}"`)
			expect(html).toContain('aria-label="Play explanation for Result 7"')
		}
	} finally {
		isSignedInSpy.mockRestore()
	}
})

test("the Topic Finding popup plays only its explanation and leaves placeholders alone", async () => {
	const topic = toTestTopicFeed()
	for (const relevanceExplanation of ["", "https://example.com", "A better grind."]) {
		const topicFinding = toTestTopicFinding({ relevanceExplanation })
		const html = await renderTopicInfo(<TopicFindingDetails resource={topicFinding} topic={topic} isSignedIn />)
		expect(html.includes('aria-label="Play explanation for ')).toBe(relevanceExplanation === "A better grind.")
	}
})

test("the Topic Finding popup reads the Topic's image if its caller passes the byline alone", async () => {
	// the Topic as an episode page without its image passes it, and the Topic page's read with the image
	const { image: _image, ...topicWithoutImage } = toTestTopicFeed({ teamLink: null })
	const topicPageTopic = { ...topicWithoutImage, image: toTopicImageUrls(topicWithoutImage.id, "drawn") }
	const queryClient = new QueryClient()
	queryClient.setQueryData(["finding-topic", topicWithoutImage.id], topicPageTopic)

	// render the popup for a Topic with no image field, and for a Topic whose image is null
	const renderPopup = (topic: TopicResourceInfoTopic) =>
		renderWithRouter(
			<QueryClientProvider client={queryClient}>
				<TopicFindingDetails resource={toTestTopicFinding()} topic={topic} />
			</QueryClientProvider>,
		)
	expect(await renderPopup(topicWithoutImage)).toContain(topicPageTopic.image.list.url)
	expect(await renderPopup({ ...topicWithoutImage, image: null })).not.toContain(topicPageTopic.image.list.url)
})

test("playback follows a passage across views and excludes private notes, prompts and other results", () => {
	// the opening summary can stand alone
	const topic = toTestTopicFeed({ scanSummary: "A new roast.", findings: [] })
	const page = { kind: "publicTopicNote", topicId: topic.id } as const
	expect(toTopicScanNotePlayback(topic, page)?.text).toBe("A new roast.")
	expect(toTopicScanNotePlayback({ ...topic, scanSummary: null }, page)).toBeNull()

	// only the explanation is sent, and changing it invalidates the paused selection
	const topicFinding = { ...toTestTopicFinding(), personalAnnotation: "Private note" }
	const originalTopicFindingNotePlayback = toTopicFindingNotePlayback(page, topicFinding)
	expect(originalTopicFindingNotePlayback?.page).toEqual({ ...page, topicFindingId: topicFinding.findingId })
	expect(originalTopicFindingNotePlayback?.text).toBe(topicFinding.relevanceExplanation)
	expect(toTopicFindingNotePlayback(page, { ...topicFinding, title: "New title" })?.spokenAnswerKey).toBe(
		originalTopicFindingNotePlayback?.spokenAnswerKey,
	)
	expect(
		toTopicFindingNotePlayback(page, { ...topicFinding, relevanceExplanation: "Updated." })?.spokenAnswerKey,
	).not.toBe(originalTopicFindingNotePlayback?.spokenAnswerKey)
})

test("the Topics popup shows the same inspection repository, workspace and commit as the page", async () => {
	// The feed only knows the inspection kind. The viewer's page read supplies the repository.
	const feed = toTestTopicFeed({
		inspectionKind: "performance",
		owner: { userId: "owner", username: "Roaster", avatarSource: null, avatarVersion: null },
	})
	const topic = toTestTopicResponse({
		...feed,
		inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, modulePaths: ["apps/storefront"] },
	})
	const queryClient = new QueryClient()
	queryClient.setQueryData(["topic-page", "reader", feed.id], { status: "visible", topic })
	const session = spyOn(auth, "authClient").mockReturnValue({
		useSession: () => ({ data: { user: { id: "reader" } }, isPending: false }),
	} as ReturnType<typeof auth.authClient>)
	try {
		// Compare both entry points with the same viewer and the same inspection.
		for (const input of [feed, topic]) {
			const html = await renderWithRouter(
				<QueryClientProvider client={queryClient}>
					<TopicPopupContent topic={input} />
				</QueryClientProvider>,
			)
			expect(html).toContain("Performance inspection")
			expect(html).toContain("roastery-labs/bean-market")
			expect(html).toContain("1 workspace")
			expect(html).toContain("4f2a9c1")
			expect(html).toContain("Roaster")
		}
	} finally {
		session.mockRestore()
	}
})
