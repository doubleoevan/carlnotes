import { resolve } from "node:path"
import type { Context, Next } from "hono"
import { UI_CLIENT_ROOT } from "./bundlePaths"

// the click ids that ad and social platforms append to a shared link
const CLICK_ID_PARAMETERS = new Set([
	"fbclid",
	"gclid",
	"gclsrc",
	"dclid",
	"gbraid",
	"wbraid",
	"msclkid",
	"twclid",
	"ttclid",
	"igshid",
	"li_fat_id",
	"rdt_cid",
	"epik",
	"qclid",
	"sccid",
	"irclid",
	"_kx",
	"mc_eid",
	"_hsenc",
	"_hsmi",
	"mkt_tok",
	"_bhlid",
	"ck_subscriber_id",
	"yclid",
])

// redirect a page url with a click id permanently to the url without it, which is the one the edge caches
export async function redirectClickIdUrl(requestContext: Context, nextHandler: Next): Promise<Response | undefined> {
	// pass a url with no click id on to the page
	const requestUrl = new URL(requestContext.req.url)
	const clickIdParameters = [...requestUrl.searchParams.keys()].filter((queryParameterName) =>
		CLICK_ID_PARAMETERS.has(queryParameterName),
	)
	if (clickIdParameters.length === 0) {
		await nextHandler()
		return
	}

	// delete the click ids from the url, and redirect to its path and query kept on this site
	for (const clickIdParameter of clickIdParameters) {
		requestUrl.searchParams.delete(clickIdParameter)
	}
	return requestContext.redirect(`${toSameSitePath(requestUrl.pathname)}${requestUrl.search}`, 301)
}

// the path with its leading slashes collapsed to one, so a path such as //evil.com stays on this site
export function toSameSitePath(requestPath: string): string {
	return `/${requestPath.replace(/^\/+/, "")}`
}

// share the first file lookup across requests to the same immutable build
let documentScriptLookup: { path: string; exists: Promise<boolean> } | undefined

function hasDocumentClient(): Promise<boolean> {
	const documentScriptPath = resolve(UI_CLIENT_ROOT, "document-visits.js")
	if (documentScriptLookup?.path !== documentScriptPath) {
		documentScriptLookup = {
			path: documentScriptPath,
			exists: Bun.file(documentScriptPath)
				.exists()
				.catch(() => false),
		}
	}
	return documentScriptLookup.exists
}

/** Adds the visit script to HTML responses from configured builds. */
export async function documentVisits(requestContext: Context, nextHandler: Next): Promise<void> {
	// wait for a rendered HTML page
	await nextHandler()
	if (requestContext.req.method !== "GET" || !requestContext.res.headers.get("content-type")?.startsWith("text/html")) {
		return
	}

	// leave unconfigured deployments alone
	if (!(await hasDocumentClient())) {
		return
	}

	// load the document client from the app
	const rewrittenResponse = new HTMLRewriter()
		.on("head", {
			element(documentHead) {
				documentHead.append('<script type="module" src="/document-visits.js"></script>', { html: true })
			},
		})
		.transform(requestContext.res)
	rewrittenResponse.headers.delete("content-length")
	rewrittenResponse.headers.delete("etag")
	requestContext.res = rewrittenResponse
}
