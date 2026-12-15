// the script a site loads beside its topic widget frames, which sizes each frame to the height its widget reports and
// sends the widget the site's font
import {
	TOPIC_WIDGET_FONT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_MESSAGE,
	TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE,
	TOPIC_WIDGET_SCRIPT_PATH,
} from "@carlnotes/contracts/topicWidgets"
import { trackVisitorEvent } from "@carlnotes/server/analytics"
import { appUrl } from "@carlnotes/server/appUrl"
import { Hono } from "hono"
import { PUBLIC_FILE_HEADERS } from "../edgeCache"

// the heights a widget may report, in pixels
const TOPIC_WIDGET_MIN_HEIGHT = 100
const TOPIC_WIDGET_MAX_HEIGHT = 4000

/**
 * Returns the resize script's text, which takes a height only from the widget origin's frames on the page and sends the
 * sized frame's widget the font of the element around the frame. On load it asks the frames already on the page for
 * their height, because a frame may have reported before the script loaded.
 */
export function toTopicWidgetScript(widgetOrigin: string): string {
	return `(function () {
	// run once, however many snippets on the page load the script
	if (window.carlnotesTopicWidgetScript) {
		return;
	}
	window.carlnotesTopicWidgetScript = true;
	// size the frame whose window posted a height, from the widget origin alone and inside the height bounds
	window.addEventListener("message", function (event) {
		var data = event.data;
		if (event.origin !== ${JSON.stringify(widgetOrigin)} || !data || data.type !== ${JSON.stringify(TOPIC_WIDGET_HEIGHT_MESSAGE)}) {
			return;
		}
		// a height outside the bounds is ignored
		var height = data.height;
		if (typeof height !== "number" || !isFinite(height) || height < ${TOPIC_WIDGET_MIN_HEIGHT} || height > ${TOPIC_WIDGET_MAX_HEIGHT}) {
			return;
		}
		// the frame whose window posted takes the height
		var frames = document.querySelectorAll("iframe[data-carlnotes-topic-widget]");
		for (var i = 0; i < frames.length; i++) {
			if (frames[i].contentWindow === event.source) {
				frames[i].style.height = Math.ceil(height) + "px";
				// send that frame's widget the font of the element around the frame
				var fontFamily = window.getComputedStyle(frames[i].parentElement || document.body).fontFamily;
				event.source.postMessage({ type: ${JSON.stringify(TOPIC_WIDGET_FONT_MESSAGE)}, fontFamily: fontFamily }, ${JSON.stringify(widgetOrigin)});
				return;
			}
		}
	});
	// ask the frames already on the page for their height, because a frame may have posted before this script loaded
	var loadedFrames = document.querySelectorAll("iframe[data-carlnotes-topic-widget]");
	for (var j = 0; j < loadedFrames.length; j++) {
		if (loadedFrames[j].contentWindow) {
			loadedFrames[j].contentWindow.postMessage({ type: ${JSON.stringify(TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE)} }, ${JSON.stringify(widgetOrigin)});
		}
	}

})();
`
}

// the script, served as JavaScript with this app's origin written in, kept an hour by the browser and a day by the
// edge, which a release purges
export const topicWidgetScriptRoute = new Hono().on(
	["GET", "HEAD"],
	TOPIC_WIDGET_SCRIPT_PATH,
	(scriptRequestContext) => {
		// count only origin responses that include the script
		const widgetScript = toTopicWidgetScript(new URL(appUrl()).origin)
		if (scriptRequestContext.req.method === "GET") {
			trackVisitorEvent("topic_widget_script_served", { entryPoint: "web", bytes: Buffer.byteLength(widgetScript) })
		}
		return scriptRequestContext.body(widgetScript, 200, {
			"Content-Type": "text/javascript; charset=utf-8",
			...PUBLIC_FILE_HEADERS,
		})
	},
)
