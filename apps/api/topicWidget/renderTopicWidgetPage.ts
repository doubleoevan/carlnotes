// the topic widget's render: the page another site frames, always rendered as a visitor and never setting a cookie
import { NOINDEX_HEADER } from "../responseHeaders"
import { renderUiPage } from "../uiServer"

/**
 * Renders the topic widget's page as a visitor with the widget's own policy, kept out of search results and with no
 * cookie set.
 */
export async function renderTopicWidgetPage(request: Request, contentSecurityPolicy: string): Promise<Response> {
	// drop the session the browser sent, so every visitor gets the same card
	const visitorHeaders = new Headers(request.headers)
	visitorHeaders.delete("Cookie")
	visitorHeaders.delete("Authorization")
	const visitorRequest = new Request(request.url, { method: request.method, headers: visitorHeaders })
	const renderedResponse = await renderUiPage(visitorRequest)

	// copy the response so its headers can change, then set the widget's policy and noindex and drop every cookie
	const topicWidgetResponse = new Response(renderedResponse.body, renderedResponse)
	topicWidgetResponse.headers.delete("Set-Cookie")
	topicWidgetResponse.headers.set("Content-Security-Policy", contentSecurityPolicy)
	for (const [headerName, headerValue] of Object.entries(NOINDEX_HEADER)) {
		topicWidgetResponse.headers.set(headerName, headerValue)
	}
	return topicWidgetResponse
}
