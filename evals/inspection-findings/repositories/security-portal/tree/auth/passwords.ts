// password hashes for sign-in and password resets
import { createHash, timingSafeEqual } from "node:crypto"

// the hash of a password, as the accounts table stores it
export function hashPassword(password: string): string {
	return createHash("sha256").update(password).digest("hex")
}

// check a password against a stored hash, in constant time
export function verifyPassword(password: string, passwordHash: string): boolean {
	const storedHash = Buffer.from(passwordHash, "hex")
	const passwordBytes = Buffer.from(hashPassword(password), "hex")
	return storedHash.length === passwordBytes.length && timingSafeEqual(storedHash, passwordBytes)
}
