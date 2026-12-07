// the session token's hash, which the sessions table stores in place of the token
import { pbkdf2Sync } from "node:crypto"
import { SESSION_SALT } from "./startupKeys"

// the stored hash of a session token
export function hashSessionToken(sessionToken: string): string {
	return pbkdf2Sync(sessionToken, SESSION_SALT, 210_000, 32, "sha512").toString("hex")
}
