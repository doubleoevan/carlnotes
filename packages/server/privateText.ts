// authenticated encryption for private text under the key ring. a value is the marker enc2:<keyId>: and then the base64
// nonce, authentication tag, and ciphertext, with the marker as additional data, so a changed key id fails. a value
// from before key ids is enc1:, which key 1 encrypted with no additional data
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import {
	findEncryptionKey,
	MAX_ENCRYPTION_KEY_ID_LENGTH,
	readEncryptionKeyRing,
	requireCurrentEncryptionKey,
} from "./encryptionKeys"
import { reportError } from "./monitoring"

// the marker of a value from before key ids, and the start of every newer value's marker
export const LEGACY_PRIVATE_TEXT_PREFIX = "enc1:"
export const PRIVATE_TEXT_PREFIX = "enc2:"

// the nonce and the authentication tag that every encrypted value holds before its ciphertext
export const PRIVATE_TEXT_OVERHEAD_BYTES = 28
const NONCE_BYTES = 12
const TAG_BYTES = 16

// the key that encrypted every enc1: value, and the longest marker an enc2: value can have
const LEGACY_KEY_ID = "1"
export const MAX_PRIVATE_MARKER_LENGTH = PRIVATE_TEXT_PREFIX.length + MAX_ENCRYPTION_KEY_ID_LENGTH + 1

// a stored value's marker, the id of the key that encrypted it, and the additional data that its tag covers
type PrivateMarker = { marker: string; keyId: string; additionalData: Buffer | null }

/**
 * Encrypts private text under the ring's first key with a fresh nonce. Throws an error if the ring holds no keys.
 */
export function encryptPrivateText(plainText: string): string {
	const { id, key } = requireCurrentEncryptionKey()
	const marker = toPrivateMarker(id)
	return marker + sealPrivateBytes(key, Buffer.from(plainText, "utf8"), Buffer.from(marker)).toString("base64")
}

/**
 * Encrypts one chat turn's text for storage with AES-256-GCM under the key ring's first key.
 * Without a configured key, the text is stored as plaintext.
 */
export function encryptChatText(plainText: string): string {
	// a self-host without a key stores plaintext. a deployed environment without a key throws an error
	if (!readEncryptionKeyRing().currentKey) {
		if (Bun.env.DOPPLER_ENVIRONMENT && Bun.env.DOPPLER_ENVIRONMENT !== "dev") {
			throw new Error("ENCRYPTION_KEYS must be set outside dev, or chat text would be stored as plaintext")
		}
		return plainText
	}

	return encryptPrivateText(plainText)
}

/**
 * Decrypts a stored value, returning null for plaintext, a key the ring does not hold, and failed verification.
 */
export function decryptPrivateText(storedText: string): string | null {
	// a value with no marker is plaintext
	const privateMarker = parsePrivateMarker(storedText)
	if (!privateMarker) {
		return null
	}

	// reject invalid framing before checking the authentication tag
	const encodedText = storedText.slice(privateMarker.marker.length)
	const storedBytes = Buffer.from(encodedText, "base64")
	if (storedBytes.length < PRIVATE_TEXT_OVERHEAD_BYTES || storedBytes.toString("base64") !== encodedText) {
		return null
	}

	// release plaintext only after the authentication check succeeds
	const key = findEncryptionKey(privateMarker.keyId)
	const plainBytes = key ? openPrivateBytes(key, storedBytes, privateMarker.additionalData) : null
	return plainBytes?.toString("utf8") ?? null
}

/**
 * Decrypts a stored chat text, which a keyless stack writes as plaintext. A value with no marker reads as it was
 * written, and one that fails to decrypt returns null.
 */
export function decryptChatText(storedText: string): string | null {
	// a value without either marker was written as plaintext and reads as it was written
	if (!parsePrivateMarker(storedText)) {
		return storedText
	}

	// report a verification failure without private bytes or key material
	const plainText = decryptPrivateText(storedText)
	if (plainText === null) {
		reportError(new Error("chat text failed to decrypt"), "chat")
	}
	return plainText
}

/**
 * Returns the marker of a value that the key with the id encrypts.
 */
export function toPrivateMarker(keyId: string): string {
	return `${PRIVATE_TEXT_PREFIX}${keyId}:`
}

/**
 * Returns a stored value's marker and key id, or null if it starts with no marker.
 */
export function parsePrivateMarker(storedText: string): PrivateMarker | null {
	// an enc1: value is key 1's and authenticates no additional data
	if (storedText.startsWith(LEGACY_PRIVATE_TEXT_PREFIX)) {
		return { marker: LEGACY_PRIVATE_TEXT_PREFIX, keyId: LEGACY_KEY_ID, additionalData: null }
	}

	// an enc2: value's key id ends at the next colon, which no base64 holds
	const keyIdEnd = storedText.indexOf(":", PRIVATE_TEXT_PREFIX.length)
	if (!storedText.startsWith(PRIVATE_TEXT_PREFIX) || keyIdEnd < 0 || keyIdEnd >= MAX_PRIVATE_MARKER_LENGTH) {
		return null
	}
	const marker = storedText.slice(0, keyIdEnd + 1)
	return { marker, keyId: storedText.slice(PRIVATE_TEXT_PREFIX.length, keyIdEnd), additionalData: Buffer.from(marker) }
}

/**
 * Encrypts bytes with AES-256-GCM and a fresh nonce, returning the nonce, the authentication tag, and the ciphertext.
 */
export function sealPrivateBytes(key: Buffer, plainBytes: Uint8Array, additionalData: Buffer | null): Buffer {
	// the additional data, if any, is authenticated and not stored
	const nonce = randomBytes(NONCE_BYTES)
	const cipher = createCipheriv("aes-256-gcm", key, nonce)
	if (additionalData) {
		cipher.setAAD(additionalData)
	}
	const ciphertext = Buffer.concat([cipher.update(plainBytes), cipher.final()])
	return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
}

/**
 * Decrypts the nonce, authentication tag, and ciphertext that sealPrivateBytes returned, or returns null if the key, the
 * additional data, or any byte differs.
 */
export function openPrivateBytes(key: Buffer, sealedBytes: Uint8Array, additionalData: Buffer | null): Buffer | null {
	// the nonce and the tag come first
	const sealedBuffer = Buffer.from(sealedBytes.buffer, sealedBytes.byteOffset, sealedBytes.byteLength)
	try {
		const decipher = createDecipheriv("aes-256-gcm", key, sealedBuffer.subarray(0, NONCE_BYTES))
		decipher.setAuthTag(sealedBuffer.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES))
		if (additionalData) {
			decipher.setAAD(additionalData)
		}

		// the final call throws if the tag does not match
		const plainBytes = decipher.update(sealedBuffer.subarray(PRIVATE_TEXT_OVERHEAD_BYTES))
		return Buffer.concat([plainBytes, decipher.final()])
	} catch {
		return null
	}
}
