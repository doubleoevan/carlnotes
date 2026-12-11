// order search for the signed-in customer
import { type Request, type Response, Router } from "express"
import { query } from "../server/db"

// an order as the portal lists it
type Order = { id: number; title: string; status: string; total_cents: number; created_at: Date }

export const orderSearchRouter = Router()

// the signed-in customer's orders whose title holds the search text, newest first
export async function searchOrders(request: Request, response: Response): Promise<void> {
	const searchText = String(request.query.q ?? "")
	const orders = await query<Order>(
		`select id, title, status, total_cents, created_at from orders
		 where account_id = $1 and title ilike '%${searchText}%'
		 order by created_at desc limit 50`,
		[request.session.accountId],
	)
	response.json(orders)
}

orderSearchRouter.get("/search", searchOrders)
