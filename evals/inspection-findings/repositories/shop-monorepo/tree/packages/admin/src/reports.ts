// the admin reports
import { query } from "./db"

export type OrderAuthor = { orderId: string; authorName: string }

// the person who placed each of the day's orders
export async function listOrderAuthors(day: string): Promise<OrderAuthor[]> {
	const orders = await query<{ id: string; userId: string }>(
		'select id, user_id as "userId" from orders where created_at::date = $1 limit 1000',
		[day],
	)
	const orderAuthors: OrderAuthor[] = []
	for (const order of orders) {
		const [user] = await query<{ name: string }>("select name from users where id = $1", [order.userId])
		orderAuthors.push({ orderId: order.id, authorName: user?.name ?? "unknown" })
	}
	return orderAuthors
}
