import { fetchTopicPageRead } from "@carlnotes/client/pageReadClient"
import { SITE_URL } from "@carlnotes/contracts/site"
import { toTopicWidgetTitle } from "@carlnotes/contracts/topicWidgets"
import { createFileRoute, notFound } from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { loadPageReadOnServer } from "@/lib/loadOnServer"
import { TopicWidgetPage, toTopicWidgetTopic } from "@/pages/TopicWidgetPage"

// the script that sets the dark class from the url's theme, or from the visitor's system without one. a theme saved on
// CarlNotes is left out, because the widget follows the site that frames it
const TOPIC_WIDGET_THEME_SCRIPT = `(() => {
  const theme = new URLSearchParams(location.search).get("theme")
  const isDark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
  document.documentElement.classList.toggle("dark", isDark)
})()`

// the topic widget another site frames, outside the site's layout
export const Route = createFileRoute("/embed/topics/$topicId")({
	// the theme the snippet forces, light or dark, or none to follow the visitor's system
	validateSearch: (search: Record<string, unknown>): { theme?: "light" | "dark" } =>
		search.theme === "light" || search.theme === "dark" ? { theme: search.theme } : {},
	loader: async ({ params }) => {
		// read the topic's page read and the site url its links open on, on the server
		const [topicPageRead, siteUrl] = await Promise.all([
			loadPageReadOnServer(() => fetchTopicPageRead(params.topicId)),
			readSiteUrl(),
		])

		// respond 404 for a topic the widget may not show, without saying which case it was
		const topic = topicPageRead?.topic
		if (topicPageRead === null || (topicPageRead && !(topicPageRead.isTopicWidgetShown && topic))) {
			throw notFound()
		}
		// send the browser only the topic's fields the widget shows
		return {
			topic: topic ? toTopicWidgetTopic(topic) : null,
			description: topicPageRead?.head.description ?? null,
			siteUrl,
		}
	},
	head: ({ loaderData }) => ({
		meta: [{ title: loaderData?.topic ? toTopicWidgetTitle(loaderData.topic.name) : "CarlNotes" }],
		scripts: [{ children: TOPIC_WIDGET_THEME_SCRIPT }],
	}),
	component: TopicWidgetRoute,
	notFoundComponent: () => <TopicWidgetPage topic={null} siteUrl={SITE_URL} />,
})

// the widget for the topic, or the read-failed line for a read that failed, which the server answers with a 503
function TopicWidgetRoute() {
	const { topic, description, siteUrl } = Route.useLoaderData()
	return <TopicWidgetPage topic={topic} description={description} siteUrl={siteUrl} isReadFailed={!topic} />
}

// the site's url: the request's own origin on the dev server, and the site's in a production build, where a forwarded
// host could otherwise reach a cached copy. the browser keeps what the server rendered
const readSiteUrl = createIsomorphicFn()
	.server(async () => {
		if (!import.meta.env.DEV) {
			return SITE_URL
		}
		const { getRequestUrl } = await import("@tanstack/react-start/server")
		return getRequestUrl().origin
	})
	.client(() => window.location.origin)
