// authenticated encryption for private bytes, such as an object in storage or a Temporal payload, in the framing of
// private text: the marker enc2:<keyId>: and then the nonce, authentication tag, and ciphertext as raw bytes
import { findEncryptionKey, requireCurrentEncryptionKey } from "./encryptionKeys"
import {
	MAX_PRIVATE_MARKER_LENGTH,
	openPrivateBytes,
	PRIVATE_TEXT_OVERHEAD_BYTES,
	parsePrivateMarker,
	sealPrivateBytes,
	toPrivateMarker,
} from "./privateText"

/**
 * Encrypts bytes under the ring's first key with a fresh nonce. Throws an error if the ring holds no keys.
 */
export function encryptPrivateBytes(plaintextBytes: Uint8Array): Uint8Array {
	const { id: currentKeyId, key: encryptionKey } = requireCurrentEncryptionKey()
	const markerBytes = Buffer.from(toPrivateMarker(currentKeyId))
	return Buffer.concat([markerBytes, sealPrivateBytes(encryptionKey, plaintextBytes, markerBytes)])
}

/**
 * Returns the id of the key that encrypted the bytes, or null if they start with no marker.
 */
export function readPrivateBytesKeyId(storedBytes: Uint8Array): string | null {
	return parsePrivateBytesMarker(storedBytes)?.keyId ?? null
}

/**
 * Decrypts bytes that encryptPrivateBytes returned, and returns bytes without a marker as they are, as an object stored
 * before encryption. Throws an error if the ring lacks the key or the bytes fail verification.
 */
export function decryptPrivateBytes(storedBytes: Uint8Array): Uint8Array {
	// bytes without a marker were stored as plaintext
	const encryptionMarker = parsePrivateBytesMarker(storedBytes)
	if (!encryptionMarker) {
		return storedBytes
	}

	// the key id comes from unverified bytes and must stay out of diagnostics
	const decryptionKey = findEncryptionKey(encryptionMarker.keyId)
	const sealedPayload = storedBytes.subarray(encryptionMarker.marker.length)
	if (!decryptionKey || sealedPayload.length < PRIVATE_TEXT_OVERHEAD_BYTES) {
		throw new Error("private bytes cannot be decrypted with this ring")
	}

	// release the plaintext only after the authentication check succeeds
	const plaintextBytes = openPrivateBytes(decryptionKey, sealedPayload, encryptionMarker.additionalData)
	if (!plaintextBytes) {
		throw new Error("private bytes failed verification")
	}
	return plaintextBytes
}

// the marker at the start of the bytes, read as one byte to a character so a binary object never fails to decode
function parsePrivateBytesMarker(storedBytes: Uint8Array): ReturnType<typeof parsePrivateMarker> {
	const markerPrefixText = Buffer.from(storedBytes.subarray(0, MAX_PRIVATE_MARKER_LENGTH)).toString("latin1")
	return parsePrivateMarker(markerPrefixText)
}
