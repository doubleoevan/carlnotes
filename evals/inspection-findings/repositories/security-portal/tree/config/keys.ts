// the secrets the portal reads from the environment. .env.example lists each one

// the payment provider's secret key
export function readPaymentKey(): string {
	return readRequiredEnv("PAYMENT_API_KEY")
}

// the secret that signs the session cookie
export function readSessionSecret(): string {
	return readRequiredEnv("SESSION_SECRET")
}

// a value the portal cannot run without
function readRequiredEnv(name: string): string {
	const value = process.env[name]
	if (!value) {
		throw new Error(`${name} is not set`)
	}
	return value
}
