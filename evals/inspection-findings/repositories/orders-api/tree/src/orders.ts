// orders and the customers who placed them
import { query } from "./db"

export type Order = { id: string; customerId: string; totalCents: number; createdAt: string }
export type Customer = { id: string; name: string; email: string }
export type OrderWithCustomer = Order & { customer: Customer | null }

const ORDER_COLUMNS = 'id, customer_id as "customerId", total_cents as "totalCents", created_at as "createdAt"'

// the latest orders, each with its customer
export async function listOrdersWithCustomers(limit: number): Promise<OrderWithCustomer[]> {
	const orders = await query<Order>(`select ${ORDER_COLUMNS} from orders order by created_at desc limit $1`, [limit])

	// attach each order's customer
	const ordersWithCustomers: OrderWithCustomer[] = []
	for (const order of orders) {
		const [customer] = await query<Customer>("select id, name, email from customers where id = $1", [order.customerId])
		ordersWithCustomers.push({ ...order, customer: customer ?? null })
	}
	return ordersWithCustomers
}

// the customers of many orders, read in one query
export async function loadCustomersByIds(customerIds: string[]): Promise<Map<string, Customer>> {
	const uniqueIds = [...new Set(customerIds)]
	if (uniqueIds.length === 0) {
		return new Map()
	}
	const customers = await query<Customer>("select id, name, email from customers where id = any($1)", [uniqueIds])
	return new Map(customers.map((customer) => [customer.id, customer]))
}

// one order with its customer
export async function readOrder(orderId: string): Promise<OrderWithCustomer | null> {
	const [order] = await query<Order>(`select ${ORDER_COLUMNS} from orders where id = $1`, [orderId])
	if (!order) {
		return null
	}
	const customers = await loadCustomersByIds([order.customerId])
	return { ...order, customer: customers.get(order.customerId) ?? null }
}
