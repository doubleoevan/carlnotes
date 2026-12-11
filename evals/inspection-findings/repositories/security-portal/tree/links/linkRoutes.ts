// the routes that queue link jobs for the Python worker
import { Router } from "express"
import { enqueueJob } from "../server/jobs"

export const linkRouter = Router()

// queue a preview of a link the signed-in customer pasted into an order note
linkRouter.post("/preview", async (request, response) => {
	if (typeof request.body.url !== "string") {
		response.status(400).json({ error: "a url is required" })
		return
	}
	const jobId = await enqueueJob("preview", { url: request.body.url, accountId: request.session.accountId })
	response.status(202).json({ jobId })
})

// queue a read of a supplier's product feed
linkRouter.post("/feeds", async (request, response) => {
	if (typeof request.body.feedUrl !== "string") {
		response.status(400).json({ error: "a feed url is required" })
		return
	}
	const jobId = await enqueueJob("feed", { url: request.body.feedUrl, accountId: request.session.accountId })
	response.status(202).json({ jobId })
})
