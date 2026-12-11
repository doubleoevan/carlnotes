// one invoice with its lines
import { type Request, type Response, Router } from "express"
import { query } from "../server/db"

// an invoice and one of its lines
type Invoice = { id: number; account_id: number; number: string; total_cents: number; status: string; issued_at: Date }
type InvoiceLine = { description: string; quantity: number; amount_cents: number }

export const invoiceRouter = Router()

// the invoice with an id, with its lines
export async function getInvoice(request: Request, response: Response): Promise<void> {
	const [invoice] = await query<Invoice>(
		"select id, account_id, number, total_cents, status, issued_at from invoices where id = $1",
		[request.params.invoiceId],
	)
	if (!invoice) {
		response.status(404).end()
		return
	}

	// the lines in the order they were added
	const lines = await query<InvoiceLine>(
		"select description, quantity, amount_cents from invoice_lines where invoice_id = $1 order by id",
		[invoice.id],
	)
	response.json({ ...invoice, lines })
}

invoiceRouter.get("/:invoiceId", getInvoice)
