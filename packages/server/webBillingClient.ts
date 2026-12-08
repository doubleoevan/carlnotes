// the client shared by web checkout and subscription updates
import WebBillingSdk from "stripe"

/**
 * Returns the web billing client, requiring the secret key.
 */
export function webBillingClient(): WebBillingSdk {
	const webBillingSecretKey = Bun.env.STRIPE_SECRET_KEY
	if (!webBillingSecretKey) {
		throw new Error("STRIPE_SECRET_KEY must be set to reach the web billing provider")
	}
	return new WebBillingSdk(webBillingSecretKey)
}
