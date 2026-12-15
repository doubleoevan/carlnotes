import { publicHostname } from "@carlnotes/contracts/publicHostname"
import { trackVisitorEvent } from "@carlnotes/server/analytics"
import { NOINDEX_HEADER } from "../responseHeaders"
import { renderUiPage } from "../uiServer"

/**
 * Renders the topic widget's page as a visitor with the widget's own policy, kept out of search results and with no
 * cookie set.
 */
export async function renderTopicWidgetPage(embedRequest: Request, contentSecurityPolicy: string): Promise<Response> {
	// strip identity and the referring URL before rendering a public card
	const visitorHeaders = new Headers(embedRequest.headers)
	visitorHeaders.delete("Referer")
	visitorHeaders.delete("Cookie")
	visitorHeaders.delete("Authorization")
	const visitorRequest = new Request(embedRequest.url, { method: embedRequest.method, headers: visitorHeaders })
	const renderedResponse = await renderUiPage(visitorRequest)
	recordWidgetRender(embedRequest, renderedResponse)

	// apply the frame policy and keep the embedded page anonymous and out of search results
	const topicWidgetResponse = new Response(renderedResponse.body, renderedResponse)
	topicWidgetResponse.headers.delete("Set-Cookie")
	topicWidgetResponse.headers.set("Content-Security-Policy", contentSecurityPolicy)
	for (const [headerName, headerValue] of Object.entries(NOINDEX_HEADER)) {
		topicWidgetResponse.headers.set(headerName, headerValue)
	}
	return topicWidgetResponse
}

/** Counts a successful embed response once without identifying its visitor. */
export function recordWidgetRender(embedRequest: Request, embedResponse: Response): void {
	if (embedRequest.method !== "GET" || embedResponse.status !== 200) {
		return
	}

	// send only the public hostname for attribution
	const referrerHostname = publicHostname(embedRequest.headers.get("Referer"))
	trackVisitorEvent("topic_widget_rendered", {
		entryPoint: "web",
		...(referrerHostname ? { hostname: referrerHostname } : {}),
	})
}
