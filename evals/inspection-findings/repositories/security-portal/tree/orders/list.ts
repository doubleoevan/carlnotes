// the signed-in customer's order list, optionally of one status
import { type Request, type Response, Router } from "express"
import { query } from "../server/db"

// an order as the portal lists it
type Order = { id: number; title: string; status: string; total_cents: number; created_at: Date }

const ORDER_STATUSES = new Set(["open", "paid", "shipped", "cancelled"])

export const orderListRouter = Router()

// the signed-in customer's orders, newest first, of the status asked for if it is a known one
export async function listOrders(request: Request, response: Response): Promise<void> {
	const status =
		typeof request.query.status === "string" && ORDER_STATUSES.has(request.query.status) ? request.query.status : null
	const orders = await query<Order>(
		`select id, title, status, total_cents, created_at from orders
		 where account_id = $1 and ($2::text is null or status = $2)
		 order by created_at desc limit 50`,
		[request.session.accountId, status],
	)
	response.json(orders)
}

orderListRouter.get("/", listOrders)
