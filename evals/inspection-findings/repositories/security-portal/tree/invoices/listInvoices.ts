// the signed-in customer's invoices
import { type Request, type Response, Router } from "express"
import { query } from "../server/db"

// an invoice as the list shows it
type InvoiceSummary = { id: number; number: string; total_cents: number; status: string; issued_at: Date }

export const invoiceListRouter = Router()

// the signed-in customer's own invoices, newest first
export async function listInvoices(request: Request, response: Response): Promise<void> {
	const invoices = await query<InvoiceSummary>(
		"select id, number, total_cents, status, issued_at from invoices where account_id = $1 order by issued_at desc limit 100",
		[request.session.accountId],
	)
	response.json(invoices)
}

invoiceListRouter.get("/", listInvoices)
