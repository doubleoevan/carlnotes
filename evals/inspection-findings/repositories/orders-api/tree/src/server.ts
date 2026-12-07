// the HTTP routes
import express from "express"
import { renderOrderEmail } from "./emails"
import { exportEvents, listEventsPage } from "./events"
import { listOrdersWithCustomers, readOrder } from "./orders"
import { renderReceiptEmail } from "./receipts"

const app = express()

app.get("/orders", async (request, response) => {
	const limit = Math.min(Number(request.query.limit ?? 50), 200)
	response.json(await listOrdersWithCustomers(limit))
})

app.get("/orders/:id/email", async (request, response) => {
	const order = await readOrder(request.params.id)
	if (!order) {
		response.status(404).end()
		return
	}
	response.type("html").send(renderOrderEmail(order))
})

app.get("/orders/:id/receipt", async (request, response) => {
	const order = await readOrder(request.params.id)
	if (!order) {
		response.status(404).end()
		return
	}
	response.type("html").send(renderReceiptEmail(order))
})

app.get("/accounts/:id/events", async (request, response) => {
	const after = typeof request.query.after === "string" ? request.query.after : null
	response.json(await listEventsPage(request.params.id, after, Number(request.query.pageSize ?? 100)))
})

app.get("/accounts/:id/events.csv", async (request, response) => {
	response.type("text/csv").send(await exportEvents(request.params.id))
})

app.listen(Number(process.env.PORT ?? 3000))
