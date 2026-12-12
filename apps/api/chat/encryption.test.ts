// chat text encryption tests. how stored text is written, read back, and rejected when it fails to verify
import { expect, test } from "bun:test"
import { decryptChatText, parsePrivateMarker } from "@carlnotes/server/privateText"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { toChatTurnRow } from "./chatTurns"
import { decryptChatJson, encryptChatJson, encryptChatText } from "./encryption"

// a valid 32-byte key for the encryption cases
const TEST_KEY = Buffer.alloc(32, 7).toString("base64")

// run a test case under a key ring, or none, then restore the original ring afterward
function withEncryptionKeys(encryptionKeys: string, run: () => void): void {
	const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS", "DOPPLER_ENVIRONMENT"])
	Bun.env.ENCRYPTION_KEYS = encryptionKeys
	delete Bun.env.DOPPLER_ENVIRONMENT

	// put the ring back even if the case fails
	try {
		run()
	} finally {
		restoreEnvSettings()
	}
}

// run a test case with key 1 as the test key
function withChatTextKey(run: () => void): void {
	withEncryptionKeys(`1:${TEST_KEY}`, run)
}

// with no key configured, the text passes through untouched in both directions
test("an unset key stores and reads plaintext", () => {
	withEncryptionKeys("", () => {
		expect(encryptChatText("plain words")).toBe("plain words")
		expect(decryptChatText("plain words")).toBe("plain words")
	})
})

// with the key set, the chat text is encrypted ciphertext that round-trips back to the original
test("encrypted chat text round-trips and never stores plaintext", () => {
	withChatTextKey(() => {
		const storedChatText = encryptChatText("who is hiring?")
		expect(storedChatText.startsWith("enc2:1:")).toBe(true)
		expect(storedChatText).not.toContain("hiring")
		expect(decryptChatText(storedChatText)).toBe("who is hiring?")
	})
})

// text stored while the key was unset includes no marker, so it reads back as written instead of as unreadable
test("unmarked text passes through with the key set", () => {
	withChatTextKey(() => {
		expect(decryptChatText("stored with no key set")).toBe("stored with no key set")
	})
})

// either marker is ciphertext, so a value under a key the ring lacks reads as nothing instead of showing its ciphertext
test("both markers read as ciphertext", () => {
	// a value under key 2, read by a ring without key 2
	let storedChatText = ""
	withEncryptionKeys(`2:${TEST_KEY}`, () => {
		storedChatText = encryptChatText("who is hiring?")
	})

	// a ring without key 2 reads it, and the same bytes under the enc1: marker, as nothing
	withChatTextKey(() => {
		expect(decryptChatText(storedChatText)).toBeNull()
		expect(decryptChatText(`enc1:${storedChatText.slice("enc2:2:".length)}`)).toBeNull()
	})
})

// the auth tag is checked on read, so a tampered row returns null instead of corrupted text
test("tampered ciphertext decrypts to null", () => {
	withChatTextKey(() => {
		const storedChatText = encryptChatText("who is hiring?")
		const tamperedChatText = `${storedChatText.slice(0, storedChatText.length - 4)}AAAA`
		expect(decryptChatText(tamperedChatText)).toBeNull()
	})
})

// a persisted chat turn row's text goes to storage encrypted, so the database never holds the readable conversation
test("a persisted chat turn's row stores ciphertext", () => {
	withChatTextKey(() => {
		const chatTurnRow = toChatTurnRow({
			userId: "user-1",
			page: { topicId: "topic-1" },
			totalTokens: 1000,
			searchCount: 0,
			isPersisted: true,
			question: "who is hiring?",
			answer: "four of them are",
			toolCalls: [],
			isSpoken: false,
		})
		expect(String(chatTurnRow.question).startsWith("enc2:1:")).toBe(true)
		expect(decryptChatText(String(chatTurnRow.answer))).toBe("four of them are")
	})
})

// a stored json value reads back parsed, and a missing value or text that is not json reads as null
test("decryptChatJson parses stored json and returns null for a missing or non-json value", () => {
	withChatTextKey(() => {
		expect(decryptChatJson(encryptChatJson({ frequency: "daily" }))).toEqual({ frequency: "daily" })
		expect(decryptChatJson(encryptChatText("not json"))).toBeNull()
		expect(decryptChatJson(null)).toBeNull()
	})
})

// the room estimate sums stored lengths in the database, reading an encrypted value as its base64 bytes less the
// marker, the nonce, and the tag. that arithmetic counts the base64 padding too, so it is the plaintext's bytes or up
// to two over, and a plaintext's bytes are never fewer than its characters
test("an encrypted value's stored length bounds its plaintext's characters from above", () => {
	// key ids of one and of sixteen characters give the shortest and the longest enc2: marker
	for (const keyId of ["1", "k".repeat(16)]) {
		withEncryptionKeys(`${keyId}:${TEST_KEY}`, () => {
			// an empty text, a short one, and a long one with multi-byte characters
			for (const plainText of ["", "a", "who is hiring?", "café ☕ ".repeat(300)]) {
				const storedText = encryptChatText(plainText)
				const markerLength = parsePrivateMarker(storedText)?.marker.length ?? 0
				const decryptedBytes = Math.floor(((storedText.length - markerLength) * 3) / 4) - 28

				// the marker names the key id, and the estimate is the plaintext's bytes or up to two over
				expect(markerLength).toBe("enc2:".length + keyId.length + 1)
				expect(decryptedBytes - Buffer.byteLength(plainText)).toBeWithin(0, 3)
				expect(decryptedBytes).toBeGreaterThanOrEqual(plainText.length)
			}
		})
	}
})
