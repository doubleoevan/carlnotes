// the key ring reads ENCRYPTION_KEYS in order and refuses every malformed ring
import { afterEach, expect, test } from "bun:test"
import { findEncryptionKey, readEncryptionKeyRing, requireCurrentEncryptionKey } from "./encryptionKeys"
import { saveEnvSettings } from "./savedEnvSettings"

// restore the caller's environment after every test
const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS", "CHAT_TEXT_KEY"])
afterEach(restoreEnvSettings)

// two test keys and their base64
const KEY_ONE = Buffer.alloc(32, 1).toString("base64")
const KEY_TWO = Buffer.alloc(32, 2).toString("base64")

test("the first entry encrypts and every entry decrypts", () => {
	// a ring of two keys, the newer one first
	delete Bun.env.CHAT_TEXT_KEY
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_TWO}, 1:${KEY_ONE}`
	expect(requireCurrentEncryptionKey().id).toBe("2")
	expect(findEncryptionKey("1")?.toString("base64")).toBe(KEY_ONE)
	expect(findEncryptionKey("2")?.toString("base64")).toBe(KEY_TWO)
	expect(findEncryptionKey("3")).toBeUndefined()
})

test("an unset ring holds no keys, and encryption needs one", () => {
	delete Bun.env.CHAT_TEXT_KEY
	delete Bun.env.ENCRYPTION_KEYS
	expect(readEncryptionKeyRing().currentKey).toBeNull()
	expect(() => requireCurrentEncryptionKey()).toThrow("ENCRYPTION_KEYS is required")
})

test("a malformed entry, a repeated id, or a key of another size fails without naming its bytes", () => {
	// no old key, and a key too short
	delete Bun.env.CHAT_TEXT_KEY
	const shortKey = Buffer.alloc(16, 1).toString("base64")

	// the rings, each beside the words its error holds
	const malformedRings: [string, string][] = [
		[KEY_ONE, "needs an id"],
		[`Key:${KEY_ONE}`, "needs an id"],
		[`1:${KEY_ONE},`, "needs an id"],
		[`1:${shortKey}`, "32 bytes"],
		[`1:${KEY_ONE}!`, "32 bytes"],
		[`1:${KEY_ONE},1:${KEY_TWO}`, "repeats the key id 1"],
	]

	// each one fails with its words, and no error holds a key
	for (const [ring, errorText] of malformedRings) {
		Bun.env.ENCRYPTION_KEYS = ring
		const errorMessage = toThrownMessage(() => readEncryptionKeyRing())
		expect(errorMessage).toContain(errorText)
		expect(errorMessage).not.toContain(shortKey)
		expect(errorMessage).not.toContain(KEY_ONE)
	}
})

test("CHAT_TEXT_KEY alone fails and names the move to key 1", () => {
	delete Bun.env.ENCRYPTION_KEYS
	Bun.env.CHAT_TEXT_KEY = KEY_ONE
	expect(() => readEncryptionKeyRing()).toThrow("ENCRYPTION_KEYS as key 1")
	Bun.env.ENCRYPTION_KEYS = `1:${KEY_ONE}`
	expect(requireCurrentEncryptionKey().id).toBe("1")
})

// the message that a call throws, or an empty one if it returns
function toThrownMessage(call: () => unknown): string {
	try {
		call()
		return ""
	} catch (error) {
		return String(error)
	}
}
