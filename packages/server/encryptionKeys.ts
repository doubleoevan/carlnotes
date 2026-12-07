// the key ring that encrypts private content, read from ENCRYPTION_KEYS as comma-separated <keyId>:<base64> entries.
// the first entry encrypts every new value, and every entry decrypts

// a key's id, which each encrypted value names, and its 32 bytes
export type EncryptionKey = { id: string; key: Buffer }

// the ring: the key that encrypts, or null with no keys, and every key by its id
export type EncryptionKeyRing = { currentKey: EncryptionKey | null; keysById: Map<string, Buffer> }

// AES-256 keys hold exactly 32 bytes, and an id is short lowercase letters and digits
const KEY_BYTES = 32
export const MAX_ENCRYPTION_KEY_ID_LENGTH = 16
const KEY_ID_PATTERN = new RegExp(`^[a-z0-9]{1,${MAX_ENCRYPTION_KEY_ID_LENGTH}}$`)

// the ring parsed from the last ENCRYPTION_KEYS value seen, so a read of many values parses it once
let cachedRing: { source: string; ring: EncryptionKeyRing } | undefined

/**
 * Returns the key ring from ENCRYPTION_KEYS, empty if it is unset. Throws an error on a malformed entry, a repeated id,
 * a key that is not 32 bytes, and CHAT_TEXT_KEY set without ENCRYPTION_KEYS.
 */
export function readEncryptionKeyRing(): EncryptionKeyRing {
	// the old variable alone means a deploy did not move its key into the ring
	const source = Bun.env.ENCRYPTION_KEYS ?? ""
	if (!source && Bun.env.CHAT_TEXT_KEY) {
		throw new Error(
			"CHAT_TEXT_KEY is set without ENCRYPTION_KEYS. Move its key into ENCRYPTION_KEYS as key 1, as 1:<key>",
		)
	}

	// parse a new value once, and reuse the ring while the value stays the same
	if (cachedRing?.source !== source) {
		cachedRing = { source, ring: parseEncryptionKeyRing(source) }
	}
	return cachedRing.ring
}

/**
 * Returns the key that encrypts new values. Throws an error if the ring holds no keys.
 */
export function requireCurrentEncryptionKey(): EncryptionKey {
	const { currentKey } = readEncryptionKeyRing()
	if (!currentKey) {
		throw new Error("ENCRYPTION_KEYS is required for private content")
	}
	return currentKey
}

/**
 * Returns the key with the id, or undefined if the ring does not hold it.
 */
export function findEncryptionKey(keyId: string): Buffer | undefined {
	return readEncryptionKeyRing().keysById.get(keyId)
}

// parse each entry, in order, without putting any key's bytes in an error
function parseEncryptionKeyRing(source: string): EncryptionKeyRing {
	// an unset ring holds no keys
	const keysById = new Map<string, Buffer>()
	if (!source) {
		return { currentKey: null, keysById }
	}

	// each entry is an id and a key, and the first one encrypts
	const keys = source.split(",").map((entry, i) => parseEncryptionKey(entry.trim(), i))

	// index the keys by id, refusing an id that two entries share
	for (const { id, key } of keys) {
		if (keysById.has(id)) {
			throw new Error(`ENCRYPTION_KEYS repeats the key id ${id}`)
		}
		keysById.set(id, key)
	}
	return { currentKey: keys[0] ?? null, keysById }
}

// one entry's id and key, which must be canonical base64 of 32 bytes
function parseEncryptionKey(entry: string, i: number): EncryptionKey {
	// the id comes before the first colon
	const separatorIndex = entry.indexOf(":")
	const id = entry.slice(0, separatorIndex)
	if (separatorIndex < 0 || !KEY_ID_PATTERN.test(id)) {
		throw new Error(`ENCRYPTION_KEYS entry ${i + 1} needs an id of lowercase letters and digits, then a colon`)
	}

	// the key after it must decode to exactly 32 bytes and encode back to the same text
	const encodedKey = entry.slice(separatorIndex + 1)
	const key = Buffer.from(encodedKey, "base64")
	if (key.length !== KEY_BYTES || key.toString("base64") !== encodedKey) {
		throw new Error(`ENCRYPTION_KEYS key ${id} must be 32 bytes of base64`)
	}
	return { id, key }
}
