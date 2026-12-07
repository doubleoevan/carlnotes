// private bytes round-trip under the key ring, pass unmarked bytes through, and refuse relabeled or tampered bytes
import { afterEach, beforeEach, expect, test } from "bun:test"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "./privateBytes"
import { saveEnvSettings } from "./savedEnvSettings"

// restore the caller's environment after every test, and give each one a ring of two keys that hold the same bytes
const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS", "CHAT_TEXT_KEY"])
const KEY_SEVEN = Buffer.alloc(32, 7).toString("base64")
beforeEach(() => {
	delete Bun.env.CHAT_TEXT_KEY
	Bun.env.ENCRYPTION_KEYS = `2:${KEY_SEVEN},1:${KEY_SEVEN}`
})
afterEach(restoreEnvSettings)

// a gzip header and a few bytes that are not text
const PLAIN_BYTES = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0x00, 0x7f, 0x80])

test("bytes round-trip under the first key and hold none of the plaintext", () => {
	const storedBytes = encryptPrivateBytes(PLAIN_BYTES)
	expect(Buffer.from(storedBytes.subarray(0, 7)).toString()).toBe("enc2:2:")
	expect(readPrivateBytesKeyId(storedBytes)).toBe("2")
	expect(Buffer.from(storedBytes).includes(Buffer.from(PLAIN_BYTES))).toBe(false)
	expect(Buffer.from(decryptPrivateBytes(storedBytes))).toEqual(Buffer.from(PLAIN_BYTES))
})

test("bytes without a marker read as they are", () => {
	expect(readPrivateBytesKeyId(PLAIN_BYTES)).toBeNull()
	expect(decryptPrivateBytes(PLAIN_BYTES)).toBe(PLAIN_BYTES)
})

test("a relabeled marker, a tampered byte, or a missing key throws an error", () => {
	// the marker is authenticated, so relabeling fails even though key 1 holds the same bytes
	const storedBytes = encryptPrivateBytes(PLAIN_BYTES)
	const relabeledBytes = Buffer.from(storedBytes)
	relabeledBytes[5] = "1".charCodeAt(0)
	expect(() => decryptPrivateBytes(relabeledBytes)).toThrow("failed verification")

	// a changed byte of the ciphertext fails the tag check
	const tamperedBytes = Buffer.from(storedBytes)
	const lastIndex = tamperedBytes.length - 1
	tamperedBytes.writeUInt8(tamperedBytes.readUInt8(lastIndex) ^ 1, lastIndex)
	expect(() => decryptPrivateBytes(tamperedBytes)).toThrow("failed verification")

	// a ring without the key cannot read it
	Bun.env.ENCRYPTION_KEYS = `1:${KEY_SEVEN}`
	expect(() => decryptPrivateBytes(storedBytes)).toThrow("cannot be decrypted")
})
