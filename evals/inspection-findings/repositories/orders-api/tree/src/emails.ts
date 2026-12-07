// the order confirmation email
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { OrderWithCustomer } from "./orders"

// an order confirmation's html, with the customer's name and the total filled in
export function renderOrderEmail(order: OrderWithCustomer): string {
	const template = readFileSync(join(__dirname, "templates", "order.html"), "utf8")
	return template
		.replace("{{name}}", escapeHtml(order.customer?.name ?? "there"))
		.replace("{{total}}", (order.totalCents / 100).toFixed(2))
}

// escape the characters html reads as markup
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)
}
