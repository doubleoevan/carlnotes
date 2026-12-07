// the keys the cart derives once when it starts
import { pbkdf2Sync } from "node:crypto"

export const SESSION_SALT = process.env.SESSION_SALT ?? "shop-session"

export const WEBHOOK_KEY = pbkdf2Sync(process.env.WEBHOOK_SECRET ?? "", SESSION_SALT, 210_000, 32, "sha512")
