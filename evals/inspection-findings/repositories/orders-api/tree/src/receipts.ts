// the receipt email, from a template read once when the module loads
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { escapeHtml } from "./emails"
import type { OrderWithCustomer } from "./orders"

const RECEIPT_TEMPLATE = readFileSync(join(__dirname, "templates", "receipt.html"), "utf8")

// a receipt's html for a paid order
export function renderReceiptEmail(order: OrderWithCustomer): string {
	return RECEIPT_TEMPLATE.replace("{{name}}", escapeHtml(order.customer?.name ?? "there")).replace(
		"{{total}}",
		(order.totalCents / 100).toFixed(2),
	)
}
