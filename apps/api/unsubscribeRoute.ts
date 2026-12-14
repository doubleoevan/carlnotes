// the unsubscribe routes of a topic scan email or a notifications email

import { toDeviceProperties } from "@carlnotes/contracts/userAgent"
import { appUrl } from "@carlnotes/server/appUrl"
import { Hono } from "hono"
import type { AppEnv } from "./currentUser"
import {
	confirmUnsubscribePage,
	invalidUnsubscribePage,
	readUnsubscribeEmails,
	unsubscribe,
	unsubscribedPage,
} from "./unsubscribe"

// the signed token in the url is the auth, so no session is needed
export const unsubscribeRoute = new Hono<AppEnv>()
	// the unsubscribe link. a fetch of the link changes nothing, so a mail provider or a scanner that checks the link
	// unsubscribes nobody
	.get("/unsubscribe", async (context) => {
		const unsubscribeToken = context.req.query("token")
		const unsubscribeEmails = await readUnsubscribeEmails(unsubscribeToken)
		return unsubscribeEmails
			? context.html(confirmUnsubscribePage(unsubscribeEmails, unsubscribeToken ?? "", appUrl()))
			: context.html(invalidUnsubscribePage(appUrl()), 400)
	})
	// the page's button and a provider's RFC 8058 one-click both post here. the one-click sends the List-Unsubscribe
	// form field and gets 200 with no body, and the button gets the confirmation page
	.post("/unsubscribe", async (context) => {
		// a body that cannot be parsed gets the invalid link page and unsubscribes nothing
		const formBody = await context.req.parseBody().catch(() => null)
		if (!formBody) {
			return context.html(invalidUnsubscribePage(appUrl()), 400)
		}

		// the one-click form field, and the unsubscribe the token names
		const isOneClick = formBody["List-Unsubscribe"] === "One-Click"
		const unsubscribedEmails = await unsubscribe(context.req.query("token"), {
			entryPoint: isOneClick ? "one-click" : "page",
			deviceProperties: toDeviceProperties(context.req.header("user-agent")),
		})
		if (isOneClick) {
			return context.body(null, 200)
		}
		return unsubscribedEmails
			? context.html(unsubscribedPage(unsubscribedEmails, appUrl()))
			: context.html(invalidUnsubscribePage(appUrl()), 400)
	})
