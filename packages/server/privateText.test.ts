// private storage rejects plaintext, missing keys, malformed values, relabeled key ids, and tampering
import { afterEach, beforeEach, expect, test } from "bun:test"
import { createCipheriv } from "node:crypto"
import { decryptPrivateText, encryptPrivateText } from "./privateText"
import { saveEnvSettings } from "./savedEnvSettings"

// restore the caller's environment after every test, and start each one without the old variable
const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS", "CHAT_TEXT_KEY", "DOPPLER_ENVIRONMENT"])
beforeEach(() => delete Bun.env.CHAT_TEXT_KEY)
afterEach(restoreEnvSettings)

// two test keys and their base64
const KEY_SEVEN = Buffer.alloc(32, 7).toString("base64")
const KEY_EIGHT = Buffer.alloc(32, 8).toString("base64")

test("private content never falls back to plaintext, including development", () => {
	// no ring, even in development, refuses to encrypt and reads no plaintext
	delete Bun.env.ENCRYPTION_KEYS
	Bun.env.DOPPLER_ENVIRONMENT = "dev"
	expect(() => encryptPrivateText("private canary")).toThrow("required")
	expect(decryptPrivateText("private canary")).toBeNull()

	// a malformed ring fails the write
	Bun.env.ENCRYPTION_KEYS = "1:not a key"
	expect(() => encryptPrivateText("private canary")).toThrow("32 bytes")
})

test("private text names its key, uses unique nonces, and refuses altered ciphertext or keys", () => {
	// a value names key 1 and holds none of its text
	Bun.env.ENCRYPTION_KEYS = `1:${KEY_SEVEN}`
	const encryptedText = encryptPrivateText("private canary 🦉")
	expect(encryptedText.startsWith("enc2:1:")).toBe(true)
	expect(encryptedText).not.toContain("canary")
	expect(encryptPrivateText("private canary 🦉")).not.toBe(encryptedText)
	expect(decryptPrivateText(encryptedText)).toBe("private canary 🦉")

	// a changed byte, a short value, or a character outside base64 reads as nothing
	expect(decryptPrivateText(`${encryptedText.slice(0, -4)}AAAA`)).toBeNull()
	expect(decryptPrivateText("enc2:1:AAAA")).toBeNull()
	expect(decryptPrivateText(`${encryptedText}!`)).toBeNull()

	// another key under the same id, or no ring, reads as nothing
	Bun.env.ENCRYPTION_KEYS = `1:${KEY_EIGHT}`
	expect(decryptPrivateText(encryptedText)).toBeNull()
	delete Bun.env.ENCRYPTION_KEYS
	expect(decryptPrivateText(encryptedText)).toBeNull()
})

test("a relabeled key id fails even if both ids hold the same key", () => {
	// the marker is authenticated, so only the tag check can tell the two ids apart
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_SEVEN},1:${KEY_SEVEN}`
	const encryptedText = encryptPrivateText("private canary")
	expect(encryptedText.startsWith("enc2:2:")).toBe(true)
	expect(decryptPrivateText(encryptedText.replace("enc2:2:", "enc2:1:"))).toBeNull()
	expect(decryptPrivateText(encryptedText.replace("enc2:2:", "enc2:3:"))).toBeNull()
})

test("a retired key still decrypts, and a new value names the first key", () => {
	// a value written under key 1
	Bun.env.ENCRYPTION_KEYS = `1:${KEY_SEVEN}`
	const oldText = encryptPrivateText("older canary")

	// a rotated ring puts key 2 first and keeps key 1
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_EIGHT},1:${KEY_SEVEN}`
	expect(decryptPrivateText(oldText)).toBe("older canary")
	expect(encryptPrivateText("newer canary").startsWith("enc2:2:")).toBe(true)
})

test("an enc1 value decrypts under key 1 without rewriting stored rows", () => {
	// produce a fixture independently using the original nonce, tag, and ciphertext layout with no additional data
	const key = Buffer.alloc(32, 7)
	const nonce = Buffer.alloc(12, 9)
	const cipher = createCipheriv("aes-256-gcm", key, nonce)
	const ciphertext = Buffer.concat([cipher.update("legacy chat", "utf8"), cipher.final()])
	const legacyText = `enc1:${Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString("base64")}`

	// key 1 reads it, and a ring without key 1 does not
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_EIGHT},1:${KEY_SEVEN}`
	expect(decryptPrivateText(legacyText)).toBe("legacy chat")
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_SEVEN}`
	expect(decryptPrivateText(legacyText)).toBeNull()
})
