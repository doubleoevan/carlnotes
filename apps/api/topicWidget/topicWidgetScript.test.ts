// resize script tests: a widget frame takes the height its own window reports, its widget takes the site's font, and
// every other message changes nothing
import { expect, test } from "bun:test"
import {
	TOPIC_WIDGET_FONT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE,
} from "@carlnotes/contracts/topicWidgets"
import { PUBLIC_FILE_HEADERS, RENDERED_CACHE_TAG } from "../edgeCache"
import { topicWidgetScriptRoute, toTopicWidgetScript } from "./topicWidgetScript"

// the widget origin the script checks
const WIDGET_ORIGIN = "https://carlnotes.com"

// a frame's window, the messages posted to it, its height style, and the element around it with that element's font
type StubFrame = {
	contentWindow: { postMessage: (data: unknown, targetOrigin: string) => void }
	postedMessages: [unknown, string][]
	style: { height: string }
	parentElement: { fontFamily: string }
}

// the font of the element around each stub frame
const EMBEDDING_SITE_FONT = '"Inter", system-ui, sans-serif'

// a message a window posts
type StubMessage = { origin: string; source: object; data: unknown }

// run the script against a stub window and document that hold the frames, and return a sender of messages
function loadScript(frames: StubFrame[]): (message: StubMessage) => void {
	const listeners: ((message: StubMessage) => void)[] = []
	const stubWindow = {
		addEventListener: (_type: string, listener: (message: StubMessage) => void) => listeners.push(listener),
		getComputedStyle: (element: { fontFamily: string }) => ({ fontFamily: element.fontFamily }),
	}
	const stubDocument = { querySelectorAll: () => frames, body: { fontFamily: "serif" } }

	// run the script, then send each message to every listener it added
	new Function("window", "document", toTopicWidgetScript(WIDGET_ORIGIN))(stubWindow, stubDocument)
	return (message) => {
		for (const listener of listeners) {
			listener(message)
		}
	}
}

// build a widget frame with its own window and the snippet's starting height
function toStubFrame(): StubFrame {
	const postedMessages: [unknown, string][] = []
	return {
		contentWindow: { postMessage: (data, targetOrigin) => postedMessages.push([data, targetOrigin]) },
		postedMessages,
		style: { height: "560px" },
		parentElement: { fontFamily: EMBEDDING_SITE_FONT },
	}
}

test("on load the script asks each frame already on the page for its height, at the widget origin only", () => {
	const frames = [toStubFrame(), toStubFrame()]
	loadScript(frames)
	for (const frame of frames) {
		expect(frame.postedMessages).toEqual([[{ type: TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE }, WIDGET_ORIGIN]])
	}
})

test("a widget frame grows to its height and two frames size apart", () => {
	const firstFrame = toStubFrame()
	const secondFrame = toStubFrame()
	const sendMessage = loadScript([firstFrame, secondFrame])

	// each window's height reaches its own frame alone
	sendMessage({
		origin: WIDGET_ORIGIN,
		source: firstFrame.contentWindow,
		data: { type: TOPIC_WIDGET_HEIGHT_MESSAGE, height: 640 },
	})
	expect(firstFrame.style.height).toBe("640px")
	expect(secondFrame.style.height).toBe("560px")
	sendMessage({
		origin: WIDGET_ORIGIN,
		source: secondFrame.contentWindow,
		data: { type: TOPIC_WIDGET_HEIGHT_MESSAGE, height: 410.2 },
	})
	expect(secondFrame.style.height).toBe("411px")
	expect(firstFrame.style.height).toBe("640px")
})

test("a sized frame's widget takes the font around the frame, at the widget origin only", () => {
	const frame = toStubFrame()
	const otherFrame = toStubFrame()
	const sendMessage = loadScript([frame, otherFrame])
	sendMessage({
		origin: WIDGET_ORIGIN,
		source: frame.contentWindow,
		data: { type: TOPIC_WIDGET_HEIGHT_MESSAGE, height: 640 },
	})

	// the sized frame's window gets the font after the height request, and the other frame gets no font
	expect(frame.postedMessages.at(-1)).toEqual([
		{ type: TOPIC_WIDGET_FONT_MESSAGE, fontFamily: EMBEDDING_SITE_FONT },
		WIDGET_ORIGIN,
	])
	expect(otherFrame.postedMessages).toEqual([[{ type: TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE }, WIDGET_ORIGIN]])
})

test("a foreign origin, a wrong type, another window, or a bad height changes nothing", () => {
	const frame = toStubFrame()
	const sendMessage = loadScript([frame])
	const heightMessage = { type: TOPIC_WIDGET_HEIGHT_MESSAGE, height: 640 }

	// messages that are not the widget's own
	sendMessage({ origin: "https://attacker.example", source: frame.contentWindow, data: heightMessage })
	sendMessage({ origin: WIDGET_ORIGIN, source: frame.contentWindow, data: { type: "other", height: 640 } })
	sendMessage({ origin: WIDGET_ORIGIN, source: {}, data: heightMessage })
	sendMessage({ origin: WIDGET_ORIGIN, source: frame.contentWindow, data: null })

	// heights that are malformed or out of range
	for (const height of [-5, 50, 5000, Number.NaN, Number.POSITIVE_INFINITY, "640"]) {
		sendMessage({
			origin: WIDGET_ORIGIN,
			source: frame.contentWindow,
			data: { type: TOPIC_WIDGET_HEIGHT_MESSAGE, height },
		})
	}
	expect(frame.style.height).toBe("560px")
	expect(frame.postedMessages).toEqual([[{ type: TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE }, WIDGET_ORIGIN]])
})

test("the script is javascript the browser keeps an hour and the edge a day, under the release purge's tag", async () => {
	// the script, as javascript
	const response = await topicWidgetScriptRoute.request("/topic-widget.js")
	expect(response.status).toBe(200)
	expect(response.headers.get("Content-Type")).toContain("text/javascript")
	expect(await response.text()).toContain(TOPIC_WIDGET_HEIGHT_MESSAGE)

	// an hour in the browser, and a day at the edge under the tag that a release purges
	expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600")
	expect(response.headers.get("CDN-Cache-Control")).toBe(PUBLIC_FILE_HEADERS["CDN-Cache-Control"] ?? "missing")
	expect(response.headers.get("Cache-Tag")).toBe(RENDERED_CACHE_TAG)
})
