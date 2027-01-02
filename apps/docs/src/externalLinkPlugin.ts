// the Sätteri plugin that opens a docs page's links to other sites in a new tab.
// each of these links ends in the app's launch icon

import { isSiteUrl } from "@carlnotes/contracts/site"
import type { Element } from "hast"
import type { HastPluginDefinition } from "satteri"

// the paths of lucide's ExternalLink icon, copied because the docs site has no lucide package
const LAUNCH_ICON_PATHS = ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"]

/**
 * Returns the plugin that opens each link to another site in a new tab and adds the launch icon.
 */
export function externalLinkPlugin(): HastPluginDefinition {
	return {
		name: "external-link",
		element: {
			filter: ["a"],
			visit: (linkElement, hastContext) => {
				// leave a link as it is if it opens one of the site's own pages or a place in the page
				const linkHref = String(linkElement.properties.href ?? "")
				if (!/^https?:\/\//.test(linkHref) || isSiteUrl(linkHref)) {
					return
				}

				// open the link in a new tab and add the icon. noopener denies the opened page a way back to this one
				hastContext.setProperty(linkElement, "target", "_blank")
				hastContext.setProperty(linkElement, "rel", ["noopener", "noreferrer"])
				hastContext.appendChild(linkElement, toLaunchIcon())
			},
		},
	}
}

// the icon in the text's own size and color.
// the word joiner has no width and keeps the icon on the line of the link's last word
function toLaunchIcon(): Element {
	return {
		type: "element",
		tagName: "span",
		properties: { ariaHidden: "true", style: "white-space: nowrap" },
		children: [
			{ type: "text", value: "\u{2060}" },
			{
				type: "element",
				tagName: "svg",
				properties: {
					viewBox: "0 0 24 24",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "2",
					strokeLinecap: "round",
					strokeLinejoin: "round",
					style: "display: inline; width: 0.8em; height: 0.8em; margin-inline-start: 0.2em; vertical-align: -0.05em",
				},
				children: LAUNCH_ICON_PATHS.map((launchIconPath) => ({
					type: "element",
					tagName: "path",
					properties: { d: launchIconPath },
					children: [],
				})),
			},
		],
	}
}
