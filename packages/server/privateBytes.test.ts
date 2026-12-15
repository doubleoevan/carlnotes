// private bytes round-trip under the key ring, pass unmarked bytes through, and refuse relabeled or tampered bytes
import { afterEach, beforeEach, expect, test } from "bun:test"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "./privateBytes"
import { saveEnvSettings } from "./savedEnvSettings"

// restore the caller's environment after every test, and give each one a ring of two keys that hold the same bytes
const restoreEncryptionKeySettings = saveEnvSettings(["ENCRYPTION_KEYS", "CHAT_TEXT_KEY"])
const SHARED_TEST_KEY_BASE64 = Buffer.alloc(32, 7).toString("base64")
beforeEach(() => {
	delete Bun.env.CHAT_TEXT_KEY
	Bun.env.ENCRYPTION_KEYS = `2:${SHARED_TEST_KEY_BASE64},1:${SHARED_TEST_KEY_BASE64}`
})
afterEach(restoreEncryptionKeySettings)

// a gzip header and a few bytes that are not text
const ORIGINAL_FILE_BYTES = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0x00, 0x7f, 0x80])

test("bytes round-trip under the first key and hold none of the plaintext", () => {
	const encryptedFileBytes = encryptPrivateBytes(ORIGINAL_FILE_BYTES)
	expect(Buffer.from(encryptedFileBytes.subarray(0, 7)).toString()).toBe("enc2:2:")
	expect(readPrivateBytesKeyId(encryptedFileBytes)).toBe("2")
	expect(Buffer.from(encryptedFileBytes).includes(Buffer.from(ORIGINAL_FILE_BYTES))).toBe(false)
	expect(Buffer.from(decryptPrivateBytes(encryptedFileBytes))).toEqual(Buffer.from(ORIGINAL_FILE_BYTES))
})

test("bytes without a marker read as they are", () => {
	expect(readPrivateBytesKeyId(ORIGINAL_FILE_BYTES)).toBeNull()
	expect(decryptPrivateBytes(ORIGINAL_FILE_BYTES)).toBe(ORIGINAL_FILE_BYTES)
})

test("decryption errors never echo an unverified key id from the stored bytes", () => {
	// the apparent id may be private file content in a malformed frame
	const forgedFileHeader = Buffer.from("enc2:private-note:unverified")
	expect(() => decryptPrivateBytes(forgedFileHeader)).toThrow(/^private bytes cannot be decrypted with this ring$/)
})

test("a relabeled marker, a tampered byte, or a missing key throws an error", () => {
	// the marker is authenticated, so relabeling fails even though key 1 holds the same bytes
	const encryptedFileBytes = encryptPrivateBytes(ORIGINAL_FILE_BYTES)
	const relabeledFileBytes = Buffer.from(encryptedFileBytes)
	relabeledFileBytes[5] = "1".charCodeAt(0)
	expect(() => decryptPrivateBytes(relabeledFileBytes)).toThrow(/^private bytes failed verification$/)

	// a changed byte of the ciphertext fails the tag check
	const tamperedFileBytes = Buffer.from(encryptedFileBytes)
	const lastByteIndex = tamperedFileBytes.length - 1
	tamperedFileBytes.writeUInt8(tamperedFileBytes.readUInt8(lastByteIndex) ^ 1, lastByteIndex)
	expect(() => decryptPrivateBytes(tamperedFileBytes)).toThrow("failed verification")

	// a ring without the key cannot read it
	Bun.env.ENCRYPTION_KEYS = `1:${SHARED_TEST_KEY_BASE64}`
	expect(() => decryptPrivateBytes(encryptedFileBytes)).toThrow("cannot be decrypted")
})
