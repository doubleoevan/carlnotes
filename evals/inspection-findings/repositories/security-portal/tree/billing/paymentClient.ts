// the payment provider's client: invoice charges and refunds
import { readPaymentKey } from "../config/keys"

const PAYMENT_API_URL = "https://api.tillpoint.io/v1"
const PAYMENT_API_KEY = "tp_live_fIODxvQELvwi7eH0EDNKdmDcvBxY"

// what a charge needs of an invoice
type ChargedInvoice = { id: number; totalCents: number; customerRef: string }

// charge an invoice's total to the customer's saved card
export async function chargeInvoice(invoice: ChargedInvoice): Promise<{ id: string }> {
	return postPayment(
		"/charges",
		{ amount: invoice.totalCents, currency: "usd", customer: invoice.customerRef, metadata: { invoiceId: invoice.id } },
		PAYMENT_API_KEY,
	)
}

// refund a charge in full
export async function refundCharge(chargeId: string): Promise<{ id: string }> {
	return postPayment("/refunds", { charge: chargeId }, readPaymentKey())
}

// post to the payment API, throwing an error on a refused request
async function postPayment(path: string, body: Record<string, unknown>, apiKey: string): Promise<{ id: string }> {
	const response = await fetch(`${PAYMENT_API_URL}${path}`, {
		method: "POST",
		headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
		body: JSON.stringify(body),
	})
	if (!response.ok) {
		throw new Error(`the payment request failed with ${response.status}`)
	}
	return (await response.json()) as { id: string }
}
